import { BadRequestException, GoneException, Injectable, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { UnitOfWorkService } from '../../infrastructure/persistence/unit-of-work/unit-of-work.service';
import { InvoiceShareOrmEntity } from '../../infrastructure/persistence/entities/whatsapp.orm-entity';
import { InvoiceOrmEntity } from '../../infrastructure/persistence/entities/invoice.orm-entity';
import { CompanyOrmEntity } from '../../infrastructure/persistence/entities/company.orm-entity';
import { InvoiceService } from '../invoice/invoice.service';
import { SettingsService } from '../settings/settings.service';
import { PdfRenderService } from '../reports/pdf-render.service';

/** The only settings an invoice template reads; nothing else is exposed on a public link. */
const PUBLIC_SETTING_KEYS = [
  'branding.logo_url',
  'branding.signature_url',
  'branding.signature_type',
  'branding.dsc_signer_name',
  'branding.dsc_designation',
  'branding.dsc_cert_details',
  'document.show_signature',
  'document.show_qr_code',
  'document.upi_id',
  'document.terms_and_conditions',
  'document.authorized_signatory_title',
];

const INVOICE_FIELDS = [
  'id', 'invoiceNumber', 'invoiceDate', 'dueDate', 'status', 'documentType', 'supplyType', 'placeOfSupplyStateCode',
  'subtotalAmount', 'cgstAmount', 'sgstAmount', 'igstAmount', 'cessAmount', 'roundOffAmount', 'totalAmount',
  'notes', 'termsAndConditions', 'branchId', 'partyNameSnapshot', 'partyTradeNameSnapshot',
  'partyRegistrationTypeSnapshot', 'partyGstinSnapshot', 'billingAddressSnapshot', 'shippingAddressSnapshot',
  'companyLegalNameSnapshot', 'companyPanSnapshot', 'purchaseOrderNumber', 'deliveryNote', 'supplierRef',
  'otherReferences', 'originalDocumentNumber', 'originalDocumentDate', 'isRcm',
];
const ITEM_FIELDS = [
  'id', 'description', 'hsnSacCode', 'quantity', 'uom', 'unitPrice', 'discountPercent', 'gstRatePercent',
  'taxableAmount', 'cgstAmount', 'sgstAmount', 'igstAmount', 'totalAmount',
];
const PARTY_FIELDS = [
  'name', 'tradeName', 'gstin', 'registrationType', 'billingAddressLine1', 'billingAddressLine2', 'billingCity',
  'billingState', 'billingPincode',
];

function pick(obj: any, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!obj) return out;
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k];
  return out;
}

export function hashShareToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function appUrl(): string {
  return (process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '');
}

/**
 * Private, expiring links that show one invoice exactly as the app renders it.
 * Used by customers ("View invoice") and by the server itself to print the
 * invoice PDF that WhatsApp sends.
 */
@Injectable()
export class InvoiceShareService {
  constructor(
    private readonly uow: UnitOfWorkService,
    private readonly dataSource: DataSource,
    private readonly invoices: InvoiceService,
    private readonly settings: SettingsService,
    private readonly pdf: PdfRenderService,
  ) {}

  /** Creates a link in the caller's transaction. Only the token's hash is stored. */
  async create(
    manager: EntityManager,
    p: { tenantId: string; companyId: string; invoiceId: string; userId?: string | null; ttlDays?: number },
  ): Promise<{ token: string; url: string; expiresAt: Date }> {
    const invoice = await manager.findOne(InvoiceOrmEntity, {
      where: { id: p.invoiceId, tenantId: p.tenantId, companyId: p.companyId },
    });
    if (!invoice) throw new NotFoundException('Invoice not found.');
    if (String(invoice.status) === 'DRAFT') throw new BadRequestException('Issue the invoice before sharing it.');
    if (String(invoice.status) === 'CANCELLED') throw new BadRequestException('This invoice is cancelled.');

    const token = crypto.randomBytes(24).toString('base64url');
    const expiresAt = new Date(Date.now() + (p.ttlDays ?? shareLinkDays()) * 86_400_000);
    await manager.save(
      InvoiceShareOrmEntity,
      manager.create(InvoiceShareOrmEntity, {
        tenantId: p.tenantId,
        companyId: p.companyId,
        invoiceId: p.invoiceId,
        tokenHash: hashShareToken(token),
        expiresAt,
        createdByUserId: p.userId ?? null,
      }),
    );
    return { token, url: `${appUrl()}/i/${token}`, expiresAt };
  }

  async createLink(tenantId: string, companyId: string, invoiceId: string, userId: string) {
    const link = await this.uow.executeInTransaction((qr) =>
      this.create(qr.manager, { tenantId, companyId, invoiceId, userId }),
    );
    return { url: link.url, expiresAt: link.expiresAt.toISOString() };
  }

