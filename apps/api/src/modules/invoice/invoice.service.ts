
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  Optional,
} from '@nestjs/common';
import { UnitOfWorkService } from '../../infrastructure/persistence/unit-of-work/unit-of-work.service';
import { VoucherService } from '../voucher/voucher.service';
import { NumberingService } from '../numbering/numbering.service';
import { NoteService } from './note.service';
import { InvoiceOrmEntity } from '../../infrastructure/persistence/entities/invoice.orm-entity';
import { InvoiceItemOrmEntity } from '../../infrastructure/persistence/entities/invoice-item.orm-entity';
import { PartyOrmEntity } from '../../infrastructure/persistence/entities/party.orm-entity';
import { ItemOrmEntity } from '../../infrastructure/persistence/entities/item.orm-entity';
import { BranchOrmEntity } from '../../infrastructure/persistence/entities/branch.orm-entity';
import { LedgerOrmEntity } from '../../infrastructure/persistence/entities/ledger.orm-entity';
import { LedgerGroupOrmEntity } from '../../infrastructure/persistence/entities/ledger-group.orm-entity';
import { NotificationOrmEntity } from '../../infrastructure/persistence/entities/notification.orm-entity';
import {
  InvoiceDto,
  CreateInvoiceDto,
  InvoiceStatus,
  DocumentType,
  TaxClassification,
  ApprovalStatus,
  NotificationType,
  SupplyType,
  VoucherType,
  EntryType,
  PartyType,
  PartyRegistrationType,
} from '@platform/shared-types';
import {
  resolvePlaceOfSupply,
  calculateLineGst,
  isValidStateCode,
} from '@platform/gst-rules';
import { Decimal } from 'decimal.js';

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

const NOTE_TYPES: string[] = [DocumentType.CREDIT_NOTE, DocumentType.DEBIT_NOTE];
const isNote = (documentType?: string | null) => !!documentType && NOTE_TYPES.includes(documentType);
const isPurchaseDoc = (documentType?: string | null) =>
  documentType === DocumentType.PURCHASE_INVOICE || documentType === DocumentType.PURCHASE_ORDER;
const isPostingDoc = (documentType?: string | null) =>
  !documentType ||
  documentType === DocumentType.TAX_INVOICE ||
  documentType === DocumentType.PURCHASE_INVOICE;

function docPrefix(documentType: DocumentType | string): string {
  switch (documentType) {
    case DocumentType.PROFORMA_INVOICE:
      return 'PI';
    case DocumentType.DELIVERY_CHALLAN:
      return 'DC';
    case DocumentType.PURCHASE_INVOICE:
      return 'PB';
    case DocumentType.PURCHASE_ORDER:
      return 'PO';
    default:
      return 'INV';
  }
}

/**
 * Document types the invoice form may create. Credit / debit notes are created
 * through NoteService against the original invoice or bill, so their posting,
 * numbering and limits are enforced; never through the invoice form.
 */
function assertSupportedDocumentType(documentType?: string) {
  if (isNote(documentType)) {
    throw new BadRequestException('Credit and debit notes are raised against the original invoice or bill, not from the invoice form.');
  }
  if (documentType && !(Object.values(DocumentType) as string[]).includes(documentType)) {
    throw new BadRequestException(
      `Document type '${documentType}' is not supported. Use Tax Invoice, Proforma Invoice, Delivery Challan, Purchase Invoice or Purchase Order.`,
    );
  }
}

@Injectable()
export class InvoiceService {
  constructor(
    private readonly uow: UnitOfWorkService,
    private readonly voucherService: VoucherService,
    @Optional() private readonly numberingService?: NumberingService,
    @Optional() private readonly noteService?: NoteService,
  ) {}

  async listInvoices(
    tenantId: string,
    companyId: string,
    filters?: {
      status?: InvoiceStatus;
      partyId?: string;
      fromDate?: string;
      toDate?: string;
      limit?: number;
    },
  ): Promise<InvoiceDto[]> {
    return this.uow.executeInTransaction(async (qr) => {
      const qb = qr.manager
        .createQueryBuilder(InvoiceOrmEntity, 'invoice')
        .leftJoinAndSelect('invoice.party', 'party')
        .leftJoinAndSelect('invoice.items', 'items')
        .where('invoice.tenant_id = :tenantId', { tenantId })
        .andWhere('invoice.company_id = :companyId', { companyId });

      if (filters?.status) {
        qb.andWhere('invoice.status = :status', { status: filters.status });
      }
      if (filters?.partyId) {
        qb.andWhere('invoice.party_id = :partyId', { partyId: filters.partyId });
      }
      if (filters?.fromDate) {
        qb.andWhere('invoice.invoice_date >= :fromDate', { fromDate: filters.fromDate });
      }
      if (filters?.toDate) {
        qb.andWhere('invoice.invoice_date <= :toDate', { toDate: filters.toDate });
      }

      qb.orderBy('invoice.createdAt', 'DESC');
      if (filters?.limit) {
        const idQb = qr.manager
          .createQueryBuilder(InvoiceOrmEntity, 'invoice')
          .select('invoice.id', 'id')
          .where('invoice.tenant_id = :tenantId', { tenantId })
          .andWhere('invoice.company_id = :companyId', { companyId });
        if (filters.status) idQb.andWhere('invoice.status = :status', { status: filters.status });
        if (filters.partyId) idQb.andWhere('invoice.party_id = :partyId', { partyId: filters.partyId });
        if (filters.fromDate) idQb.andWhere('invoice.invoice_date >= :fromDate', { fromDate: filters.fromDate });
        if (filters.toDate) idQb.andWhere('invoice.invoice_date <= :toDate', { toDate: filters.toDate });
        const idRows = await idQb
          .orderBy('invoice.createdAt', 'DESC')
          .limit(filters.limit)
          .getRawMany<{ id: string }>();
        const ids = idRows.map((r) => r.id);
        if (ids.length === 0) return [];
        const hydrated = await qr.manager
          .createQueryBuilder(InvoiceOrmEntity, 'invoice')
          .leftJoinAndSelect('invoice.party', 'party')
          .leftJoinAndSelect('invoice.items', 'items')
          .where('invoice.id IN (:...ids)', { ids })
          .orderBy('invoice.createdAt', 'DESC')
          .getMany();
        return hydrated.map((e) => this.toDto(e));
      }

      const entities = await qb.getMany();
      return entities.map((e) => this.toDto(e));
    });
  }

  async getInvoice(
    tenantId: string,
    companyId: string,
    invoiceId: string,
  ): Promise<InvoiceDto> {
    return this.uow.executeInTransaction(async (qr) => {
      const entity = await qr.manager.findOne(InvoiceOrmEntity, {
        where: { id: invoiceId, tenantId, companyId },
        relations: ['party', 'items', 'voucher', 'voucher.entries'],
      });

      if (!entity) {
        throw new NotFoundException(`Invoice with ID '${invoiceId}' not found.`);
      }

      return this.toDto(entity);
    });
  }

  /**
   * Preview the next sequential invoice number that will be assigned on save
   */
  async previewNextNumber(
    companyId: string,
    opts: {
      documentType?: DocumentType | string;
      branchId?: string;
      invoiceDate?: string;
    },
  ): Promise<{ invoiceNumber: string; isAuto: boolean; seriesPattern?: string }> {
    const documentType = (opts.documentType as DocumentType) || DocumentType.TAX_INVOICE;

    if (this.numberingService) {
      try {
        const activeSeries = await this.numberingService.getActiveSeriesForDocType(
          companyId,
          documentType,
          opts.branchId,
        );
        if (activeSeries) {
          const branch = opts.branchId
            ? await this.uow.executeInTransaction(async (qr) =>
                qr.manager.findOne(BranchOrmEntity, { where: { id: opts.branchId } }),
              )
            : null;

          const preview = await this.numberingService.previewNextNumber(activeSeries.id, {
            date: opts.invoiceDate,
            branchCode: branch?.stateCode,
          });
          return {
            invoiceNumber: preview.previewNumber,
            isAuto: !activeSeries.isManual,
            seriesPattern: preview.pattern,
          };
        }
      } catch {
        // Fall back to sequential count
      }
    }

    const prefix = docPrefix(documentType);

    const invoiceCount = await this.uow.executeInTransaction(async (qr) =>
      qr.manager.count(InvoiceOrmEntity, {
        where: { companyId, documentType },
      }),
    );

    const fallbackNumber = `${prefix}-${String(invoiceCount + 1).padStart(5, '0')}`;
    return {
      invoiceNumber: fallbackNumber,
      isAuto: true,
      seriesPattern: `${prefix}-{SEQ:5}`,
    };
  }

