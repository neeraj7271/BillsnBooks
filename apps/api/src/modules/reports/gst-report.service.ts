import { Injectable, NotFoundException } from '@nestjs/common';
import type { QueryRunner } from 'typeorm';
import {
  DocumentType,
  InvoiceStatus,
  PartyRegistrationType,
  TaxClassification,
} from '@platform/shared-types';
import { UnitOfWorkService } from '../../infrastructure/persistence/unit-of-work/unit-of-work.service';
import { CompanyOrmEntity } from '../../infrastructure/persistence/entities/company.orm-entity';
import { InvoiceOrmEntity } from '../../infrastructure/persistence/entities/invoice.orm-entity';
import {
  classifyLedger,
  fyStartOf,
  loadGroupIndex,
  loadLedgers,
  loadPostedLines,
  r2,
  todayIso,
} from './report-helpers';

/** CBIC Notification No. 12/2024-CT: B2C Large threshold reduced from ₹2.5L to ₹1L. */
const B2CL_THRESHOLD = 100_000;

export interface TaxAmounts {
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
  totalTax: number;
  invoiceValue: number;
}

function emptyTaxAmounts(): TaxAmounts {
  return { taxableValue: 0, cgst: 0, sgst: 0, igst: 0, cess: 0, totalTax: 0, invoiceValue: 0 };
}

function addTaxAmounts(target: TaxAmounts, delta: Partial<TaxAmounts>, sign = 1) {
  target.taxableValue += sign * (delta.taxableValue || 0);
  target.cgst += sign * (delta.cgst || 0);
  target.sgst += sign * (delta.sgst || 0);
  target.igst += sign * (delta.igst || 0);
  target.cess += sign * (delta.cess || 0);
  target.totalTax += sign * (delta.totalTax || 0);
  target.invoiceValue += sign * (delta.invoiceValue || 0);
}

function roundTaxAmounts(a: TaxAmounts): TaxAmounts {
  return {
    taxableValue: r2(a.taxableValue),
    cgst: r2(a.cgst),
    sgst: r2(a.sgst),
    igst: r2(a.igst),
    cess: r2(a.cess),
    totalTax: r2(a.totalTax),
    invoiceValue: r2(a.invoiceValue),
  };
}

function isRegisteredParty(inv: InvoiceOrmEntity): boolean {
  const gstin = (inv.partyGstinSnapshot || inv.party?.gstin || '').trim();
  if (!gstin) return false;
  const regType = inv.partyRegistrationTypeSnapshot || inv.party?.registrationType;
  return (
    regType !== PartyRegistrationType.UNREGISTERED &&
    regType !== PartyRegistrationType.OVERSEAS
  );
}

function formatGstnDate(isoDate?: string | null): string {
  if (!isoDate) return '';
  const parts = String(isoDate).slice(0, 10).split('-');
  if (parts.length !== 3) return String(isoDate);
  return `${parts[2]}-${parts[1]}-${parts[0]}`;
}

function groupItemsByRate(inv: InvoiceOrmEntity) {
  const byRate = new Map<
    number,
    { rt: number; txval: number; camt: number; samt: number; iamt: number; csamt: number }
  >();
  for (const item of inv.items || []) {
    const rt = Number(item.gstRatePercent || 0);
    const cur = byRate.get(rt) || { rt, txval: 0, camt: 0, samt: 0, iamt: 0, csamt: 0 };
    cur.txval += Number(item.taxableAmount || 0);
    cur.camt += Number(item.cgstAmount || 0);
    cur.samt += Number(item.sgstAmount || 0);
    cur.iamt += Number(item.igstAmount || 0);
    cur.csamt += Number(item.cessAmount || 0);
    byRate.set(rt, cur);
  }
  return Array.from(byRate.values()).map((x, idx) => ({
    num: (idx + 1) * 100 + Math.round(x.rt),
    itm_det: {
      rt: x.rt,
      txval: r2(x.txval),
      camt: r2(x.camt),
      samt: r2(x.samt),
      iamt: r2(x.iamt),
      csamt: r2(x.csamt),
    },
  }));
}