  /** Stops every existing link to this invoice from working. */
  async revokeAll(tenantId: string, companyId: string, invoiceId: string): Promise<{ revoked: number }> {
    return this.uow.executeInTransaction(async (qr) => {
      const res = await qr.manager.update(
        InvoiceShareOrmEntity,
        { tenantId, companyId, invoiceId, revokedAt: IsNull() },
        { revokedAt: new Date() },
      );
      return { revoked: res.affected ?? 0 };
    });
  }

  /** Public: what the invoice page needs, and nothing more. */
  async resolvePublic(token: string, countView: boolean) {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token || '')) throw new NotFoundException('This link is not valid.');
    const tokenHash = hashShareToken(token);
    const [row] = await this.dataSource.query(`SELECT * FROM invoice_share_resolve($1)`, [tokenHash]);
    if (!row) throw new NotFoundException('This link is not valid.');
    if (row.revoked_at) throw new GoneException('This link has been withdrawn by the sender.');
    if (new Date(row.expires_at).getTime() < Date.now()) throw new GoneException('This link has expired. Ask the sender for a new one.');

    const tenantId: string = row.tenant_id;
    const companyId: string = row.company_id;
    return UnitOfWorkService.runWithContext({ tenantId }, async () => {
      const invoice: any = await this.invoices.getInvoice(tenantId, companyId, row.invoice_id);
      if (String(invoice.status) === 'CANCELLED') throw new GoneException('This invoice has been cancelled.');

      const company = await this.uow.executeInTransaction((qr) =>
        qr.manager.findOne(CompanyOrmEntity, { where: { id: companyId, tenantId }, relations: ['branches'] }),
      );
      const settings: Record<string, unknown> = {};
      for (const key of PUBLIC_SETTING_KEYS) {
        try {
          const r = await this.settings.resolve(key, { tenantId, companyId, branchId: invoice.branchId });
          settings[key] = r?.value ?? null;
        } catch {
          settings[key] = null;
        }
      }
      if (countView) {
        await this.uow.executeInTransaction((qr) =>
          qr.query(
            `UPDATE invoice_shares SET view_count = view_count + 1, last_viewed_at = now() WHERE token_hash = $1`,
            [tokenHash],
          ),
        );
      }

      return {
        invoice: {
          ...pick(invoice, INVOICE_FIELDS),
          items: (invoice.items || []).map((it: any) => pick(it, ITEM_FIELDS)),
          party: pick(invoice.party, PARTY_FIELDS),
        },
        company: company
          ? {
              // Same shape as CompanyService.formatCompany, which the templates expect.
              legalName: company.legalName,
              tradeName: company.tradeName || company.legalName,
              pan: company.panEncrypted || null,
              branches: (company.branches || []).map((br) => ({
                id: br.id,
                branchName: br.branchName,
                name: br.branchName,
                gstin: br.gstin,
                stateCode: br.stateCode,
                addressLine1: br.addressLine1,
                pincode: br.pincode,
                isHeadOffice: br.isHeadOffice,
              })),
            }
          : null,
        settings,
        expiresAt: new Date(row.expires_at).toISOString(),
      };
    });
  }

  /**
   * The invoice as a PDF, printed by headless Chromium from the share page so it
   * looks exactly like the app. Needs the web app reachable at APP_URL from here.
   */
  async renderPdf(tenantId: string, companyId: string, invoiceId: string): Promise<{ pdf: Buffer; fileName: string; invoiceNumber: string }> {
    const { link, invoiceNumber } = await this.uow.executeInTransaction(async (qr) => {
      const inv = await qr.manager.findOne(InvoiceOrmEntity, { where: { id: invoiceId, tenantId, companyId } });
      if (!inv) throw new NotFoundException('Invoice not found.');
      // A short-lived link just for this render.
      const l = await this.create(qr.manager, { tenantId, companyId, invoiceId, ttlDays: 1 });
      return { link: l, invoiceNumber: inv.invoiceNumber };
    });
    const pdf = await this.pdf.renderUrlToPdf(`${link.url}?render=1`, '[data-invoice-ready="true"]');
    await this.uow.executeInTransaction((qr) =>
      qr.manager.update(InvoiceShareOrmEntity, { tokenHash: hashShareToken(link.token) }, { revokedAt: new Date() }),
    );
    const fileName = `Invoice-${invoiceNumber.replace(/[^A-Za-z0-9_-]+/g, '-')}.pdf`;
    return { pdf, fileName, invoiceNumber };
  }
}

export function shareLinkDays(): number {
  const n = Number(process.env.INVOICE_LINK_DAYS);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 30;
}