  async createInvoice(
    tenantId: string,
    companyId: string,
    userId: string,
    dto: CreateInvoiceDto,
  ): Promise<InvoiceDto> {
    if (!dto.items || dto.items.length === 0) {
      throw new BadRequestException('An invoice must contain at least one line item.');
    }
    assertSupportedDocumentType(dto.documentType);

    const maxInvoiceNumberAttempts = 25;
    const autoNumber = !(dto.customInvoiceNumber || dto.invoiceNumber)?.trim();
    for (let attempt = 1; attempt <= maxInvoiceNumberAttempts; attempt++) {
      try {
        return await this.uow.executeInTransaction(async (qr) => {
      // 1. Verify party
      const party = await qr.manager.findOne(PartyOrmEntity, {
        where: { id: dto.partyId, tenantId, companyId },
      });
      if (!party) {
        throw new NotFoundException(`Party with ID '${dto.partyId}' not found.`);
      }

      const documentType = dto.documentType || DocumentType.TAX_INVOICE;
      const purchaseSide = isPurchaseDoc(documentType);
      if (purchaseSide && party.partyType === PartyType.CUSTOMER) {
        throw new BadRequestException('Selected party is a Customer. Purchase bills and purchase orders require a Vendor party.');
      }
      if (!purchaseSide && party.partyType === PartyType.VENDOR) {
        throw new BadRequestException('Selected party is a Vendor. Sales invoices require a Customer party.');
      }

      // 2. Verify branch
      const branch = await qr.manager.findOne(BranchOrmEntity, {
        where: { id: dto.branchId, tenantId, companyId },
      });
      if (!branch) {
        throw new NotFoundException(`Branch with ID '${dto.branchId}' not found.`);
      }

      // 3. Resolve Place of Supply (POS)
      const branchStateCode = branch.stateCode || '27';
      const supplierStateCode = purchaseSide
        ? (party.billingStateCode || branchStateCode)
        : branchStateCode;
      const posStateCode = purchaseSide
        ? (dto.placeOfSupplyStateCode || branchStateCode)
        : (dto.placeOfSupplyStateCode || party.billingStateCode || branchStateCode);
      const recipientStateCode = purchaseSide
        ? branchStateCode
        : (party.billingStateCode || posStateCode);

      const posResult = resolvePlaceOfSupply({
        supplierStateCode,
        recipientStateCode,
        placeOfSupplyStateCode: posStateCode,
      });

      // 4. Determine Document Type and Tax Classification
      const isRcm = dto.isRcm || false;
      const taxClassification = dto.taxClassification || TaxClassification.TAXABLE;
      const isZeroRatedOrExempt = [
        TaxClassification.NIL_RATED,
        TaxClassification.EXEMPT,
        TaxClassification.NON_GST,
      ].includes(taxClassification);

      // 5. Calculate line items with strict GST rules
      let subtotal = new Decimal(0);
      let totalCgst = new Decimal(0);
      let totalSgst = new Decimal(0);
      let totalIgst = new Decimal(0);
      let totalCess = new Decimal(0);

      const computedLineEntities: InvoiceItemOrmEntity[] = [];

      for (const itemInput of dto.items) {
        const qty = new Decimal(itemInput.quantity || 1);
        const unitPrice = new Decimal(itemInput.unitPrice || 0);
        const discountPct = new Decimal(itemInput.discountPercent || 0);

        const gross = qty.times(unitPrice);
        const discountAmount = gross.times(discountPct).dividedBy(100).toDecimalPlaces(4);
        const taxableAmount = gross.minus(discountAmount).toDecimalPlaces(4);

        const gstRate = isZeroRatedOrExempt
          ? new Decimal(0)
          : new Decimal(itemInput.gstRatePercent !== undefined ? itemInput.gstRatePercent : 18);
        const cessRate = isZeroRatedOrExempt
          ? new Decimal(0)
          : new Decimal(itemInput.cessRatePercent || 0);

        const taxBreakup = calculateLineGst({
          taxableValue: taxableAmount.toString(),
          gstRatePercent: gstRate.toString(),
          cessRatePercent: cessRate.toString(),
          posResult,
        });

        const lineCgst = new Decimal(taxBreakup.cgstAmount || 0);
        const lineSgst = new Decimal(taxBreakup.sgstAmount || 0);
        const lineIgst = new Decimal(taxBreakup.igstAmount || 0);
        const lineCess = new Decimal(taxBreakup.cessAmount || 0);
        const lineTotal = new Decimal(taxBreakup.totalValue || 0);

        subtotal = subtotal.plus(taxableAmount);
        totalCgst = totalCgst.plus(lineCgst);
        totalSgst = totalSgst.plus(lineSgst);
        totalIgst = totalIgst.plus(lineIgst);
        totalCess = totalCess.plus(lineCess);

        const lineItem = qr.manager.create(InvoiceItemOrmEntity, {
          tenantId,
          itemId: itemInput.itemId,
          description: itemInput.description || 'Taxable Supply',
          hsnSacCode: itemInput.hsnSacCode || '998311',
          quantity: qty,
          uom: itemInput.uom || 'NOS',
          unitPrice,
          discountPercent: discountPct,
          discountAmount,
          taxableAmount,
          gstRatePercent: gstRate,
          cgstAmount: lineCgst,
          sgstAmount: lineSgst,
          igstAmount: lineIgst,
          cessAmount: lineCess,
          totalAmount: lineTotal,
        });

        computedLineEntities.push(lineItem);
      }

      const totalBeforeRounding = subtotal
        .plus(totalCgst)
        .plus(totalSgst)
        .plus(totalIgst)
        .plus(totalCess);

      // Round to 2 decimal places
      const finalTotal = totalBeforeRounding.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const roundOff = finalTotal.minus(totalBeforeRounding);

      // 6. Generate Sequential Number per Document Type or Use Custom Number
      const invoiceId = crypto.randomUUID();
      let invoiceNumber = (dto.customInvoiceNumber || dto.invoiceNumber)?.trim();

      if (invoiceNumber) {
        // Check for duplicate invoice number in this company
        const existing = await qr.manager.findOne(InvoiceOrmEntity, {
          where: { companyId, invoiceNumber },
        });
        if (existing) {
          throw new ConflictException(`Invoice number '${invoiceNumber}' already exists for this company.`);
        }
      } else {
        // Serialize auto-numbering per (company, documentType) within the transaction
        // so concurrent requests never collide on uq_company_invoice_number.
        await qr.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
          `invoice_num:${companyId}:${documentType}`,
        ]);
        const prefix = docPrefix(documentType);
        const maxRow = await qr.query(
          `SELECT COALESCE(MAX(CAST(substring(invoice_number from '^' || $2 || '-([0-9]+)$') AS INTEGER)), 0) AS max_seq
           FROM invoices
           WHERE company_id = $1 AND document_type = $3 AND invoice_number ~ ('^' || $2 || '-[0-9]+$')`,
          [companyId, prefix, documentType],
        );
        const nextSeq = Number(maxRow?.[0]?.max_seq ?? 0) + 1;
        invoiceNumber = `${prefix}-${String(nextSeq).padStart(5, '0')}`;

        if (this.numberingService) {
          try {
            const activeSeries = await this.numberingService.getActiveSeriesForDocType(
              companyId,
              documentType,
              dto.branchId,
            );
            if (activeSeries) {
              const alloc = await this.numberingService.allocateNextNumber(
                activeSeries.id,
                invoiceId,
                userId,
                {
                  date: dto.invoiceDate,
                  branchCode: branch.stateCode,
                },
                qr.manager,
              );
              invoiceNumber = alloc.allocatedNumber;
            }
          } catch {
            // Robust fallback
          }
        }
      }

      // 7. Status determination: Draft or Issued (all non-draft invoices post directly)
      let status = InvoiceStatus.ISSUED;
      let approvalStatus = ApprovalStatus.APPROVED;

      if (dto.isDraft) {
        status = InvoiceStatus.DRAFT;
        approvalStatus = ApprovalStatus.PENDING;
      }

      // 8. Capture Immutable Party Master Snapshot
      const partyRegType =
        (party.registrationType as PartyRegistrationType) ||
        (party.gstin ? PartyRegistrationType.REGULAR : PartyRegistrationType.UNREGISTERED);
      const isUnregistered =
        partyRegType === PartyRegistrationType.UNREGISTERED ||
        partyRegType === PartyRegistrationType.OVERSEAS;
      const partyGstinSnapshot = isUnregistered ? null : (party.gstin || null);

      const billingSnapshot = {
        addressLine1: party.billingAddressLine1 || '',
        addressLine2: party.billingAddressLine2 || '',
        city: party.billingCity || '',
        state: party.billingState || '',
        stateCode: party.billingStateCode || '27',
        pincode: party.billingPincode || '',
      };

      const shippingSnapshot = {
        addressLine1: party.shippingAddressLine1 || party.billingAddressLine1 || '',
        city: party.shippingCity || party.billingCity || '',
        stateCode: party.shippingStateCode || party.billingStateCode || '27',
        pincode: party.shippingPincode || party.billingPincode || '',
      };

      // 9. Save Invoice with Immutable Snapshots
      const invoice = qr.manager.create(InvoiceOrmEntity, {
        id: invoiceId,
        tenantId,
        companyId,
        branchId: dto.branchId,
        financialYearId: dto.financialYearId,
        partyId: dto.partyId,
        partyNameSnapshot: party.name,
        partyTradeNameSnapshot: party.tradeName || null,
        partyRegistrationTypeSnapshot: partyRegType,
        partyGstinSnapshot: partyGstinSnapshot || undefined,
        partyPanSnapshot: party.pan || null,
        billingAddressSnapshot: billingSnapshot,
        shippingAddressSnapshot: shippingSnapshot,
        taxRuleVersionSnapshot: 'GST-2024.11-IN',
        invoiceNumber,
        invoiceDate: dto.invoiceDate,
        dueDate: dto.dueDate || dto.invoiceDate,
        status,
        documentType,
        isRcm,
        taxClassification,
        promiseToPayDate: dto.promiseToPayDate,
        promiseToPayNotes: dto.promiseToPayNotes,
        supplyType: posResult.supplyType,
        placeOfSupplyStateCode: posStateCode,
        subtotalAmount: subtotal,
        cgstAmount: totalCgst,
        sgstAmount: totalSgst,
        igstAmount: totalIgst,
        cessAmount: totalCess,
        roundOffAmount: roundOff,
        totalAmount: finalTotal,
        notes: dto.notes,
        termsAndConditions: dto.termsAndConditions,
        idempotencyKey: dto.idempotencyKey,
        approvalStatus,
        items: computedLineEntities,
      } as any);

      invoice.party = party;
      const savedInvoice = await qr.manager.save(invoice);

      // 9a. If Draft, save and return without GL entries
      if (status === InvoiceStatus.DRAFT) {
        const notification = qr.manager.create(NotificationOrmEntity, {
          tenantId,
          userId,
          title: 'Invoice Draft Saved',
          message: `Draft invoice #${invoiceNumber} for ₹${finalTotal.toFixed(2)} saved. Not posted to general ledger.`,
          type: NotificationType.INVOICE_ISSUED,
          entityType: 'INVOICE',
          entityId: savedInvoice.id,
        });
        await qr.manager.save(notification);

        return this.toDto(savedInvoice);
      }

      // 10. For non-posting docs (Proforma, Delivery Challan, Purchase Order), do NOT post to General Ledger
      if (!isPostingDoc(documentType)) {
        const docLabel =
          documentType === DocumentType.PROFORMA_INVOICE
            ? 'Proforma Invoice'
            : documentType === DocumentType.DELIVERY_CHALLAN
              ? 'Delivery Challan'
              : 'Purchase Order';
        const notification = qr.manager.create(NotificationOrmEntity, {
          tenantId,
          userId,
          title: `${docLabel} Created`,
          message: `${invoiceNumber} (${party.name}) for ₹${finalTotal.toFixed(2)} created. Ready for conversion.`,
          type: NotificationType.INVOICE_ISSUED,
          entityType: 'INVOICE',
          entityId: savedInvoice.id,
        });
        await qr.manager.save(notification);

        return this.toDto(savedInvoice);
      }

      // 11. If directly Issued Tax/Purchase Invoice, Post Canonical Double-Entry Voucher
      const voucher =
        documentType === DocumentType.PURCHASE_INVOICE
          ? await this.postPurchaseVoucherForInvoice(
              qr,
              tenantId,
              companyId,
              userId,
              savedInvoice,
              party,
            )
          : await this.postSalesVoucherForInvoice(
              qr,
              tenantId,
              companyId,
              userId,
              savedInvoice,
              party,
            );

      savedInvoice.voucherId = voucher.id;
      await qr.manager.save(savedInvoice);

      // Notification
      const notification = qr.manager.create(NotificationOrmEntity, {
        tenantId,
        userId,
        title: 'Invoice Issued & Posted',
        message: `Invoice #${invoiceNumber} to ${party.name} for ₹${finalTotal.toFixed(2)} posted to books (Voucher ${voucher.voucherNumber}).`,
        type: NotificationType.INVOICE_ISSUED,
        entityType: 'INVOICE',
        entityId: savedInvoice.id,
      });
      await qr.manager.save(notification);

      return this.toDto(savedInvoice);
    });
      } catch (err: any) {
        const code = err?.code || err?.driverError?.code;
        const text = `${err?.detail || ''} ${err?.message || ''}`;
        const isDuplicateInvoiceNumber = code === '23505' && /invoice_number/i.test(text);
        if (autoNumber && isDuplicateInvoiceNumber && attempt < maxInvoiceNumberAttempts) {
          // Concurrent creation grabbed the same auto-generated number; recompute and retry.
          continue;
        }
        throw err;
      }
    }
    throw new ConflictException(
      'Unable to allocate a unique invoice number after multiple attempts. Please retry.',
    );
  }

  async updateInvoice(
    tenantId: string,
    companyId: string,
    userId: string,
    invoiceId: string,
    dto: CreateInvoiceDto,
  ): Promise<InvoiceDto> {
    if (!dto.items || dto.items.length === 0) {
      throw new BadRequestException('An invoice must contain at least one line item.');
    }
    assertSupportedDocumentType(dto.documentType);

    return this.uow.executeInTransaction(async (qr) => {
      const invoice = await qr.manager.findOne(InvoiceOrmEntity, {
        where: { id: invoiceId, tenantId, companyId },
        relations: ['items'],
      });

      if (!invoice) {
        throw new NotFoundException(`Invoice with ID '${invoiceId}' not found.`);
      }

      if (
        invoice.status === InvoiceStatus.ISSUED ||
        invoice.status === InvoiceStatus.CANCELLED
      ) {
        throw new BadRequestException(
          `Invoices in '${invoice.status}' status cannot be edited directly under statutory accounting rules. Issue a Credit Note under Section 34 or cancel the invoice.`,
        );
      }

      // 1. Verify party
      const party = await qr.manager.findOne(PartyOrmEntity, {
        where: { id: dto.partyId, tenantId, companyId },
      });
      if (!party) {
        throw new NotFoundException(`Party with ID '${dto.partyId}' not found.`);
      }

      const documentType = dto.documentType || invoice.documentType || DocumentType.TAX_INVOICE;
      const purchaseSide = isPurchaseDoc(documentType);
      if (purchaseSide && party.partyType === PartyType.CUSTOMER) {
        throw new BadRequestException('Selected party is a Customer. Purchase bills and purchase orders require a Vendor party.');
      }
      if (!purchaseSide && party.partyType === PartyType.VENDOR) {
        throw new BadRequestException('Selected party is a Vendor. Sales invoices require a Customer party.');
      }

      // 2. Verify branch
      const branch = await qr.manager.findOne(BranchOrmEntity, {
        where: { id: dto.branchId, tenantId, companyId },
      });
      if (!branch) {
        throw new NotFoundException(`Branch with ID '${dto.branchId}' not found.`);
      }

      // 3. Resolve Place of Supply
      const branchStateCode = branch.stateCode || '27';
      const supplierStateCode = purchaseSide
        ? (party.billingStateCode || branchStateCode)
        : branchStateCode;
      const posStateCode = purchaseSide
        ? (dto.placeOfSupplyStateCode || branchStateCode)
        : (dto.placeOfSupplyStateCode || party.billingStateCode || branchStateCode);
      const recipientStateCode = purchaseSide
        ? branchStateCode
        : (party.billingStateCode || posStateCode);

      const posResult = resolvePlaceOfSupply({
        supplierStateCode,
        recipientStateCode,
        placeOfSupplyStateCode: posStateCode,
      });

      const isRcm = dto.isRcm !== undefined ? dto.isRcm : invoice.isRcm;
      const taxClassification = dto.taxClassification || invoice.taxClassification || TaxClassification.TAXABLE;
      const isZeroRatedOrExempt = [
        TaxClassification.NIL_RATED,
        TaxClassification.EXEMPT,
        TaxClassification.NON_GST,
      ].includes(taxClassification);

      // 4. Delete old line items
      await qr.manager.delete(InvoiceItemOrmEntity, { invoiceId: invoice.id });

      // 5. Calculate new line items with strict GST rules
      let subtotal = new Decimal(0);
      let totalCgst = new Decimal(0);
      let totalSgst = new Decimal(0);
      let totalIgst = new Decimal(0);
      let totalCess = new Decimal(0);

      const computedLineEntities: InvoiceItemOrmEntity[] = [];

      for (const itemInput of dto.items) {
        const qty = new Decimal(itemInput.quantity || 1);
        const unitPrice = new Decimal(itemInput.unitPrice || 0);
        const discountPct = new Decimal(itemInput.discountPercent || 0);

        const gross = qty.times(unitPrice);
        const discountAmount = gross.times(discountPct).dividedBy(100).toDecimalPlaces(4);
        const taxableAmount = gross.minus(discountAmount).toDecimalPlaces(4);

        const gstRate = isZeroRatedOrExempt
          ? new Decimal(0)
          : new Decimal(itemInput.gstRatePercent !== undefined ? itemInput.gstRatePercent : 18);
        const cessRate = isZeroRatedOrExempt
          ? new Decimal(0)
          : new Decimal(itemInput.cessRatePercent || 0);

        const taxBreakup = calculateLineGst({
          taxableValue: taxableAmount.toString(),
          gstRatePercent: gstRate.toString(),
          cessRatePercent: cessRate.toString(),
          posResult,
        });

        const lineCgst = new Decimal(taxBreakup.cgstAmount || 0);
        const lineSgst = new Decimal(taxBreakup.sgstAmount || 0);
        const lineIgst = new Decimal(taxBreakup.igstAmount || 0);
        const lineCess = new Decimal(taxBreakup.cessAmount || 0);
        const lineTotal = new Decimal(taxBreakup.totalValue || 0);

        subtotal = subtotal.plus(taxableAmount);
        totalCgst = totalCgst.plus(lineCgst);
        totalSgst = totalSgst.plus(lineSgst);
        totalIgst = totalIgst.plus(lineIgst);
        totalCess = totalCess.plus(lineCess);

        const lineItem = qr.manager.create(InvoiceItemOrmEntity, {
          tenantId,
          itemId: itemInput.itemId,
          description: itemInput.description || 'Taxable Supply',
          hsnSacCode: itemInput.hsnSacCode || '998311',
          quantity: qty,
          uom: itemInput.uom || 'NOS',
          unitPrice,
          discountPercent: discountPct,
          discountAmount,
          taxableAmount,
          gstRatePercent: gstRate,
          cgstAmount: lineCgst,
          sgstAmount: lineSgst,
          igstAmount: lineIgst,
          cessAmount: lineCess,
          totalAmount: lineTotal,
          invoiceId: invoice.id,
        });

        computedLineEntities.push(lineItem);
      }

      await qr.manager.save(InvoiceItemOrmEntity, computedLineEntities);

      const totalTax = totalCgst.plus(totalSgst).plus(totalIgst).plus(totalCess);
      const totalBeforeRounding = subtotal.plus(totalTax);
      const finalTotal = totalBeforeRounding.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const roundOff = finalTotal.minus(totalBeforeRounding);

      // 6. Update Snapshots & Header
      const partyRegType =
        (party.registrationType as PartyRegistrationType) ||
        (party.gstin ? PartyRegistrationType.REGULAR : PartyRegistrationType.UNREGISTERED);
      const isUnregistered =
        partyRegType === PartyRegistrationType.UNREGISTERED ||
        partyRegType === PartyRegistrationType.OVERSEAS;
      const partyGstinSnapshot = isUnregistered ? null : (party.gstin || null);

      invoice.branchId = dto.branchId;
      invoice.financialYearId = dto.financialYearId;
      invoice.partyId = dto.partyId;
      invoice.partyNameSnapshot = party.name;
      invoice.partyTradeNameSnapshot = party.tradeName || undefined;
      invoice.partyRegistrationTypeSnapshot = partyRegType;
      invoice.partyGstinSnapshot = partyGstinSnapshot || undefined;
      invoice.partyPanSnapshot = party.pan || undefined;
      invoice.invoiceDate = dto.invoiceDate;
      invoice.dueDate = dto.dueDate || dto.invoiceDate;
      invoice.documentType = documentType;
      invoice.isRcm = isRcm;
      invoice.taxClassification = taxClassification;
      invoice.supplyType = posResult.supplyType;
      invoice.placeOfSupplyStateCode = posStateCode;
      invoice.subtotalAmount = subtotal;
      invoice.cgstAmount = totalCgst;
      invoice.sgstAmount = totalSgst;
      invoice.igstAmount = totalIgst;
      invoice.cessAmount = totalCess;
      invoice.roundOffAmount = roundOff;
      invoice.totalAmount = finalTotal;
      invoice.notes = dto.notes;
      invoice.termsAndConditions = dto.termsAndConditions;

      // Transition handling for Draft Invoices (all non-draft posting invoices post directly)
      if (invoice.status === InvoiceStatus.DRAFT && !dto.isDraft) {
        invoice.status = InvoiceStatus.ISSUED;
        invoice.approvalStatus = ApprovalStatus.APPROVED;
        if (isPostingDoc(documentType)) {
          const voucher =
            documentType === DocumentType.PURCHASE_INVOICE
              ? await this.postPurchaseVoucherForInvoice(
                  qr,
                  tenantId,
                  companyId,
                  userId,
                  invoice,
                  party,
                )
              : await this.postSalesVoucherForInvoice(
                  qr,
                  tenantId,
                  companyId,
                  userId,
                  invoice,
                  party,
                );
          invoice.voucherId = voucher.id;
        }
      }

      invoice.items = computedLineEntities;
      const updated = await qr.manager.save(invoice);
      updated.items = computedLineEntities;
      return this.toDto(updated);
    });
  }

  async previewConversion(
    tenantId: string,
    companyId: string,
    invoiceId: string,
  ): Promise<{
    invoice: InvoiceDto;
    targetDocumentType: DocumentType;
    suggestedBillNumber: string;
    suggestedVoucherNumber: string;
  }> {
    return this.uow.executeInTransaction(async (qr) => {
      const invoice = await qr.manager.findOne(InvoiceOrmEntity, {
        where: { id: invoiceId, tenantId, companyId },
        relations: ['party', 'items'],
      });
      if (!invoice) {
        throw new NotFoundException(`Invoice '${invoiceId}' not found.`);
      }
      if (
        invoice.documentType === DocumentType.TAX_INVOICE ||
        invoice.documentType === DocumentType.PURCHASE_INVOICE
      ) {
        throw new ConflictException(`Document is already converted to #${invoice.invoiceNumber}.`);
      }
      if (isNote(invoice.documentType)) {
        throw new BadRequestException('A credit or debit note cannot be converted into an invoice.');
      }

      const targetType =
        invoice.documentType === DocumentType.PURCHASE_ORDER
          ? DocumentType.PURCHASE_INVOICE
          : DocumentType.TAX_INVOICE;

      const suggestedBillNumber = await this.peekNextBillNumber(
        qr,
        tenantId,
        companyId,
        targetType,
        invoice.branchId,
      );

      const voucherType =
        targetType === DocumentType.PURCHASE_INVOICE ? VoucherType.PURCHASE : VoucherType.SALES;
      const suggestedVoucherNumber = await this.voucherService.previewSequenceNumber(
        tenantId,
        companyId,
        voucherType,
        'DEFAULT',
        invoice.financialYearId,
      );

      return {
        invoice: this.toDto(invoice),
        targetDocumentType: targetType,
        suggestedBillNumber,
        suggestedVoucherNumber,
      };
    });
  }

  async checkConversionNumbers(
    tenantId: string,
    companyId: string,
    billNumber?: string,
    voucherNumber?: string,
    financialYearId?: string,
  ): Promise<{
    billNumberAvailable: boolean;
    voucherNumberAvailable: boolean;
  }> {
    return this.uow.executeInTransaction(async (qr) => {
      let billNumberAvailable = true;
      const trimmedBill = billNumber?.trim();
      if (trimmedBill) {
        const dupBill = await qr.manager
          .createQueryBuilder(InvoiceOrmEntity, 'inv')
          .where('inv.tenantId = :tenantId', { tenantId })
          .andWhere('inv.companyId = :companyId', { companyId })
          .andWhere('LOWER(inv.invoiceNumber) = LOWER(:num)', { num: trimmedBill })
          .getOne();
        billNumberAvailable = !dupBill;
      }

      let voucherNumberAvailable = true;
      const trimmedVoucher = voucherNumber?.trim();
      if (trimmedVoucher) {
        const taken = await this.voucherService.isVoucherNumberTaken(
          tenantId,
          companyId,
          trimmedVoucher,
          financialYearId,
        );
        voucherNumberAvailable = !taken;
      }

      return { billNumberAvailable, voucherNumberAvailable };
    });
  }

  private async peekNextBillNumber(
    qr: any,
    tenantId: string,
    companyId: string,
    targetType: DocumentType,
    branchId?: string,
  ): Promise<string> {
    if (this.numberingService) {
      const series = await this.numberingService
        .getActiveSeriesForDocType(companyId, targetType, branchId)
        .catch(() => null);
      if (series && !series.isManual) {
        const prev = await this.numberingService
          .previewNextNumber(series.id)
          .catch(() => null);
        if (prev?.previewNumber) return prev.previewNumber;
      }
    }
    const prefix = docPrefix(targetType);
    const existingRows = await qr.manager
      .createQueryBuilder(InvoiceOrmEntity, 'inv')
      .select('inv.invoiceNumber', 'invoiceNumber')
      .where('inv.tenantId = :tenantId', { tenantId })
      .andWhere('inv.companyId = :companyId', { companyId })
      .andWhere('inv.documentType = :targetType', { targetType })
      .getRawMany();
    let maxSeq = existingRows.length;
    const used = new Set<string>();
    for (const r of existingRows) {
      const num = String(r.invoiceNumber || '');
      used.add(num.toLowerCase());
      const m = num.match(/(\d+)$/);
      if (m) {
        const n = parseInt(m[1], 10);
        if (n > maxSeq) maxSeq = n;
      }
    }
    let nextSeq = maxSeq + 1;
    let candidate = `${prefix}-${String(nextSeq).padStart(5, '0')}`;
    while (used.has(candidate.toLowerCase())) {
      nextSeq += 1;
      candidate = `${prefix}-${String(nextSeq).padStart(5, '0')}`;
    }
    return candidate;
  }

  async convertToTaxInvoice(
    tenantId: string,
    companyId: string,
    userId: string,
    invoiceId: string,
    opts?: { billNumber?: string; voucherNumber?: string; billDate?: string },
  ): Promise<InvoiceDto> {
    return this.uow.executeInTransaction(async (qr) => {
      // Lock the PO row first (no outer joins) so two concurrent users cannot convert the same PO.
      const locked = await qr.manager
        .createQueryBuilder(InvoiceOrmEntity, 'inv')
        .setLock('pessimistic_write')
        .where('inv.id = :invoiceId', { invoiceId })
        .andWhere('inv.tenantId = :tenantId', { tenantId })
        .andWhere('inv.companyId = :companyId', { companyId })
        .getOne();

      if (!locked) {
        throw new NotFoundException(`Invoice '${invoiceId}' not found.`);
      }

      if (
        locked.documentType === DocumentType.TAX_INVOICE ||
        locked.documentType === DocumentType.PURCHASE_INVOICE
      ) {
        throw new ConflictException(
          `This document was already converted to #${locked.invoiceNumber}.`,
        );
      }
      if (isNote(locked.documentType)) {
        throw new BadRequestException('A credit or debit note cannot be converted into an invoice.');
      }

      const invoice = await qr.manager.findOneOrFail(InvoiceOrmEntity, {
        where: { id: invoiceId, tenantId, companyId },
        relations: ['party', 'items'],
      });

      const targetType =
        invoice.documentType === DocumentType.PURCHASE_ORDER
          ? DocumentType.PURCHASE_INVOICE
          : DocumentType.TAX_INVOICE;

      let newInvoiceNumber: string;
      const customBillNumber = opts?.billNumber?.trim();
      if (customBillNumber) {
        const dup = await qr.manager
          .createQueryBuilder(InvoiceOrmEntity, 'inv')
          .where('inv.tenantId = :tenantId', { tenantId })
          .andWhere('inv.companyId = :companyId', { companyId })
          .andWhere('LOWER(inv.invoiceNumber) = LOWER(:num)', { num: customBillNumber })
          .getOne();
        if (dup) {
          throw new ConflictException(
            `Bill number "${customBillNumber}" already exists. Please choose another number.`,
          );
        }
        newInvoiceNumber = customBillNumber;
      } else {
        // Advisory lock per company+docType so concurrent conversions of different POs never pick the same fallback number.
        await qr.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`${companyId}:${targetType}`]);
        if (this.numberingService) {
          const series = await this.numberingService
            .getActiveSeriesForDocType(companyId, targetType, invoice.branchId)
            .catch(() => null);
          if (series && !series.isManual) {
            const alloc = await this.numberingService.allocateNextNumber(
              series.id,
              invoice.id,
              userId,
              undefined,
              qr.manager,
            );
            newInvoiceNumber = alloc.allocatedNumber;
          } else {
            newInvoiceNumber = await this.peekNextBillNumber(
              qr,
              tenantId,
              companyId,
              targetType,
              invoice.branchId,
            );
          }
        } else {
          newInvoiceNumber = await this.peekNextBillNumber(
            qr,
            tenantId,
            companyId,
            targetType,
            invoice.branchId,
          );
        }
      }

      if (opts?.billDate && /^\d{4}-\d{2}-\d{2}$/.test(opts.billDate)) {
        invoice.invoiceDate = opts.billDate;
      }
      invoice.documentType = targetType;
      invoice.invoiceNumber = newInvoiceNumber;
      invoice.status = InvoiceStatus.ISSUED;

      const customVoucherNumber = opts?.voucherNumber?.trim() || undefined;

      // Post double-entry voucher (validates customVoucherNumber uniqueness or allocates atomically)
      const voucher =
        targetType === DocumentType.PURCHASE_INVOICE
          ? await this.postPurchaseVoucherForInvoice(
              qr,
              tenantId,
              companyId,
              userId,
              invoice,
              invoice.party,
              customVoucherNumber,
            )
          : await this.postSalesVoucherForInvoice(
              qr,
              tenantId,
              companyId,
              userId,
              invoice,
              invoice.party,
              customVoucherNumber,
            );

      invoice.voucherId = voucher.id;
      const updated = await qr.manager.save(invoice);

      return this.toDto(updated);
    });
  }

  async setPromiseToPay(
    tenantId: string,
    companyId: string,
    invoiceId: string,
    dto: { promiseToPayDate?: string; promiseToPayNotes?: string },
  ): Promise<InvoiceDto> {
    return this.uow.executeInTransaction(async (qr) => {
      const invoice = await qr.manager.findOne(InvoiceOrmEntity, {
        where: { id: invoiceId, tenantId, companyId },
        relations: ['party', 'items'],
      });

      if (!invoice) {
        throw new NotFoundException(`Invoice '${invoiceId}' not found.`);
      }

      invoice.promiseToPayDate = dto.promiseToPayDate;
      invoice.promiseToPayNotes = dto.promiseToPayNotes;

      const updated = await qr.manager.save(invoice);
      return this.toDto(updated);
    });
  }

  async cancelInvoice(
    tenantId: string,
    companyId: string,
    invoiceId: string,
    userId: string,
    reason: string,
  ): Promise<InvoiceDto> {
    return this.uow.executeInTransaction(async (qr) => {
      const invoice = await qr.manager.findOne(InvoiceOrmEntity, {
        where: { id: invoiceId, tenantId, companyId },
        relations: ['party', 'items'],
      });

      if (!invoice) {
        throw new NotFoundException(`Invoice '${invoiceId}' not found.`);
      }

      if (invoice.status === InvoiceStatus.CANCELLED) {
        throw new BadRequestException('Invoice is already cancelled.');
      }

      // A note is cancelled by reversing its own voucher, so the adjustment leaves the books too.
      if (isNote(invoice.documentType)) {
        if (!this.noteService) throw new BadRequestException('Notes are not available.');
        await this.noteService.cancelNoteWithin(qr, tenantId, companyId, userId, invoice, reason);
        return this.toDto(invoice);
      }

      // An invoice that notes still adjust must keep standing; cancel those notes first.
      const activeNotes: { invoiceNumber: string }[] = await qr.query(
        `SELECT invoice_number AS "invoiceNumber" FROM invoices
          WHERE tenant_id = $1 AND status <> 'CANCELLED'
            AND (original_invoice_id = $2 OR ($3::uuid IS NOT NULL AND original_voucher_id = $3::uuid))`,
        [tenantId, invoice.id, invoice.voucherId || null],
      );
      if (activeNotes.length) {
        throw new BadRequestException(
          `${activeNotes.map((n) => n.invoiceNumber).join(', ')} ${activeNotes.length === 1 ? 'adjusts' : 'adjust'} this invoice. Cancel ${activeNotes.length === 1 ? 'that note' : 'those notes'} first.`,
        );
      }

      invoice.status = InvoiceStatus.CANCELLED;
      const updated = await qr.manager.save(invoice);

      if (this.numberingService) {
        try {
          await this.numberingService.cancelNumber(invoice.id, reason, userId, qr.manager);
        } catch {
          // If no allocation was registered, preserve clean cancellation
        }
      }

      return this.toDto(updated);
    });
  }

  private async postSalesVoucherForInvoice(
    qr: any,
    tenantId: string,
    companyId: string,
    userId: string,
    invoice: InvoiceOrmEntity,
    party: PartyOrmEntity,
    voucherNumber?: string,
  ) {
    // Resolve the company's ledgers once; prefer stable systemKey / gstTaxType
    // over fuzzy name matching so we never (e.g.) credit Input CGST instead of
    // Output CGST.
    const allLedgers: LedgerOrmEntity[] = await qr.manager
      .createQueryBuilder(LedgerOrmEntity, 'ledger')
      .where('ledger.tenant_id = :tenantId', { tenantId })
      .andWhere('ledger.company_id = :companyId', { companyId })
      .getMany();

    const bySystemKey = (key: string): LedgerOrmEntity | undefined =>
      allLedgers.find((l) => l.systemKey === key);

    // OUTPUT tax ledgers only - must never resolve to an Input/ITC ledger.
    const byOutputGst = (taxType: string): LedgerOrmEntity | undefined =>
      allLedgers.find((l) => {
        const nameU = l.name.toUpperCase();
        const isOutput =
          (l.systemKey || '').toUpperCase().includes('OUTPUT') ||
          nameU.startsWith('OUTPUT') ||
          nameU.includes('OUTPUT');
        if (!isOutput) return false;
        if (l.gstTaxType && String(l.gstTaxType).toUpperCase() === taxType) return true;
        return nameU.includes(taxType);
      });

    // 1. Customer (Sundry Debtor) ledger
    let customerLedgerId = party.ledgerId;
    if (!customerLedgerId) {
      const defaultDebtor = await qr.manager
        .createQueryBuilder(LedgerOrmEntity, 'ledger')
        .innerJoin('ledger.group', 'grp')
        .where('ledger.tenant_id = :tenantId', { tenantId })
        .andWhere('ledger.company_id = :companyId', { companyId })
        .andWhere('grp.name ILIKE :grp', { grp: '%Debtor%' })
        .getOne();
      if (!defaultDebtor) {
        throw new BadRequestException('No Sundry Debtors ledger configured for invoicing.');
      }
      customerLedgerId = defaultDebtor.id;
    }

    // 2. Sales ledger (prefer the seeded taxable-sales system ledger)
    const salesLedger =
      bySystemKey('LED_SALES_GST_DOMESTIC') ||
      (await qr.manager
        .createQueryBuilder(LedgerOrmEntity, 'ledger')
        .where('ledger.tenant_id = :tenantId', { tenantId })
        .andWhere('ledger.company_id = :companyId', { companyId })
        .andWhere('ledger.name ILIKE :name', { name: '%Sales%' })
        .getOne());
    if (!salesLedger) {
      throw new BadRequestException('No Sales ledger account found for company.');
    }

    // 3. OUTPUT tax ledgers
    const cgstLedger = bySystemKey('LED_CGST_OUTPUT') || byOutputGst('CGST');
    const sgstLedger = bySystemKey('LED_SGST_OUTPUT') || byOutputGst('SGST');
    const igstLedger = bySystemKey('LED_IGST_OUTPUT') || byOutputGst('IGST');

    const subtotal = new Decimal(invoice.subtotalAmount || 0);
    const cgst = new Decimal(invoice.cgstAmount || 0);
    const sgst = new Decimal(invoice.sgstAmount || 0);
    const igst = new Decimal(invoice.igstAmount || 0);
    const cess = new Decimal(invoice.cessAmount || 0);
    const roundedTotal = new Decimal(invoice.totalAmount || 0);
    const isRcm = Boolean(invoice.isRcm);

    const custLedgerId: string = customerLedgerId as string;

    const entries: { ledgerId: string; entryType: EntryType; amount: string }[] = [];

    if (isRcm) {
      // Reverse charge: supplier does not collect output GST (the recipient
      // discharges it directly), so only the taxable sale is booked.
      entries.push({ ledgerId: custLedgerId, entryType: EntryType.DEBIT, amount: subtotal.toFixed(4) });
      entries.push({ ledgerId: salesLedger.id, entryType: EntryType.CREDIT, amount: subtotal.toFixed(4) });
    } else {
      // Debit customer with the rounded invoice total; credit taxable sale and
      // each applicable OUTPUT tax; Round Off absorbs the rounding difference so
      // the voucher balances WITHOUT misstating Sales revenue.
      entries.push({ ledgerId: custLedgerId, entryType: EntryType.DEBIT, amount: roundedTotal.toFixed(4) });
      entries.push({ ledgerId: salesLedger.id, entryType: EntryType.CREDIT, amount: subtotal.toFixed(4) });

      if (cgst.greaterThan(0)) {
        if (!cgstLedger) throw new BadRequestException('No Output CGST ledger configured for company.');
        entries.push({ ledgerId: cgstLedger.id, entryType: EntryType.CREDIT, amount: cgst.toFixed(4) });
      }
      if (sgst.greaterThan(0)) {
        if (!sgstLedger) throw new BadRequestException('No Output SGST ledger configured for company.');
        entries.push({ ledgerId: sgstLedger.id, entryType: EntryType.CREDIT, amount: sgst.toFixed(4) });
      }
      if (igst.greaterThan(0)) {
        if (!igstLedger) throw new BadRequestException('No Output IGST ledger configured for company.');
        entries.push({ ledgerId: igstLedger.id, entryType: EntryType.CREDIT, amount: igst.toFixed(4) });
      }

      // Cess -> dedicated Output Cess liability ledger (never folded into Sales).
      if (cess.greaterThan(0)) {
        const cessLedgerId = await this.resolveOrCreateCessLedger(
          qr, tenantId, companyId, allLedgers, 'OUTPUT',
        );
        entries.push({ ledgerId: cessLedgerId, entryType: EntryType.CREDIT, amount: cess.toFixed(4) });
      }

      // Round Off: balance the rounded customer debit against exact credits.
      const exactCredits = subtotal.plus(cgst).plus(sgst).plus(igst).plus(cess);
      const roundOff = roundedTotal.minus(exactCredits); // >0 => need extra credit
      if (!roundOff.isZero()) {
        const roundOffLedger =
          bySystemKey('LED_ROUND_OFF') ||
          allLedgers.find((l) => {
            const n = l.name.toUpperCase();
            return n.includes('ROUND OFF') || n.includes('ROUND-OFF') || n.includes('ROUNDING');
          });
        if (roundOffLedger) {
          entries.push({
            ledgerId: roundOffLedger.id,
            entryType: roundOff.greaterThan(0) ? EntryType.CREDIT : EntryType.DEBIT,
            amount: roundOff.abs().toFixed(4),
          });
        } else {
          // No Round Off ledger configured: bill the exact amount so the voucher
          // balances without touching Sales or tax lines. entries[0] = customer.
          entries[0]!.amount = exactCredits.toFixed(4);
        }
      }
    }

    // Hard invariant: Sum(Debits) === Sum(Credits). We no longer silently plug
    // any residual into the Sales line.
    let debits = new Decimal(0);
    let credits = new Decimal(0);
    for (const e of entries) {
      if (e.entryType === EntryType.DEBIT) debits = debits.plus(new Decimal(e.amount));
      else credits = credits.plus(new Decimal(e.amount));
    }
    if (!debits.minus(credits).isZero()) {
      throw new BadRequestException(
        `Sales voucher for invoice ${invoice.invoiceNumber} does not balance ` +
          `(Dr ${debits.toFixed(2)} vs Cr ${credits.toFixed(2)}). Check GST/Round Off ledger configuration.`,
      );
    }

    return await this.voucherService.createAndPostVoucher(
      tenantId,
      companyId,
      userId,
      {
        branchId: invoice.branchId,
        financialYearId: invoice.financialYearId,
        voucherType: VoucherType.SALES,
        voucherDate: invoice.invoiceDate,
        voucherNumber,
        narration: `Tax Invoice #${invoice.invoiceNumber} to ${party.name}`,
        entries,
      },
      `invoice-voucher-${invoice.id}`,
    );
  }

  /**
   * Posts a canonical double-entry PURCHASE voucher for a Purchase Bill:
   * Dr Purchase / Expense (taxable) + Dr Input GST (CGST/SGST/IGST/Cess)
   * Cr Vendor (Sundry Creditors) (total) +/- Round Off.
   */
  private async postPurchaseVoucherForInvoice(
    qr: any,
    tenantId: string,
    companyId: string,
    userId: string,
    invoice: InvoiceOrmEntity,
    party: PartyOrmEntity,
    voucherNumber?: string,
  ) {
    const allLedgers: LedgerOrmEntity[] = await qr.manager
      .createQueryBuilder(LedgerOrmEntity, 'ledger')
      .where('ledger.tenant_id = :tenantId', { tenantId })
      .andWhere('ledger.company_id = :companyId', { companyId })
      .getMany();

    const bySystemKey = (key: string): LedgerOrmEntity | undefined =>
      allLedgers.find((l) => l.systemKey === key);

    const byInputGst = (taxType: string): LedgerOrmEntity | undefined =>
      allLedgers.find((l) => {
        const nameU = l.name.toUpperCase();
        const isInput =
          (l.systemKey || '').toUpperCase().includes('INPUT') ||
          nameU.startsWith('INPUT') ||
          nameU.includes('INPUT');
        if (!isInput) return false;
        if (l.gstTaxType && String(l.gstTaxType).toUpperCase() === taxType) return true;
        return nameU.includes(taxType);
      });

    // 1. Vendor (Sundry Creditor) ledger
    let vendorLedgerId = party.ledgerId;
    if (!vendorLedgerId) {
      const defaultCreditor = await qr.manager
        .createQueryBuilder(LedgerOrmEntity, 'ledger')
        .innerJoin('ledger.group', 'grp')
        .where('ledger.tenant_id = :tenantId', { tenantId })
        .andWhere('ledger.company_id = :companyId', { companyId })
        .andWhere('grp.name ILIKE :grp', { grp: '%Creditor%' })
        .getOne();
      if (!defaultCreditor) {
        throw new BadRequestException('No Sundry Creditors ledger configured for purchase billing.');
      }
      vendorLedgerId = defaultCreditor.id;
    }

    // 2. Purchase ledger
    const purchaseLedger =
      bySystemKey('LED_PURCHASE_GST_DOMESTIC') ||
      (await qr.manager
        .createQueryBuilder(LedgerOrmEntity, 'ledger')
        .where('ledger.tenant_id = :tenantId', { tenantId })
        .andWhere('ledger.company_id = :companyId', { companyId })
        .andWhere('ledger.name ILIKE :name', { name: '%Purchase%' })
        .getOne());
    if (!purchaseLedger) {
      throw new BadRequestException('No Purchase ledger account found for company.');
    }

    // 3. INPUT tax ledgers
    const cgstLedger = bySystemKey('LED_CGST_INPUT') || byInputGst('CGST');
    const sgstLedger = bySystemKey('LED_SGST_INPUT') || byInputGst('SGST');
    const igstLedger = bySystemKey('LED_IGST_INPUT') || byInputGst('IGST');

    const subtotal = new Decimal(invoice.subtotalAmount || 0);
    const cgst = new Decimal(invoice.cgstAmount || 0);
    const sgst = new Decimal(invoice.sgstAmount || 0);
    const igst = new Decimal(invoice.igstAmount || 0);
    const cess = new Decimal(invoice.cessAmount || 0);
    const roundedTotal = new Decimal(invoice.totalAmount || 0);
    const isRcm = Boolean(invoice.isRcm);

    const vendLedgerId: string = vendorLedgerId as string;
    const entries: { ledgerId: string; entryType: EntryType; amount: string }[] = [];

    if (isRcm) {
      entries.push({ ledgerId: purchaseLedger.id, entryType: EntryType.DEBIT, amount: subtotal.toFixed(4) });
      entries.push({ ledgerId: vendLedgerId, entryType: EntryType.CREDIT, amount: subtotal.toFixed(4) });
    } else {
      entries.push({ ledgerId: vendLedgerId, entryType: EntryType.CREDIT, amount: roundedTotal.toFixed(4) });
      entries.push({ ledgerId: purchaseLedger.id, entryType: EntryType.DEBIT, amount: subtotal.toFixed(4) });

      if (cgst.greaterThan(0)) {
        if (!cgstLedger) throw new BadRequestException('No Input CGST ledger configured for company.');
        entries.push({ ledgerId: cgstLedger.id, entryType: EntryType.DEBIT, amount: cgst.toFixed(4) });
      }
      if (sgst.greaterThan(0)) {
        if (!sgstLedger) throw new BadRequestException('No Input SGST ledger configured for company.');
        entries.push({ ledgerId: sgstLedger.id, entryType: EntryType.DEBIT, amount: sgst.toFixed(4) });
      }
      if (igst.greaterThan(0)) {
        if (!igstLedger) throw new BadRequestException('No Input IGST ledger configured for company.');
        entries.push({ ledgerId: igstLedger.id, entryType: EntryType.DEBIT, amount: igst.toFixed(4) });
      }
      if (cess.greaterThan(0)) {
        const cessLedgerId = await this.resolveOrCreateCessLedger(
          qr, tenantId, companyId, allLedgers, 'INPUT',
        );
        entries.push({ ledgerId: cessLedgerId, entryType: EntryType.DEBIT, amount: cess.toFixed(4) });
      }

      const exactDebits = subtotal.plus(cgst).plus(sgst).plus(igst).plus(cess);
      const roundOff = roundedTotal.minus(exactDebits); // >0 => vendor credit > debits => need extra debit
      if (!roundOff.isZero()) {
        const roundOffLedger =
          bySystemKey('LED_ROUND_OFF') ||
          allLedgers.find((l) => {
            const n = l.name.toUpperCase();
            return n.includes('ROUND OFF') || n.includes('ROUND-OFF') || n.includes('ROUNDING');
          });
        if (roundOffLedger) {
          entries.push({
            ledgerId: roundOffLedger.id,
            entryType: roundOff.greaterThan(0) ? EntryType.DEBIT : EntryType.CREDIT,
            amount: roundOff.abs().toFixed(4),
          });
        } else {
          entries[0]!.amount = exactDebits.toFixed(4);
        }
      }
    }

    let debits = new Decimal(0);
    let credits = new Decimal(0);
    for (const e of entries) {
      if (e.entryType === EntryType.DEBIT) debits = debits.plus(new Decimal(e.amount));
      else credits = credits.plus(new Decimal(e.amount));
    }
    if (!debits.minus(credits).isZero()) {
      throw new BadRequestException(
        `Purchase voucher for bill ${invoice.invoiceNumber} does not balance ` +
          `(Dr ${debits.toFixed(2)} vs Cr ${credits.toFixed(2)}). Check GST/Round Off ledger configuration.`,
      );
    }

    return await this.voucherService.createAndPostVoucher(
      tenantId,
      companyId,
      userId,
      {
        branchId: invoice.branchId,
        financialYearId: invoice.financialYearId,
        voucherType: VoucherType.PURCHASE,
        voucherDate: invoice.invoiceDate,
        voucherNumber,
        narration: `Purchase Bill #${invoice.invoiceNumber} from ${party.name}`,
        entries,
      },
      `invoice-voucher-${invoice.id}`,
    );
  }

  /**
   * Returns the id of the company's Output/Input Cess ledger, provisioning a
   * locked system ledger under "Duties & Taxes" if none exists.
   */
  private async resolveOrCreateCessLedger(
    qr: any,
    tenantId: string,
    companyId: string,
    allLedgers: LedgerOrmEntity[],
    direction: 'OUTPUT' | 'INPUT' = 'OUTPUT',
  ): Promise<string> {
    const sysKey = direction === 'INPUT' ? 'LED_CESS_INPUT' : 'LED_CESS_OUTPUT';
    const existing = allLedgers.find((l) => {
      const n = l.name.toUpperCase();
      return (
        l.systemKey === sysKey ||
        (l.gstTaxType && String(l.gstTaxType).toUpperCase() === 'CESS' && n.includes(direction)) ||
        (n.includes(direction) && n.includes('CESS'))
      );
    });
    if (existing) return existing.id;

    const dutiesGroup = await qr.manager
      .createQueryBuilder(LedgerGroupOrmEntity, 'grp')
      .where('grp.tenant_id = :tenantId', { tenantId })
      .andWhere('grp.company_id = :companyId', { companyId })
      .andWhere('(grp.system_key = :sk OR grp.name ILIKE :nm)', {
        sk: 'GRP_DUTIES_AND_TAXES',
        nm: '%Duties%Tax%',
      })
      .getOne();
    if (!dutiesGroup) {
      throw new BadRequestException(
        'Cannot book GST cess: no "Duties & Taxes" ledger group is configured.',
      );
    }

    const cessLedger = qr.manager.create(LedgerOrmEntity, {
      tenantId,
      companyId,
      groupId: dutiesGroup.id,
      code: direction === 'INPUT' ? '2118' : '2119',
      name: direction === 'INPUT' ? 'Input Cess' : 'Output Cess',
      systemKey: sysKey,
      isLocked: true,
      isSystem: true,
      gstTaxType: 'CESS' as any,
      isActive: true,
    });
    const saved = await qr.manager.save(LedgerOrmEntity, cessLedger);
    allLedgers.push(saved);
    return saved.id;
  }

  private toDto(inv: InvoiceOrmEntity): InvoiceDto {
    const isUnreg =
      inv.partyRegistrationTypeSnapshot === 'UNREGISTERED' ||
      inv.partyRegistrationTypeSnapshot === 'OVERSEAS' ||
      inv.party?.registrationType === PartyRegistrationType.UNREGISTERED;

    const resolvedGstin = isUnreg
      ? undefined
      : inv.partyGstinSnapshot || inv.party?.gstin || undefined;

    return {
      id: inv.id,
      tenantId: inv.tenantId,
      companyId: inv.companyId,
      branchId: inv.branchId,
      financialYearId: inv.financialYearId,
      partyId: inv.partyId,
      partyNameSnapshot: inv.partyNameSnapshot || inv.party?.name,
      partyTradeNameSnapshot: inv.partyTradeNameSnapshot || inv.party?.tradeName,
      partyRegistrationTypeSnapshot:
        (inv.partyRegistrationTypeSnapshot as PartyRegistrationType) ||
        inv.party?.registrationType ||
        (inv.party?.gstin ? PartyRegistrationType.REGULAR : PartyRegistrationType.UNREGISTERED),
      partyGstinSnapshot: isUnreg ? undefined : (inv.partyGstinSnapshot || inv.party?.gstin || undefined),
      partyPanSnapshot: inv.partyPanSnapshot || inv.party?.pan,
      billingAddressSnapshot: inv.billingAddressSnapshot,
      shippingAddressSnapshot: inv.shippingAddressSnapshot,
      taxRuleVersionSnapshot: inv.taxRuleVersionSnapshot,
      taxRateSourcesSnapshot: inv.taxRateSourcesSnapshot,
      party: inv.party || inv.partyNameSnapshot
        ? {
            id: inv.party?.id || inv.partyId,
            name: inv.partyNameSnapshot || inv.party?.name || '',
            tradeName: inv.partyTradeNameSnapshot || inv.party?.tradeName,
            partyType: inv.party?.partyType || PartyType.CUSTOMER,
            registrationType:
              (inv.partyRegistrationTypeSnapshot as PartyRegistrationType) ||
              inv.party?.registrationType ||
              PartyRegistrationType.UNREGISTERED,
            currency: inv.party?.currency || 'INR',
            gstin: resolvedGstin,
            pan: inv.partyPanSnapshot || inv.party?.pan,
            email: inv.party?.email,
            phone: inv.party?.phone,
            billingAddressLine1:
              (inv.billingAddressSnapshot as any)?.addressLine1 || inv.party?.billingAddressLine1,
            billingCity:
              (inv.billingAddressSnapshot as any)?.city || inv.party?.billingCity,
            billingState:
              (inv.billingAddressSnapshot as any)?.state || inv.party?.billingState,
            billingStateCode:
              (inv.billingAddressSnapshot as any)?.stateCode || inv.party?.billingStateCode,
            billingPincode:
              (inv.billingAddressSnapshot as any)?.pincode || inv.party?.billingPincode,
          }
        : undefined,
      invoiceNumber: inv.invoiceNumber,
      invoiceDate: inv.invoiceDate,
      dueDate: inv.dueDate,
      status: inv.status,
      documentType: inv.documentType || DocumentType.TAX_INVOICE,
      isRcm: inv.isRcm || false,
      taxClassification: inv.taxClassification || TaxClassification.TAXABLE,
      promiseToPayDate: inv.promiseToPayDate,
      promiseToPayNotes: inv.promiseToPayNotes,
      supplyType: inv.supplyType,
      placeOfSupplyStateCode: inv.placeOfSupplyStateCode,
      subtotalAmount: inv.subtotalAmount ? new Decimal(inv.subtotalAmount).toFixed(2) : '0.00',
      cgstAmount: inv.cgstAmount ? new Decimal(inv.cgstAmount).toFixed(2) : '0.00',
      sgstAmount: inv.sgstAmount ? new Decimal(inv.sgstAmount).toFixed(2) : '0.00',
      igstAmount: inv.igstAmount ? new Decimal(inv.igstAmount).toFixed(2) : '0.00',
      cessAmount: inv.cessAmount ? new Decimal(inv.cessAmount).toFixed(2) : '0.00',
      roundOffAmount: inv.roundOffAmount ? new Decimal(inv.roundOffAmount).toFixed(2) : '0.00',
      totalAmount: inv.totalAmount ? new Decimal(inv.totalAmount).toFixed(2) : '0.00',
      notes: inv.notes,
      termsAndConditions: inv.termsAndConditions,
      voucherId: inv.voucherId,
      originalVoucherId: inv.originalVoucherId ?? undefined,
      originalInvoiceId: inv.originalInvoiceId ?? undefined,
      originalDocumentNumber: inv.originalDocumentNumber ?? undefined,
      originalDocumentDate: inv.originalDocumentDate ?? undefined,
      noteReason: inv.noteReason ?? undefined,
      approvalStatus: inv.approvalStatus,
      approvedBy: inv.approvedBy,
      approvedAt: inv.approvedAt?.toISOString(),
      rejectionReason: inv.rejectionReason,
      items: inv.items
        ? inv.items.map((it) => ({
            id: it.id,
            itemId: it.itemId,
            description: it.description,
            hsnSacCode: it.hsnSacCode,
            quantity: it.quantity ? it.quantity.toFixed(2) : '1.00',
            uom: it.uom,
            unitPrice: it.unitPrice ? it.unitPrice.toFixed(2) : '0.00',
            discountPercent: it.discountPercent ? it.discountPercent.toFixed(2) : '0.00',
            discountAmount: it.discountAmount ? it.discountAmount.toFixed(2) : '0.00',
            taxableAmount: it.taxableAmount ? it.taxableAmount.toFixed(2) : '0.00',
            gstRatePercent: it.gstRatePercent ? it.gstRatePercent.toFixed(2) : '0.00',
            cgstAmount: it.cgstAmount ? it.cgstAmount.toFixed(2) : '0.00',
            sgstAmount: it.sgstAmount ? it.sgstAmount.toFixed(2) : '0.00',
            igstAmount: it.igstAmount ? it.igstAmount.toFixed(2) : '0.00',
            cessAmount: it.cessAmount ? it.cessAmount.toFixed(2) : '0.00',
            totalAmount: it.totalAmount ? it.totalAmount.toFixed(2) : '0.00',
          }))
        : [],
      createdAt: inv.createdAt?.toISOString(),
      updatedAt: inv.updatedAt?.toISOString(),
    };
  }
}