function validateForGstr1(inv: InvoiceOrmEntity): string | null {
  const pos = (inv.placeOfSupplyStateCode || inv.party?.billingStateCode || '').trim();
  if (!/^\d{2}$/.test(pos)) {
    return 'Missing or invalid 2-digit Place of Supply state code.';
  }
  const regType = inv.partyRegistrationTypeSnapshot || inv.party?.registrationType;
  const gstin = (inv.partyGstinSnapshot || inv.party?.gstin || '').trim();
  if (
    regType &&
    regType !== PartyRegistrationType.UNREGISTERED &&
    regType !== PartyRegistrationType.OVERSEAS &&
    !/^[0-9A-Z]{15}$/.test(gstin)
  ) {
    return `Registered party (${regType}) is missing a valid 15-character GSTIN.`;
  }
  const cgst = Number(inv.cgstAmount || 0);
  const sgst = Number(inv.sgstAmount || 0);
  const igst = Number(inv.igstAmount || 0);
  if (inv.supplyType === 'INTRA_STATE' && igst > 0.01) {
    return 'Tax mismatch: Intra-state supply cannot carry IGST.';
  }
  if (inv.supplyType === 'INTER_STATE' && (cgst > 0.01 || sgst > 0.01)) {
    return 'Tax mismatch: Inter-state supply cannot carry CGST/SGST.';
  }
  const items = inv.items || [];
  if (items.length === 0) {
    return 'Document has no line items for HSN summary.';
  }
  if (items.some((it) => !it.hsnSacCode || !String(it.hsnSacCode).trim())) {
    return 'One or more line items are missing an HSN/SAC code.';
  }
  return null;
}

function isZeroRatedParty(inv: InvoiceOrmEntity): boolean {
  const regType = inv.partyRegistrationTypeSnapshot || inv.party?.registrationType;
  return (
    regType === PartyRegistrationType.SEZ_UNIT ||
    regType === PartyRegistrationType.SEZ_DEVELOPER ||
    regType === PartyRegistrationType.OVERSEAS ||
    regType === PartyRegistrationType.DEEMED_EXPORT
  );
}

@Injectable()
export class GstReportService {
  constructor(private readonly uow: UnitOfWorkService) {}

  private async resolveCompany(qr: QueryRunner, tenantId: string, companyId: string) {
    const company = await qr.manager.findOne(CompanyOrmEntity, {
      where: { id: companyId, tenantId },
    });
    if (!company) throw new NotFoundException(`Company '${companyId}' not found.`);
    return company;
  }

