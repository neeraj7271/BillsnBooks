import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import type { QueryRunner } from 'typeorm';
import { Decimal } from 'decimal.js';
import {
  ApprovalStatus,
  CreateNoteDto,
  DocumentType,
  EntryType,
  InvoiceStatus,
  NOTE_REASONS,
  NoteSourceDto,
  PartyRegistrationType,
  SupplyType,
  TaxClassification,
  VoucherType,
} from '@platform/shared-types';
import { UnitOfWorkService } from '../../infrastructure/persistence/unit-of-work/unit-of-work.service';
import { InvoiceOrmEntity } from '../../infrastructure/persistence/entities/invoice.orm-entity';
import { InvoiceItemOrmEntity } from '../../infrastructure/persistence/entities/invoice-item.orm-entity';
import { PartyOrmEntity } from '../../infrastructure/persistence/entities/party.orm-entity';
import { VoucherService } from '../voucher/voucher.service';
import { NumberingService } from '../numbering/numbering.service';
import { classifyLedger, loadGroupIndex, loadLedgers, toIsoDate } from '../reports/report-helpers';

type TaxHead = 'CGST' | 'SGST' | 'IGST' | 'CESS';
const TAX_HEADS: TaxHead[] = ['CGST', 'SGST', 'IGST', 'CESS'];
const GST_RATES = [0, 0.1, 0.25, 1.5, 3, 5, 12, 18, 28, 40];
const EPS = new Decimal('0.005');
const d2 = (v: Decimal.Value) => new Decimal(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/** Ledger facts needed to read a voucher's legs; loaded once per request. */
interface LedgerContext {
  taxHead: Map<string, TaxHead | null>;
  isRoundOff: Set<string>;
  names: Map<string, string>;
  bySystemKey: Map<string, string>;
}

/** A posted sales / purchase voucher read back into document terms. */
interface SourceAnalysis {
  voucherId: string;
  voucherType: 'SALES' | 'PURCHASE';
  voucherNumber: string;
  voucherDate: string;
  branchId: string;
  partyLedgerId: string;
  goodsLedgerId: string;
  taxLedger: Partial<Record<TaxHead, string>>;
  taxable: Decimal;
  tax: Record<TaxHead, Decimal>;
  total: Decimal;
  supplyType: 'INTRA_STATE' | 'INTER_STATE' | 'NO_TAX';
  invoice?: {
    id: string;
    invoiceNumber: string;
    invoiceDate: string;
    partyId: string;
    placeOfSupplyStateCode: string;
    hsnSacCode?: string;
  };
  imported?: { documentNumber?: string; hsnCode?: string; partyName?: string; partyGstin?: string };
  partyId?: string;
  partyName: string;
  partyGstin?: string;
  used: { taxable: Decimal; tax: Record<TaxHead, Decimal>; total: Decimal };
}

/**
 * Credit notes (reduce a sale) and debit notes (purchase returns).
 *
 * A note is stored as an `invoices` row (document_type CREDIT_NOTE / DEBIT_NOTE)
 * and always adjusts one posted voucher: an app tax invoice's SALES voucher, or
 * an imported SALES / PURCHASE voucher. Its own voucher is built from the
 * original voucher's ledgers with the sides flipped, and is posted in the same
 * transaction as the note so the two can never disagree. Cumulative notes can
 * never exceed the original's taxable value, any tax head, or its total.
 */
@Injectable()
export class NoteService {
  constructor(
    private readonly uow: UnitOfWorkService,
    private readonly voucherService: VoucherService,
    @Optional() private readonly numberingService?: NumberingService,
  ) {}

  // ---------------------------------------------------------------------------
  // Sources: documents a note can still be raised against
  // ---------------------------------------------------------------------------

  async listSources(
    tenantId: string,
    companyId: string,
    opts: { noteType: string; partyId?: string; search?: string; voucherId?: string; limit?: number },
  ): Promise<NoteSourceDto[]> {
    const voucherType = this.sourceVoucherType(opts.noteType);
    const limit = Math.min(Math.max(opts.limit || 50, 1), 200);
    return this.uow.executeInTransaction(async (qr) => {
      const search = opts.search?.trim() ? `%${opts.search.trim()}%` : null;
      const rows: { id: string }[] = await qr.query(
        `SELECT v.id
           FROM vouchers v
           LEFT JOIN invoices i ON i.voucher_id = v.id AND i.tenant_id = v.tenant_id
           LEFT JOIN import_rows ir ON ir.generated_voucher_id = v.id AND ir.tenant_id = v.tenant_id
          WHERE v.tenant_id = $1 AND v.company_id = $2 AND v.voucher_type = $3
            AND v.status = 'POSTED' AND v.reversal_of_id IS NULL
            AND (i.id IS NULL OR (COALESCE(i.document_type, 'TAX_INVOICE') IN ('TAX_INVOICE', 'PURCHASE_INVOICE') AND i.status IN ('ISSUED','PAID')))
            AND ($4::uuid IS NULL OR v.id = $4::uuid)
            AND ($5::text IS NULL OR v.voucher_number ILIKE $5 OR i.invoice_number ILIKE $5
                 OR i.party_name_snapshot ILIKE $5 OR ir.parsed_data->>'voucherNumber' ILIKE $5
                 OR ir.parsed_data->>'partyName' ILIKE $5)
            AND ($6::uuid IS NULL OR i.party_id = $6::uuid OR EXISTS (
                  SELECT 1 FROM journal_entries je JOIN parties p ON p.ledger_id = je.ledger_id
                   WHERE je.voucher_id = v.id AND p.id = $6::uuid))
          ORDER BY v.voucher_date DESC, v.created_at DESC
          LIMIT $7`,
        [tenantId, companyId, voucherType, opts.voucherId || null, search, opts.partyId || null, limit],
      );
      if (rows.length === 0) return [];
      const ctx = await this.loadLedgerContext(qr, tenantId, companyId);
      const out: NoteSourceDto[] = [];
      for (const r of rows) {
        let a: SourceAnalysis;
        try {
          a = await this.analyse(qr, tenantId, companyId, r.id, voucherType, ctx);
        } catch {
          continue; // a voucher we cannot read as a document is not offered
        }
        const remainingTotal = a.total.minus(a.used.total);
        // When a specific voucher is asked for, return it even if fully adjusted so the UI can say so.
        if (remainingTotal.lessThanOrEqualTo(EPS) && !opts.voucherId) continue;
        let items: NoteSourceDto['items'];
        if (a.invoice?.id) {
          const itemRows: any[] = await qr.query(
            `SELECT description, hsn_sac_code AS "hsnSacCode", quantity, uom,
                    unit_price AS "unitPrice", gst_rate_percent AS "gstRatePercent",
                    taxable_amount AS "taxableAmount"
               FROM invoice_items
              WHERE invoice_id = $1
              ORDER BY created_at ASC, id ASC`,
            [a.invoice.id],
          );
          if (itemRows.length > 0) {
            items = itemRows.map((it) => ({
              description: String(it.description || ''),
              hsnSacCode: it.hsnSacCode || undefined,
              quantity: Number(it.quantity || 1),
              uom: String(it.uom || 'NOS'),
              unitPrice: Number(it.unitPrice || 0),
              gstRatePercent: Number(it.gstRatePercent ?? 18),
              taxableAmount: Number(it.taxableAmount || 0),
            }));
          }
        }
        out.push(this.toSourceDto(a, items));
      }
      return out;
    });
  }

  // ---------------------------------------------------------------------------
  // Create
  // ---------------------------------------------------------------------------

  async createNote(tenantId: string, companyId: string, userId: string, dto: CreateNoteDto): Promise<string> {
    const voucherType = this.sourceVoucherType(dto.noteType);
    const isCredit = dto.noteType === 'CREDIT_NOTE';
    const docType = isCredit ? DocumentType.CREDIT_NOTE : DocumentType.DEBIT_NOTE;
    const label = isCredit ? 'Credit note' : 'Debit note';

    if (!dto.originalVoucherId) throw new BadRequestException('Choose the invoice or bill this note adjusts.');
    if (!dto.noteDate || !/^\d{4}-\d{2}-\d{2}$/.test(dto.noteDate)) throw new BadRequestException('Enter a valid note date.');
    if (!dto.reason || !(NOTE_REASONS as readonly string[]).includes(dto.reason)) {
      throw new BadRequestException(`Choose a reason: ${NOTE_REASONS.join(', ')}.`);
    }
    if (!Array.isArray(dto.items) || dto.items.length === 0) throw new BadRequestException(`${label} needs at least one line.`);

    return this.uow.executeInTransaction(async (qr) => {
      if (dto.idempotencyKey) {
        const [existing] = await qr.query(
          `SELECT id FROM invoices WHERE tenant_id = $1 AND company_id = $2 AND idempotency_key = $3 LIMIT 1`,
          [tenantId, companyId, dto.idempotencyKey],
        );
        if (existing) return existing.id as string;
      }

      // Serialise notes against the same original so the limits below cannot be raced.
      await qr.query(`SELECT id FROM vouchers WHERE id = $1 AND tenant_id = $2 FOR UPDATE`, [dto.originalVoucherId, tenantId]);
      const ctx = await this.loadLedgerContext(qr, tenantId, companyId);
      const src = await this.analyse(qr, tenantId, companyId, dto.originalVoucherId, voucherType, ctx);

      if (dto.noteDate < src.voucherDate) {
        throw new BadRequestException(`The note date cannot be before the original document's date (${src.voucherDate}).`);
      }
      if (!src.partyId) {
        throw new BadRequestException(
          `No party master is linked to ledger "${ctx.names.get(src.partyLedgerId) || src.partyName}". ` +
            `Create the ${isCredit ? 'customer' : 'vendor'} in Parties (linked to that ledger) first.`,
        );
      }
      const party = await qr.manager.findOne(PartyOrmEntity, { where: { id: src.partyId, tenantId, companyId } });
      if (!party) throw new NotFoundException('The party on the original document no longer exists.');

      const [fy] = await qr.query(
        `SELECT id FROM financial_years WHERE tenant_id = $1 AND company_id = $2 AND $3::date BETWEEN start_date AND end_date LIMIT 1`,
        [tenantId, companyId, dto.noteDate],
      );
      if (!fy) throw new BadRequestException(`No financial year covers ${dto.noteDate}. Create it first.`);

      // ---- Lines
      let taxable = new Decimal(0);
      const tax: Record<TaxHead, Decimal> = { CGST: new Decimal(0), SGST: new Decimal(0), IGST: new Decimal(0), CESS: new Decimal(0) };
      const lines: InvoiceItemOrmEntity[] = [];
      dto.items.forEach((it, idx) => {
        const n = idx + 1;
        const qty = new Decimal(Number(it.quantity) || 0);
        const price = new Decimal(Number(it.unitPrice) || 0);
        const rate = Number(it.gstRatePercent);
        if (!it.description?.trim()) throw new BadRequestException(`Line ${n}: enter a description.`);
        if (qty.lessThanOrEqualTo(0)) throw new BadRequestException(`Line ${n}: quantity must be more than zero.`);
        if (price.lessThanOrEqualTo(0)) throw new BadRequestException(`Line ${n}: rate must be more than zero.`);
        if (!GST_RATES.includes(rate)) throw new BadRequestException(`Line ${n}: ${it.gstRatePercent}% is not a GST rate.`);
        if (rate > 0 && src.supplyType === 'NO_TAX') {
          throw new BadRequestException(`Line ${n}: the original document carried no GST, so the note cannot charge GST.`);
        }
        const lineTaxable = d2(qty.times(price));
        const lineTax = d2(lineTaxable.times(rate).dividedBy(100));
        let cgst = new Decimal(0);
        let sgst = new Decimal(0);
        let igst = new Decimal(0);
        if (src.supplyType === 'INTER_STATE') igst = lineTax;
        else if (src.supplyType === 'INTRA_STATE') {
          cgst = d2(lineTax.dividedBy(2));
          sgst = lineTax.minus(cgst);
        }
        taxable = taxable.plus(lineTaxable);
        tax.CGST = tax.CGST.plus(cgst);
        tax.SGST = tax.SGST.plus(sgst);
        tax.IGST = tax.IGST.plus(igst);
        lines.push(
          qr.manager.create(InvoiceItemOrmEntity, {
            tenantId,
            description: it.description.trim(),
            hsnSacCode: (it.hsnSacCode || src.invoice?.hsnSacCode || src.imported?.hsnCode || '').trim(),
            quantity: qty,
            uom: it.uom || 'NOS',
            unitPrice: price,
            discountPercent: new Decimal(0),
            discountAmount: new Decimal(0),
            taxableAmount: lineTaxable,
            gstRatePercent: new Decimal(rate),
            cgstAmount: cgst,
            sgstAmount: sgst,
            igstAmount: igst,
            cessAmount: new Decimal(0),
            totalAmount: lineTaxable.plus(lineTax),
          } as any),
        );
      });
      const total = TAX_HEADS.reduce((s, h) => s.plus(tax[h]), taxable);

      // ---- Limits: a note can only take back what the original still has.
      const money = (v: Decimal) => `₹${v.toFixed(2)}`;
      const remTaxable = src.taxable.minus(src.used.taxable);
      if (taxable.greaterThan(remTaxable.plus(EPS))) {
        throw new BadRequestException(
          `Taxable value ${money(taxable)} is more than what is left on ${this.docNumber(src)} (${money(remTaxable)}).`,
        );
      }
      for (const h of TAX_HEADS) {
        const rem = src.tax[h].minus(src.used.tax[h]);
        if (tax[h].greaterThan(rem.plus(EPS))) {
          throw new BadRequestException(`${h} ${money(tax[h])} is more than the ${h} left on ${this.docNumber(src)} (${money(rem)}).`);
        }
      }
      const remTotal = src.total.minus(src.used.total);
      if (total.greaterThan(remTotal.plus(EPS))) {
        throw new BadRequestException(`Total ${money(total)} is more than what is left on ${this.docNumber(src)} (${money(remTotal)}).`);
      }

      // ---- Number
      const noteId = crypto.randomUUID();
      const prefix = isCredit ? 'CN' : 'DN';
      let noteNumber = dto.customNoteNumber?.trim();
      if (noteNumber) {
        const [dup] = await qr.query(`SELECT 1 FROM invoices WHERE company_id = $1 AND invoice_number = $2`, [companyId, noteNumber]);
        if (dup) throw new ConflictException(`Number '${noteNumber}' is already used in this company.`);
      } else {
        await qr.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`invoice_num:${companyId}:${docType}`]);
        const [row] = await qr.query(
          `SELECT COALESCE(MAX(CAST(substring(invoice_number from '^' || $2 || '-([0-9]+)$') AS INTEGER)), 0) AS max_seq
             FROM invoices WHERE company_id = $1 AND document_type = $3 AND invoice_number ~ ('^' || $2 || '-[0-9]+$')`,
          [companyId, prefix, docType],
        );
        noteNumber = `${prefix}-${String(Number(row?.max_seq ?? 0) + 1).padStart(5, '0')}`;
        if (this.numberingService) {
          const series = await this.numberingService.getActiveSeriesForDocType(companyId, docType, src.branchId).catch(() => null);
          if (series) {
            const [branch] = await qr.query(`SELECT state_code AS "stateCode" FROM branches WHERE id = $1`, [src.branchId]);
            const alloc = await this.numberingService.allocateNextNumber(
              series.id,
              noteId,
              userId,
              { date: dto.noteDate, branchCode: branch?.stateCode },
              qr.manager,
            );
            noteNumber = alloc.allocatedNumber;
          }
        }
      }

      // ---- Save the note
      const regType =
        (party.registrationType as PartyRegistrationType) ||
        (party.gstin ? PartyRegistrationType.REGULAR : PartyRegistrationType.UNREGISTERED);
      const unregistered = regType === PartyRegistrationType.UNREGISTERED || regType === PartyRegistrationType.OVERSEAS;
      const [branch] = await qr.query(`SELECT state_code AS "stateCode" FROM branches WHERE id = $1`, [src.branchId]);
      const pos = src.invoice?.placeOfSupplyStateCode || party.billingStateCode || branch?.stateCode || '27';
      const supplyType = src.supplyType === 'INTER_STATE' ? SupplyType.INTER_STATE : SupplyType.INTRA_STATE;

      const note = qr.manager.create(InvoiceOrmEntity, {
        id: noteId,
        tenantId,
        companyId,
        branchId: src.branchId,
        financialYearId: fy.id,
        partyId: party.id,
        partyNameSnapshot: party.name,
        partyTradeNameSnapshot: party.tradeName || null,
        partyRegistrationTypeSnapshot: regType,
        partyGstinSnapshot: unregistered ? undefined : party.gstin || undefined,
        partyPanSnapshot: party.pan || null,
        billingAddressSnapshot: {
          addressLine1: party.billingAddressLine1 || '',
          addressLine2: party.billingAddressLine2 || '',
          city: party.billingCity || '',
          state: party.billingState || '',
          stateCode: party.billingStateCode || pos,
          pincode: party.billingPincode || '',
        },
        taxRuleVersionSnapshot: 'GST-2024.11-IN',
        invoiceNumber: noteNumber,
        invoiceDate: dto.noteDate,
        dueDate: dto.noteDate,
        status: InvoiceStatus.ISSUED,
        documentType: docType,
        isRcm: false,
        taxClassification: TaxClassification.TAXABLE,
        supplyType,
        placeOfSupplyStateCode: pos,
        subtotalAmount: taxable,
        cgstAmount: tax.CGST,
        sgstAmount: tax.SGST,
        igstAmount: tax.IGST,
        cessAmount: new Decimal(0),
        roundOffAmount: new Decimal(0),
        totalAmount: total,
        notes: dto.notes,
        idempotencyKey: dto.idempotencyKey,
        approvalStatus: ApprovalStatus.APPROVED,
        originalVoucherId: src.voucherId,
        originalInvoiceId: src.invoice?.id ?? null,
        originalDocumentNumber: this.docNumber(src),
        originalDocumentDate: src.invoice?.invoiceDate || src.voucherDate,
        noteReason: dto.reason,
        items: lines,
      } as any);
      await qr.manager.save(note);

      // ---- Post the reversing voucher (same transaction)
      const entries: { ledgerId: string; entryType: EntryType; amount: string; narration?: string }[] = [];
      const goodsSide = isCredit ? EntryType.DEBIT : EntryType.CREDIT;
      const partySide = isCredit ? EntryType.CREDIT : EntryType.DEBIT;
      entries.push({ ledgerId: src.goodsLedgerId, entryType: goodsSide, amount: taxable.toFixed(4), narration: dto.reason });
      for (const h of TAX_HEADS) {
        if (tax[h].isZero()) continue;
        const ledgerId = src.taxLedger[h] || ctx.bySystemKey.get(`LED_${h}_${isCredit ? 'OUTPUT' : 'INPUT'}`);
        if (!ledgerId) throw new BadRequestException(`No ${isCredit ? 'Output' : 'Input'} ${h} ledger is set up for this company.`);
        entries.push({ ledgerId, entryType: goodsSide, amount: tax[h].toFixed(4), narration: `${isCredit ? 'Output' : 'Input'} ${h} reversal` });
      }
      entries.push({ ledgerId: src.partyLedgerId, entryType: partySide, amount: total.toFixed(4), narration: party.name });

      const voucher = await this.voucherService.postVoucherWithin(
        qr,
        tenantId,
        companyId,
        userId,
        {
          branchId: src.branchId,
          financialYearId: fy.id,
          voucherType: isCredit ? VoucherType.CREDIT_NOTE : VoucherType.DEBIT_NOTE,
          voucherDate: dto.noteDate,
          narration: `${label} ${noteNumber} against ${this.docNumber(src)} (${dto.reason}) - ${party.name}`.slice(0, 500),
          entries,
        } as any,
        `note-voucher-${noteId}`,
      );
      await qr.query(`UPDATE invoices SET voucher_id = $1 WHERE id = $2 AND tenant_id = $3`, [voucher.id, noteId, tenantId]);
      return noteId;
    });
  }

  // ---------------------------------------------------------------------------
  // Cancel (called from InvoiceService.cancelInvoice inside its transaction)
  // ---------------------------------------------------------------------------

  async cancelNoteWithin(qr: QueryRunner, tenantId: string, companyId: string, userId: string, note: InvoiceOrmEntity, reason: string) {
    if (note.voucherId) {
      const [v] = await qr.query(`SELECT status FROM vouchers WHERE id = $1 AND tenant_id = $2`, [note.voucherId, tenantId]);
      if (v?.status === 'POSTED') {
        await this.voucherService.reverseVoucherWithin(qr, tenantId, companyId, userId, note.voucherId, { asOwningDocument: true });
      }
    }
    note.status = InvoiceStatus.CANCELLED;
    await qr.manager.save(note);
    if (this.numberingService) {
      await this.numberingService.cancelNumber(note.id, reason, userId, qr.manager).catch(() => undefined);
    }
  }

  // ---------------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------------

  private sourceVoucherType(noteType: string): 'SALES' | 'PURCHASE' {
    if (noteType === 'CREDIT_NOTE') return 'SALES';
    if (noteType === 'DEBIT_NOTE') return 'PURCHASE';
    throw new BadRequestException("noteType must be 'CREDIT_NOTE' or 'DEBIT_NOTE'.");
  }

  private docNumber(a: SourceAnalysis) {
    return a.invoice?.invoiceNumber || a.imported?.documentNumber || a.voucherNumber;
  }

  private async loadLedgerContext(qr: QueryRunner, tenantId: string, companyId: string): Promise<LedgerContext> {
    const groups = await loadGroupIndex(qr, tenantId, companyId);
    const ledgers = await loadLedgers(qr, tenantId, companyId);
    const keys: { id: string; systemKey: string | null }[] = await qr.query(
      `SELECT id, system_key AS "systemKey" FROM ledgers WHERE tenant_id = $1 AND company_id = $2`,
      [tenantId, companyId],
    );
    const systemKeyOf = new Map(keys.map((k) => [k.id, k.systemKey || '']));
    const ctx: LedgerContext = { taxHead: new Map(), isRoundOff: new Set(), names: new Map(), bySystemKey: new Map() };
    for (const k of keys) if (k.systemKey) ctx.bySystemKey.set(k.systemKey, k.id);
    for (const l of ledgers) {
      ctx.names.set(l.id, l.name);
      const sk = systemKeyOf.get(l.id) || '';
      if (sk === 'LED_ROUND_OFF' || /round[\s-]*off|rounding/i.test(l.name)) {
        ctx.isRoundOff.add(l.id);
        continue;
      }
      const kind = classifyLedger(l, groups);
      const typed = String(l.gstTaxType || '').toUpperCase();
      let head: TaxHead | null = null;
      if ((TAX_HEADS as string[]).includes(typed)) head = typed as TaxHead;
      else if (kind.isTax || /^LED_(CGST|SGST|IGST|CESS)_/.test(sk)) {
        head = (TAX_HEADS.find((h) => new RegExp(`\\b${h}\\b`, 'i').test(l.name) || sk.includes(`_${h}_`)) as TaxHead) || null;
      }
      ctx.taxHead.set(l.id, head);
    }
    return ctx;
  }

  private async analyse(
    qr: QueryRunner,
    tenantId: string,
    companyId: string,
    voucherId: string,
    expectedType: 'SALES' | 'PURCHASE',
    ctx: LedgerContext,
  ): Promise<SourceAnalysis> {
    const [v] = await qr.query(
      `SELECT id, voucher_type AS "voucherType", voucher_number AS "voucherNumber",
              to_char(voucher_date, 'YYYY-MM-DD') AS "voucherDate", status, branch_id AS "branchId",
              reversal_of_id AS "reversalOfId"
         FROM vouchers WHERE id = $1 AND tenant_id = $2 AND company_id = $3`,
      [voucherId, tenantId, companyId],
    );
    if (!v) throw new NotFoundException('The original document was not found.');
    if (v.voucherType !== expectedType) {
      throw new BadRequestException(
        expectedType === 'SALES' ? 'A credit note must adjust a sales invoice.' : 'A debit note must adjust a purchase bill.',
      );
    }
    if (v.status !== 'POSTED' || v.reversalOfId) {
      throw new BadRequestException(`${v.voucherNumber} is not a posted document (it may have been reversed or amended).`);
    }

    const entries: { ledgerId: string; entryType: string; amount: string }[] = await qr.query(
      `SELECT ledger_id AS "ledgerId", entry_type AS "entryType", amount FROM journal_entries WHERE voucher_id = $1 ORDER BY line_index`,
      [voucherId],
    );
    const partySide = expectedType === 'SALES' ? 'DEBIT' : 'CREDIT';
    const notRound = entries.filter((e) => !ctx.isRoundOff.has(e.ledgerId));
    const partyLeg = notRound
      .filter((e) => e.entryType === partySide)
      .sort((a, b) => Number(b.amount) - Number(a.amount))[0];
    if (!partyLeg) throw new BadRequestException(`${v.voucherNumber} has no party line.`);

    const otherSide = notRound.filter((e) => e.entryType !== partySide);
    const tax: Record<TaxHead, Decimal> = { CGST: new Decimal(0), SGST: new Decimal(0), IGST: new Decimal(0), CESS: new Decimal(0) };
    const taxLedger: Partial<Record<TaxHead, string>> = {};
    let taxable = new Decimal(0);
    let goodsLedgerId = '';
    let goodsMax = new Decimal(-1);
    for (const e of otherSide) {
      const head = ctx.taxHead.get(e.ledgerId);
      const amt = new Decimal(e.amount);
      if (head) {
        tax[head] = tax[head].plus(amt);
        taxLedger[head] = taxLedger[head] || e.ledgerId;
      } else {
        taxable = taxable.plus(amt);
        if (amt.greaterThan(goodsMax)) {
          goodsMax = amt;
          goodsLedgerId = e.ledgerId;
        }
      }
    }
    if (!goodsLedgerId) throw new BadRequestException(`${v.voucherNumber} has no ${expectedType === 'SALES' ? 'sales' : 'purchase'} line.`);
    // The party line carries any round-off; when the original was rounded down a
    // full return (taxable + tax) would exceed it, so cap on whichever is larger.
    const total = Decimal.max(new Decimal(partyLeg.amount), TAX_HEADS.reduce((s, h) => s.plus(tax[h]), taxable));
    const supplyType = tax.IGST.greaterThan(0) ? 'INTER_STATE' : tax.CGST.plus(tax.SGST).greaterThan(0) ? 'INTRA_STATE' : 'NO_TAX';

    const [inv] = await qr.query(
      `SELECT i.id, i.invoice_number AS "invoiceNumber", to_char(i.invoice_date, 'YYYY-MM-DD') AS "invoiceDate",
              i.party_id AS "partyId", i.place_of_supply_state_code AS "pos", i.party_name_snapshot AS "partyName",
              i.party_gstin_snapshot AS "partyGstin",
              (SELECT it.hsn_sac_code FROM invoice_items it WHERE it.invoice_id = i.id ORDER BY it.taxable_amount DESC LIMIT 1) AS "hsn"
         FROM invoices i
        WHERE i.voucher_id = $1 AND i.tenant_id = $2 AND COALESCE(i.document_type, 'TAX_INVOICE') IN ('TAX_INVOICE', 'PURCHASE_INVOICE')
        LIMIT 1`,
      [voucherId, tenantId],
    );
    const [imp] = inv
      ? []
      : await qr.query(
          `SELECT parsed_data->>'voucherNumber' AS "documentNumber", parsed_data->>'hsnCode' AS "hsnCode",
                  parsed_data->>'partyName' AS "partyName", parsed_data->>'partyGstin' AS "partyGstin"
             FROM import_rows WHERE generated_voucher_id = $1 AND tenant_id = $2 LIMIT 1`,
          [voucherId, tenantId],
        );

    let partyId: string | undefined = inv?.partyId;
    let partyName: string = inv?.partyName || imp?.partyName || ctx.names.get(partyLeg.ledgerId) || 'Party';
    let partyGstin: string | undefined = inv?.partyGstin || imp?.partyGstin || undefined;
    if (!partyId) {
      const parties: { id: string; name: string; gstin: string | null }[] = await qr.query(
        `SELECT id, name, gstin FROM parties WHERE tenant_id = $1 AND company_id = $2 AND ledger_id = $3 ORDER BY created_at LIMIT 2`,
        [tenantId, companyId, partyLeg.ledgerId],
      );
      if (parties.length === 1) {
        partyId = parties[0].id;
        partyName = imp?.partyName || parties[0].name;
        partyGstin = partyGstin || parties[0].gstin || undefined;
      }
    }

    const [used] = await qr.query(
      `SELECT COALESCE(SUM(subtotal_amount), 0) AS taxable, COALESCE(SUM(cgst_amount), 0) AS cgst,
              COALESCE(SUM(sgst_amount), 0) AS sgst, COALESCE(SUM(igst_amount), 0) AS igst,
              COALESCE(SUM(cess_amount), 0) AS cess, COALESCE(SUM(total_amount), 0) AS total
         FROM invoices WHERE tenant_id = $1 AND original_voucher_id = $2 AND status <> 'CANCELLED'`,
      [tenantId, voucherId],
    );

    return {
      voucherId,
      voucherType: expectedType,
      voucherNumber: v.voucherNumber,
      voucherDate: v.voucherDate,
      branchId: v.branchId,
      partyLedgerId: partyLeg.ledgerId,
      goodsLedgerId,
      taxLedger,
      taxable,
      tax,
      total,
      supplyType,
      invoice: inv
        ? {
            id: inv.id,
            invoiceNumber: inv.invoiceNumber,
            invoiceDate: toIsoDate(inv.invoiceDate),
            partyId: inv.partyId,
            placeOfSupplyStateCode: inv.pos,
            hsnSacCode: inv.hsn || undefined,
          }
        : undefined,
      imported: imp
        ? { documentNumber: imp.documentNumber || undefined, hsnCode: imp.hsnCode || undefined, partyName: imp.partyName, partyGstin: imp.partyGstin }
        : undefined,
      partyId,
      partyName,
      partyGstin,
      used: {
        taxable: new Decimal(used.taxable),
        tax: { CGST: new Decimal(used.cgst), SGST: new Decimal(used.sgst), IGST: new Decimal(used.igst), CESS: new Decimal(used.cess) },
        total: new Decimal(used.total),
      },
    };
  }

  private toSourceDto(a: SourceAnalysis, items?: NoteSourceDto['items']): NoteSourceDto {
    const taxAmount = TAX_HEADS.reduce((s, h) => s.plus(a.tax[h]), new Decimal(0));
    let rate: number | undefined;
    if (a.taxable.greaterThan(0)) {
      const eff = taxAmount.minus(a.tax.CESS).dividedBy(a.taxable).times(100).toNumber();
      rate = GST_RATES.find((r) => Math.abs(r - eff) < 0.05);
    }
    return {
      voucherId: a.voucherId,
      voucherType: a.voucherType,
      invoiceId: a.invoice?.id,
      documentNumber: this.docNumber(a),
      documentDate: a.invoice?.invoiceDate || a.voucherDate,
      partyId: a.partyId,
      partyName: a.partyName,
      partyGstin: a.partyGstin,
      supplyType: a.supplyType,
      taxableAmount: a.taxable.toDecimalPlaces(2).toNumber(),
      taxAmount: taxAmount.toDecimalPlaces(2).toNumber(),
      totalAmount: a.total.toDecimalPlaces(2).toNumber(),
      remainingTaxable: Decimal.max(0, a.taxable.minus(a.used.taxable)).toDecimalPlaces(2).toNumber(),
      remainingTotal: Decimal.max(0, a.total.minus(a.used.total)).toDecimalPlaces(2).toNumber(),
      gstRatePercent: a.supplyType === 'NO_TAX' ? 0 : rate,
      hsnSacCode: a.invoice?.hsnSacCode || a.imported?.hsnCode,
      source: a.invoice ? 'INVOICE' : a.imported ? 'IMPORT' : 'OTHER',
      items,
    };
  }
}