  /**
   * Form GSTR-1 (Outward Supplies) — CBIC Table 4 (B2B), Table 5 (B2CL > ₹1L),
   * Table 7 (B2CS consolidated), Table 9B (CDNR/CDNUR), and Table 12 (HSN B2B/B2C).
   */
  async getGstr1Report(tenantId: string, companyId: string, fromDate?: string, toDate?: string) {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const company = await this.resolveCompany(qr, tenantId, companyId);
      const to = toDate || todayIso();
      const from = fromDate || fyStartOf(to);

      const docs = await qr.manager
        .getRepository(InvoiceOrmEntity)
        .createQueryBuilder('inv')
        .leftJoinAndSelect('inv.party', 'party')
        .leftJoinAndSelect('inv.items', 'items')
        .where('inv.tenant_id = :tenantId', { tenantId })
        .andWhere('inv.company_id = :companyId', { companyId })
        .andWhere('inv.status IN (:...statuses)', { statuses: [InvoiceStatus.ISSUED, InvoiceStatus.PAID] })
        .andWhere(`COALESCE(inv.document_type, 'TAX_INVOICE') IN ('TAX_INVOICE', 'CREDIT_NOTE')`)
        .andWhere('inv.invoice_date >= :from', { from })
        .andWhere('inv.invoice_date <= :to', { to })
        .orderBy('inv.invoice_date', 'ASC')
        .getMany();

      const b2b: any[] = [];
      const b2cl: any[] = [];
      const b2csMap = new Map<string, any>();
      const cdnr: any[] = [];
      const cdnur: any[] = [];
      const hsnB2bMap = new Map<string, any>();
      const hsnB2cMap = new Map<string, any>();
      const uncertain: any[] = [];

      const addHsn = (map: Map<string, any>, inv: InvoiceOrmEntity, sign: number) => {
        for (const item of inv.items || []) {
          const hsn = item.hsnSacCode || '998311';
          const uom = item.uom || 'NOS';
          const rate = Number(item.gstRatePercent || 0);
          const key = `${hsn}|${uom}|${rate}`;
          const row = map.get(key) || {
            hsnSacCode: hsn,
            description: item.description || hsn,
            uom,
            gstRatePercent: rate,
            quantity: 0,
            taxableValue: 0,
            cgst: 0,
            sgst: 0,
            igst: 0,
            cess: 0,
            totalTax: 0,
            totalValue: 0,
          };
          const cgst = Number(item.cgstAmount || 0);
          const sgst = Number(item.sgstAmount || 0);
          const igst = Number(item.igstAmount || 0);
          const cess = Number(item.cessAmount || 0);
          row.quantity += sign * Number(item.quantity || 0);
          row.taxableValue += sign * Number(item.taxableAmount || 0);
          row.cgst += sign * cgst;
          row.sgst += sign * sgst;
          row.igst += sign * igst;
          row.cess += sign * cess;
          row.totalTax += sign * (cgst + sgst + igst + cess);
          row.totalValue += sign * Number(item.totalAmount || 0);
          map.set(key, row);
        }
      };

      for (const inv of docs) {
        const isCn = inv.documentType === DocumentType.CREDIT_NOTE;
        const registered = isRegisteredParty(inv);
        const taxable = Number(inv.subtotalAmount || 0);
        const cgst = Number(inv.cgstAmount || 0);
        const sgst = Number(inv.sgstAmount || 0);
        const igst = Number(inv.igstAmount || 0);
        const cess = Number(inv.cessAmount || 0);
        const total = Number(inv.totalAmount || 0);
        const pos = inv.placeOfSupplyStateCode || inv.party?.billingStateCode || '27';
        const gstin = (inv.partyGstinSnapshot || inv.party?.gstin || '').trim();
        const partyName = inv.partyNameSnapshot || inv.party?.name || 'Customer';

        const uncertainReason = validateForGstr1(inv);
        if (uncertainReason) {
          uncertain.push({
            invoiceId: inv.id,
            invoiceNumber: inv.invoiceNumber,
            invoiceDate: inv.invoiceDate,
            documentType: inv.documentType || DocumentType.TAX_INVOICE,
            partyName,
            totalAmount: r2(total),
            reason: uncertainReason,
          });
          continue;
        }

        const rateItems = groupItemsByRate(inv);
        addHsn(registered ? hsnB2bMap : hsnB2cMap, inv, isCn ? -1 : 1);

        if (isCn) {
          const noteRow = {
            noteNumber: inv.invoiceNumber,
            noteDate: inv.invoiceDate,
            noteType: 'C',
            originalNumber: inv.originalDocumentNumber || '—',
            originalDate: inv.originalDocumentDate || '—',
            reason: inv.noteReason || 'Sales Return',
            partyName,
            gstin: gstin || undefined,
            posStateCode: pos,
            supplyType: inv.supplyType,
            taxableValue: r2(taxable),
            cgst: r2(cgst),
            sgst: r2(sgst),
            igst: r2(igst),
            cess: r2(cess),
            totalTax: r2(cgst + sgst + igst + cess),
            noteValue: r2(total),
            rateItems,
          };
          if (registered) {
            cdnr.push(noteRow);
          } else if (inv.supplyType === 'INTER_STATE' && total > B2CL_THRESHOLD) {
            cdnur.push(noteRow);
          } else {
            // Unregistered B2CS credit note reduces B2CS consolidated bucket
            for (const item of inv.items || []) {
              const rate = Number(item.gstRatePercent || 0);
              const k = `${pos}|${inv.supplyType}|${rate}`;
              const bucket = b2csMap.get(k) || {
                posStateCode: pos,
                supplyType: inv.supplyType,
                gstRatePercent: rate,
                taxableValue: 0,
                cgst: 0,
                sgst: 0,
                igst: 0,
                cess: 0,
                totalTax: 0,
                totalValue: 0,
              };
              const ic = Number(item.cgstAmount || 0);
              const is = Number(item.sgstAmount || 0);
              const ii = Number(item.igstAmount || 0);
              const icess = Number(item.cessAmount || 0);
              bucket.taxableValue -= Number(item.taxableAmount || 0);
              bucket.cgst -= ic;
              bucket.sgst -= is;
              bucket.igst -= ii;
              bucket.cess -= icess;
              bucket.totalTax -= ic + is + ii + icess;
              bucket.totalValue -= Number(item.totalAmount || 0);
              b2csMap.set(k, bucket);
            }
          }
          continue;
        }

        // TAX_INVOICE
        if (registered) {
          const regType = inv.partyRegistrationTypeSnapshot || inv.party?.registrationType;
          const invTyp =
            regType === PartyRegistrationType.SEZ_UNIT || regType === PartyRegistrationType.SEZ_DEVELOPER
              ? 'SEWP'
              : regType === PartyRegistrationType.DEEMED_EXPORT
                ? 'DE'
                : 'R';
          b2b.push({
            invoiceNumber: inv.invoiceNumber,
            invoiceDate: inv.invoiceDate,
            partyName,
            gstin,
            posStateCode: pos,
            supplyType: inv.supplyType,
            isRcm: Boolean(inv.isRcm),
            invTyp,
            taxableValue: r2(taxable),
            cgst: r2(cgst),
            sgst: r2(sgst),
            igst: r2(igst),
            cess: r2(cess),
            totalTax: r2(cgst + sgst + igst + cess),
            invoiceValue: r2(total),
            rateItems,
          });
        } else if (inv.supplyType === 'INTER_STATE' && total > B2CL_THRESHOLD) {
          b2cl.push({
            invoiceNumber: inv.invoiceNumber,
            invoiceDate: inv.invoiceDate,
            partyName,
            posStateCode: pos,
            taxableValue: r2(taxable),
            igst: r2(igst),
            cess: r2(cess),
            totalTax: r2(igst + cess),
            invoiceValue: r2(total),
            rateItems,
          });
        } else {
          for (const item of inv.items || []) {
            const rate = Number(item.gstRatePercent || 0);
            const k = `${pos}|${inv.supplyType}|${rate}`;
            const bucket = b2csMap.get(k) || {
              posStateCode: pos,
              supplyType: inv.supplyType,
              gstRatePercent: rate,
              taxableValue: 0,
              cgst: 0,
              sgst: 0,
              igst: 0,
              cess: 0,
              totalTax: 0,
              totalValue: 0,
            };
            const ic = Number(item.cgstAmount || 0);
            const is = Number(item.sgstAmount || 0);
            const ii = Number(item.igstAmount || 0);
            const icess = Number(item.cessAmount || 0);
            bucket.taxableValue += Number(item.taxableAmount || 0);
            bucket.cgst += ic;
            bucket.sgst += is;
            bucket.igst += ii;
            bucket.cess += icess;
            bucket.totalTax += ic + is + ii + icess;
            bucket.totalValue += Number(item.totalAmount || 0);
            b2csMap.set(k, bucket);
          }
        }
      }

      const roundBucket = (list: any[]) =>
        list.map((x) => ({
          ...x,
          quantity: x.quantity !== undefined ? r2(x.quantity) : undefined,
          taxableValue: r2(x.taxableValue),
          cgst: r2(x.cgst),
          sgst: r2(x.sgst),
          igst: r2(x.igst),
          cess: r2(x.cess),
          totalTax: r2(x.totalTax),
          totalValue: x.totalValue !== undefined ? r2(x.totalValue) : undefined,
        }));

      const b2cs = roundBucket(Array.from(b2csMap.values()));
      const hsnB2b = roundBucket(Array.from(hsnB2bMap.values()));
      const hsnB2c = roundBucket(Array.from(hsnB2cMap.values()));

      const sumSection = (arr: any[], sign = 1) => {
        const t = emptyTaxAmounts();
        for (const r of arr) {
          addTaxAmounts(
            t,
            {
              taxableValue: r.taxableValue,
              cgst: r.cgst,
              sgst: r.sgst,
              igst: r.igst,
              cess: r.cess,
              totalTax: r.totalTax,
              invoiceValue: r.invoiceValue ?? r.noteValue ?? r.totalValue ?? 0,
            },
            sign,
          );
        }
        return roundTaxAmounts(t);
      };

      const netOutward = emptyTaxAmounts();
      addTaxAmounts(netOutward, sumSection(b2b), 1);
      addTaxAmounts(netOutward, sumSection(b2cl), 1);
      addTaxAmounts(netOutward, sumSection(b2cs), 1);
      addTaxAmounts(netOutward, sumSection(cdnr), -1);
      addTaxAmounts(netOutward, sumSection(cdnur), -1);

      // Table 13: Document Issue Summary (including Cancelled)
      const allIssuedDocs = await qr.manager
        .getRepository(InvoiceOrmEntity)
        .createQueryBuilder('inv')
        .where('inv.tenant_id = :tenantId', { tenantId })
        .andWhere('inv.company_id = :companyId', { companyId })
        .andWhere('inv.status IN (:...statuses)', {
          statuses: [InvoiceStatus.ISSUED, InvoiceStatus.PAID, InvoiceStatus.CANCELLED],
        })
        .andWhere(
          `COALESCE(inv.document_type, 'TAX_INVOICE') IN ('TAX_INVOICE', 'CREDIT_NOTE', 'DEBIT_NOTE', 'DELIVERY_CHALLAN')`,
        )
        .andWhere('inv.invoice_date >= :from', { from })
        .andWhere('inv.invoice_date <= :to', { to })
        .orderBy('inv.invoice_number', 'ASC')
        .getMany();

      const docBuckets: Array<{ docNum: number; docType: string; label: string }> = [
        { docNum: 1, docType: DocumentType.TAX_INVOICE, label: 'Invoices for outward supply' },
        { docNum: 4, docType: DocumentType.DEBIT_NOTE, label: 'Debit Note' },
        { docNum: 5, docType: DocumentType.CREDIT_NOTE, label: 'Credit Note' },
        { docNum: 10, docType: DocumentType.DELIVERY_CHALLAN, label: 'Delivery Challan' },
      ];
      const docIssue = docBuckets
        .map((b) => {
          const matched = allIssuedDocs.filter(
            (d) => (d.documentType || DocumentType.TAX_INVOICE) === b.docType,
          );
          if (matched.length === 0) return null;
          const nums = matched.map((m) => m.invoiceNumber).sort();
          const cancelled = matched.filter((m) => m.status === InvoiceStatus.CANCELLED).length;
          return {
            docNum: b.docNum,
            label: b.label,
            from: nums[0],
            to: nums[nums.length - 1],
            totnum: matched.length,
            cancel: cancelled,
            netIssue: matched.length - cancelled,
          };
        })
        .filter(Boolean);

      return {
        companyId,
        companyName: company.legalName,
        fromDate: from,
        toDate: to,
        b2clThreshold: B2CL_THRESHOLD,
        summary: {
          b2bCount: b2b.length,
          b2clCount: b2cl.length,
          b2csCount: b2cs.length,
          cdnrCount: cdnr.length,
          cdnurCount: cdnur.length,
          uncertainCount: uncertain.length,
          netOutward: roundTaxAmounts(netOutward),
        },
        tables: {
          b2b,
          b2cl,
          b2cs,
          cdnr,
          cdnur,
          hsnB2b,
          hsnB2c,
          docIssue,
          uncertain,
        },
      };
    });
  }

  /**
   * Exports Form GSTR-1 in the official GSTN JSON schema (ready for GST Portal upload).
   */
  async exportGstr1Json(tenantId: string, companyId: string, fromDate?: string, toDate?: string) {
    const report = await this.getGstr1Report(tenantId, companyId, fromDate, toDate);
    const branches: any[] = await this.uow.executeInTransaction((qr) =>
      qr.query(
        `SELECT gstin FROM branches WHERE tenant_id = $1 AND company_id = $2 AND gstin IS NOT NULL AND gstin <> '' ORDER BY is_head_office DESC LIMIT 1`,
        [tenantId, companyId],
      ),
    );
    const companyGstin = (branches?.[0]?.gstin || '27AAACP0000A1Z5').trim();
    const toParts = String(report.toDate).slice(0, 10).split('-');
    const fp = toParts.length === 3 ? `${toParts[1]}${toParts[0]}` : '122026';

    // Group B2B by recipient GSTIN (ctin)
    const b2bByCtin = new Map<string, any[]>();
    for (const r of report.tables.b2b) {
      const list = b2bByCtin.get(r.gstin) || [];
      list.push({
        inum: r.invoiceNumber,
        idt: formatGstnDate(r.invoiceDate),
        val: r.invoiceValue,
        pos: r.posStateCode,
        rchrg: r.isRcm ? 'Y' : 'N',
        inv_typ: r.invTyp || 'R',
        itms: r.rateItems || [],
      });
      b2bByCtin.set(r.gstin, list);
    }

    // Group B2CL by PoS
    const b2clByPos = new Map<string, any[]>();
    for (const r of report.tables.b2cl) {
      const list = b2clByPos.get(r.posStateCode) || [];
      list.push({
        inum: r.invoiceNumber,
        idt: formatGstnDate(r.invoiceDate),
        val: r.invoiceValue,
        itms: r.rateItems || [],
      });
      b2clByPos.set(r.posStateCode, list);
    }

    // Group CDNR by recipient GSTIN (ctin)
    const cdnrByCtin = new Map<string, any[]>();
    for (const r of report.tables.cdnr) {
      const list = cdnrByCtin.get(r.gstin) || [];
      list.push({
        ntty: r.noteType || 'C',
        nt_num: r.noteNumber,
        nt_dt: formatGstnDate(r.noteDate),
        p_gst: 'N',
        pos: r.posStateCode,
        rchrg: 'N',
        inv_typ: 'R',
        val: r.noteValue,
        itms: r.rateItems || [],
      });
      cdnrByCtin.set(r.gstin, list);
    }

    const mapHsn = (rows: any[]) =>
      rows.map((h, i) => ({
        num: i + 1,
        hsn_sc: h.hsnSacCode,
        desc: h.description,
        uqc: h.uom || 'NOS',
        qty: h.quantity,
        rt: h.gstRatePercent,
        txval: h.taxableValue,
        camt: h.cgst,
        samt: h.sgst,
        iamt: h.igst,
        csamt: h.cess,
      }));

    const payload = {
      gstin: companyGstin,
      fp,
      version: 'GST3.1.6',
      hash: 'hash',
      b2b: Array.from(b2bByCtin.entries()).map(([ctin, inv]) => ({ ctin, inv })),
      b2cl: Array.from(b2clByPos.entries()).map(([pos, inv]) => ({ pos, inv })),
      b2cs: report.tables.b2cs.map((r: any) => ({
        sply_ty: r.supplyType === 'INTER_STATE' ? 'INTER' : 'INTRA',
        pos: r.posStateCode,
        typ: 'OE',
        rt: r.gstRatePercent,
        txval: r.taxableValue,
        camt: r.cgst,
        samt: r.sgst,
        iamt: r.igst,
        csamt: r.cess,
      })),
      cdnr: Array.from(cdnrByCtin.entries()).map(([ctin, nt]) => ({ ctin, nt })),
      cdnur: report.tables.cdnur.map((r: any) => ({
        typ: 'B2CL',
        ntty: r.noteType || 'C',
        nt_num: r.noteNumber,
        nt_dt: formatGstnDate(r.noteDate),
        p_gst: 'N',
        pos: r.posStateCode,
        val: r.noteValue,
        itms: r.rateItems || [],
      })),
      hsn: {
        hsn_b2b: mapHsn(report.tables.hsnB2b),
        hsn_b2c: mapHsn(report.tables.hsnB2c),
      },
      doc_issue: {
        doc_det: (report.tables.docIssue || []).map((d: any) => ({
          doc_num: d.docNum,
          docs: [
            {
              num: 1,
              from: d.from,
              to: d.to,
              totnum: d.totnum,
              cancel: d.cancel,
              net_issue: d.netIssue,
            },
          ],
        })),
      },
    };

    return {
      filename: `GSTR1_${companyGstin}_${fp}.json`,
      payload,
    };
  }

  /**
   * Form GSTR-3B (Monthly Summary Return) — Table 3.1 (Outward + RCM Inward)
   * and Table 4 (Eligible ITC from Input GST ledgers + RCM ITC).
   */
  async getGstr3bReport(tenantId: string, companyId: string, fromDate?: string, toDate?: string) {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const company = await this.resolveCompany(qr, tenantId, companyId);
      const to = toDate || todayIso();
      const from = fromDate || fyStartOf(to);

      const docs = await qr.manager
        .getRepository(InvoiceOrmEntity)
        .createQueryBuilder('inv')
        .leftJoinAndSelect('inv.party', 'party')
        .where('inv.tenant_id = :tenantId', { tenantId })
        .andWhere('inv.company_id = :companyId', { companyId })
        .andWhere('inv.status IN (:...statuses)', { statuses: [InvoiceStatus.ISSUED, InvoiceStatus.PAID] })
        .andWhere(
          `COALESCE(inv.document_type, 'TAX_INVOICE') IN ('TAX_INVOICE', 'CREDIT_NOTE', 'PURCHASE_INVOICE', 'DEBIT_NOTE')`,
        )
        .andWhere('inv.invoice_date >= :from', { from })
        .andWhere('inv.invoice_date <= :to', { to })
        .getMany();

      const t31a = emptyTaxAmounts(); // Outward taxable (other than zero-rated, nil, exempt)
      const t31b = emptyTaxAmounts(); // Outward zero-rated
      const t31c = emptyTaxAmounts(); // Nil-rated & Exempt
      const t31d = emptyTaxAmounts(); // Inward supplies liable to RCM
      const t31e = emptyTaxAmounts(); // Non-GST outward

      for (const inv of docs) {
        const docType = inv.documentType || DocumentType.TAX_INVOICE;
        const delta = {
          taxableValue: Number(inv.subtotalAmount || 0),
          cgst: Number(inv.cgstAmount || 0),
          sgst: Number(inv.sgstAmount || 0),
          igst: Number(inv.igstAmount || 0),
          cess: Number(inv.cessAmount || 0),
          totalTax:
            Number(inv.cgstAmount || 0) +
            Number(inv.sgstAmount || 0) +
            Number(inv.igstAmount || 0) +
            Number(inv.cessAmount || 0),
          invoiceValue: Number(inv.totalAmount || 0),
        };

        if (docType === DocumentType.PURCHASE_INVOICE || docType === DocumentType.DEBIT_NOTE) {
          if (inv.isRcm) {
            addTaxAmounts(t31d, delta, docType === DocumentType.DEBIT_NOTE ? -1 : 1);
          }
          continue;
        }

        const sign = docType === DocumentType.CREDIT_NOTE ? -1 : 1;
        if (inv.taxClassification === TaxClassification.NON_GST) {
          addTaxAmounts(t31e, delta, sign);
        } else if (
          inv.taxClassification === TaxClassification.NIL_RATED ||
          inv.taxClassification === TaxClassification.EXEMPT
        ) {
          addTaxAmounts(t31c, delta, sign);
        } else if (isZeroRatedParty(inv)) {
          addTaxAmounts(t31b, delta, sign);
        } else {
          addTaxAmounts(t31a, delta, sign);
        }
      }

      // Table 4(A)(5): All other ITC directly from posted Input GST ledger entries
      // (covers both app-created Purchase Bills and imported Purchase Registers, net of Debit Notes).
      const groups = await loadGroupIndex(qr, tenantId, companyId);
      const ledgers = await loadLedgers(qr, tenantId, companyId);
      const kinds = new Map(ledgers.map((l) => [l.id, classifyLedger(l, groups)]));
      const byId = new Map(ledgers.map((l) => [l.id, l]));

      const inputTaxIds = ledgers
        .filter((l) => {
          const k = kinds.get(l.id)!;
          if (!k.isTax && !l.gstTaxType) return false;
          const n = l.name.toUpperCase();
          return n.includes('INPUT') && !n.includes('OUTPUT');
        })
        .map((l) => l.id);

      const itcOther = emptyTaxAmounts();
      if (inputTaxIds.length > 0) {
        const lines = await loadPostedLines(qr, tenantId, companyId, {
          from,
          to,
          ledgerIds: inputTaxIds,
          voucherTypes: ['PURCHASE', 'DEBIT_NOTE'],
        });
        for (const l of lines) {
          const ledger = byId.get(l.ledgerId);
          if (!ledger) continue;
          const sign = l.isDebit ? 1 : -1;
          const head = (ledger.gstTaxType || '').toUpperCase() || ledger.name.toUpperCase();
          if (head.includes('CGST')) itcOther.cgst += sign * l.amount;
          else if (head.includes('SGST')) itcOther.sgst += sign * l.amount;
          else if (head.includes('IGST')) itcOther.igst += sign * l.amount;
          else if (head.includes('CESS')) itcOther.cess += sign * l.amount;
          itcOther.totalTax += sign * l.amount;
        }
      }

      const rcmItc = roundTaxAmounts(t31d);
      const otherItc = roundTaxAmounts(itcOther);
      const netItc = roundTaxAmounts({
        taxableValue: 0,
        cgst: rcmItc.cgst + otherItc.cgst,
        sgst: rcmItc.sgst + otherItc.sgst,
        igst: rcmItc.igst + otherItc.igst,
        cess: rcmItc.cess + otherItc.cess,
        totalTax: rcmItc.totalTax + otherItc.totalTax,
        invoiceValue: 0,
      });

      const out31a = roundTaxAmounts(t31a);
      const out31b = roundTaxAmounts(t31b);
      const outputTax = roundTaxAmounts({
        taxableValue: out31a.taxableValue + out31b.taxableValue,
        cgst: out31a.cgst + out31b.cgst,
        sgst: out31a.sgst + out31b.sgst,
        igst: out31a.igst + out31b.igst,
        cess: out31a.cess + out31b.cess,
        totalTax: out31a.totalTax + out31b.totalTax,
        invoiceValue: out31a.invoiceValue + out31b.invoiceValue,
      });

      return {
        companyId,
        companyName: company.legalName,
        fromDate: from,
        toDate: to,
        table31: {
          outwardTaxable: out31a,
          outwardZeroRated: out31b,
          outwardNilExempt: roundTaxAmounts(t31c),
          inwardRcm: rcmItc,
          outwardNonGst: roundTaxAmounts(t31e),
        },
        table4: {
          rcmItc,
          allOtherItc: otherItc,
          reversedItc: emptyTaxAmounts(),
          netItc,
        },
        netPayable: {
          outputTax,
          eligibleItc: netItc,
          rcmCashLiability: rcmItc,
          netPayableAfterItc: roundTaxAmounts({
            taxableValue: 0,
            cgst: Math.max(0, outputTax.cgst - netItc.cgst),
            sgst: Math.max(0, outputTax.sgst - netItc.sgst),
            igst: Math.max(0, outputTax.igst - netItc.igst),
            cess: Math.max(0, outputTax.cess - netItc.cess),
            totalTax: Math.max(0, outputTax.totalTax - netItc.totalTax),
            invoiceValue: 0,
          }),
        },
      };
    });
  }
}
