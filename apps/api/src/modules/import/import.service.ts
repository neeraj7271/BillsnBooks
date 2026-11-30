import { Injectable, NotFoundException, ConflictException, BadRequestException } from '@nestjs/common';
import { QueryRunner, In } from 'typeorm';
import { Decimal } from 'decimal.js';
import { UnitOfWorkService } from '../../infrastructure/persistence/unit-of-work/unit-of-work.service';
import { FileParserService } from './file-parser.service';
import {
  ImportValidationService,
  PartyLedgerLookup,
  ValidationExtras,
  LEDGER_OVERRIDE_KEY,
  parseStateCode,
  normalizePartyName,
} from './import-validation.service';
import { ensurePartyLedgers } from '../party/party-ledger.helper';
import { ImportMastersService, BulkResolveMastersDto, MissingMastersScanResult } from './import-masters.service';
import { VoucherService } from '../voucher/voucher.service';
import { ImportBatchOrmEntity } from '../../infrastructure/persistence/entities/import-batch.orm-entity';
import { ImportRowOrmEntity } from '../../infrastructure/persistence/entities/import-row.orm-entity';
import { classifyLedger, loadGroupIndex, loadLedgers, LedgerKind, LedgerLite } from '../reports/report-helpers';
import {
  ImportBatchStatus,
  ImportType,
  RiskApprovalState,
  ColumnMappingConfig,
  BulkFixRowsRequest,
  VoucherType,
  EntryType,
  CANONICAL_IMPORT_FIELDS,
} from '@platform/shared-types';

/** Mapping keys that are settings rather than column mappings. */
const MAPPING_SETTING_KEYS = new Set(['bankLedgerId']);
const SUPPORTED_TYPES = new Set<string>([ImportType.SALES_REGISTER, ImportType.PURCHASE_REGISTER, ImportType.BANK_STATEMENT]);
const EDITABLE_STATUSES = new Set<string>([
  ImportBatchStatus.UPLOADED,
  ImportBatchStatus.MAPPING,
  ImportBatchStatus.READY_FOR_APPROVAL,
  ImportBatchStatus.APPROVED, // editing an approved batch sends it back for re-approval
  ImportBatchStatus.FAILED,
]);
const PENDING_MAPPING_REASON = 'Columns not mapped yet — confirm the column mapping.';

interface ValidationContext {
  posting: any;
  companyState: string | null;
  knownLedgers: PartyLedgerLookup[];
  extras: ValidationExtras;
  existingKeys: Map<string, string>; // dedupeKey -> where it was imported/posted before
}

@Injectable()
export class ImportService {
  constructor(
    private readonly uow: UnitOfWorkService,
    private readonly fileParser: FileParserService,
    private readonly validator: ImportValidationService,
    private readonly voucherService: VoucherService,
    private readonly mastersService: ImportMastersService,
  ) {}

  // ---------------------------------------------------------------------------
  // Upload
  // ---------------------------------------------------------------------------

  /**
   * Parse the whole file and stage every row immediately, so later steps never
   * depend on the uploaded file (no in-memory buffers that vanish on restart).
   */
  async uploadFile(
    tenantId: string,
    companyId: string,
    userId: string,
    fileBuffer: Buffer,
    fileName: string,
    branchId?: string,
    importType: ImportType = ImportType.SALES_REGISTER,
    bankLedgerId?: string,
  ): Promise<{
    batch: ImportBatchOrmEntity;
    detectedHeaders: string[];
    sampleRows: Record<string, any>[];
    recommendedMapping: ColumnMappingConfig;
  }> {
    if (!SUPPORTED_TYPES.has(importType)) {
      throw new BadRequestException(`Import type '${importType}' is not supported. Use SALES_REGISTER, PURCHASE_REGISTER or BANK_STATEMENT.`);
    }
    const fileHash = this.fileParser.computeHash(fileBuffer);
    const parsed = await this.fileParser.parseBuffer(fileBuffer, fileName);

    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const existing = await qr.manager.findOne(ImportBatchOrmEntity, { where: { tenantId, companyId, fileHashSha256: fileHash } });
      if (existing) {
        const [{ posted }] = await qr.query(`SELECT count(*)::int AS posted FROM import_rows WHERE batch_id = $1 AND generated_voucher_id IS NOT NULL`, [existing.id]);
        if (posted > 0) {
          throw new ConflictException(
            `This exact file was already imported (batch ${existing.id.slice(0, 8)}, ${posted} voucher(s) posted, status ${existing.status}). Open that batch instead.`,
          );
        }
        // Nothing from the earlier attempt reached the books: replace it.
        await qr.manager.delete(ImportRowOrmEntity, { batchId: existing.id });
        await qr.manager.delete(ImportBatchOrmEntity, { id: existing.id });
      }

      let finalBranchId = branchId;
      if (finalBranchId) {
        const [b] = await qr.query(`SELECT id FROM branches WHERE id = $1 AND tenant_id = $2 AND company_id = $3`, [finalBranchId, tenantId, companyId]);
        if (!b) throw new BadRequestException('Branch not found for this company.');
      } else {
        const [b] = await qr.query(`SELECT id FROM branches WHERE tenant_id = $1 AND company_id = $2 ORDER BY created_at ASC LIMIT 1`, [tenantId, companyId]);
        if (!b) throw new BadRequestException('The company has no branch set up. Create a branch before importing.');
        finalBranchId = b.id;
      }

      const recommendedMapping = this.fileParser.autoDetectMapping(parsed.headers);
      if (bankLedgerId) recommendedMapping.bankLedgerId = bankLedgerId;

      const batch = new ImportBatchOrmEntity();
      batch.tenantId = tenantId;
      batch.companyId = companyId;
      batch.branchId = finalBranchId || null;
      batch.fileName = fileName.slice(0, 255);
      batch.fileHashSha256 = fileHash;
      batch.fileSizeBytes = parsed.fileSizeBytes.toString();
      batch.importType = importType;
      batch.columnMapping = recommendedMapping;
      batch.status = ImportBatchStatus.UPLOADED;
      batch.totalRows = parsed.allRows.length;
      batch.validRows = 0;
      batch.blockedRows = parsed.allRows.length;
      batch.clarificationRows = 0;
      batch.detectedHeaders = parsed.headers;
      batch.sampleRows = parsed.sampleRows;
      batch.createdBy = userId;
      const savedBatch = await qr.manager.save(ImportBatchOrmEntity, batch);

      const rows = parsed.allRows.map((raw, i) => {
        const r = new ImportRowOrmEntity();
        r.tenantId = tenantId;
        r.batchId = savedBatch.id;
        r.rowIndex = i + 1;
        r.rawData = raw;
        r.parsedData = {};
        r.validationState = RiskApprovalState.RED;
        r.errorReasons = [PENDING_MAPPING_REASON];
        r.matchedLedgerId = null;
        return r;
      });
      for (let c = 0; c < rows.length; c += 500) await qr.manager.save(ImportRowOrmEntity, rows.slice(c, c + 500));

      return { batch: savedBatch, detectedHeaders: parsed.headers, sampleRows: parsed.sampleRows, recommendedMapping };
    });
  }

  // ---------------------------------------------------------------------------
  // Validation
  // ---------------------------------------------------------------------------

  private async loadBatch(qr: QueryRunner, tenantId: string, companyId: string, batchId: string): Promise<ImportBatchOrmEntity> {
    const batch = await qr.manager.findOne(ImportBatchOrmEntity, { where: { id: batchId, tenantId, companyId } });
    if (!batch) throw new NotFoundException(`Import batch ${batchId} not found`);
    return batch;
  }

  private assertEditable(batch: ImportBatchOrmEntity) {
    if (!EDITABLE_STATUSES.has(batch.status)) {
      throw new ConflictException(`Batch is ${batch.status}; it can no longer be changed.`);
    }
  }

  private async buildContext(qr: QueryRunner, tenantId: string, companyId: string, batch: ImportBatchOrmEntity): Promise<ValidationContext> {
    const groups = await loadGroupIndex(qr, tenantId, companyId);
    const ledgers = await loadLedgers(qr, tenantId, companyId);
    const kinds = new Map<string, LedgerKind>(ledgers.map((l) => [l.id, classifyLedger(l, groups)]));

    // Company state = the batch branch's state (supplier state for GST).
    const [branch] = await qr.query(
      `SELECT state_code AS "stateCode", gstin FROM branches WHERE tenant_id = $1 AND company_id = $2 ORDER BY (id = $3) DESC, created_at ASC LIMIT 1`,
      [tenantId, companyId, batch.branchId],
    );
    const companyState = parseStateCode(branch?.stateCode || '') || (branch?.gstin ? parseStateCode(String(branch.gstin).slice(0, 2)) : null);

    // Parties referenced by this file that have no ledger yet (created before
    // ledgers were per-party) get one now, so they can be matched and posted.
    if (batch.importType !== ImportType.BANK_STATEMENT) {
      const hName = batch.columnMapping?.partyName;
      const hGstin = batch.columnMapping?.partyGstin;
      if (hName || hGstin) {
        const refs: any[] = await qr.query(
          `SELECT DISTINCT raw_data->>$2 AS name, upper(raw_data->>$3) AS gstin FROM import_rows WHERE batch_id = $1 AND generated_voucher_id IS NULL`,
          [batch.id, hName || '', hGstin || ''],
        );
        const names = new Set(refs.map((r) => normalizePartyName(r.name || '')).filter(Boolean));
        const gstins = new Set(refs.map((r) => String(r.gstin || '').replace(/\s/g, '')).filter(Boolean));
        const ledgerless: any[] = await qr.query(
          `SELECT p.id, p.name, p.gstin FROM parties p
            WHERE p.tenant_id = $1 AND p.company_id = $2 AND p.is_active = true AND p.ledger_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM party_ledger_links pl WHERE pl.party_id = p.id)`,
          [tenantId, companyId],
        );
        const ids = ledgerless
          .filter((p) => names.has(normalizePartyName(p.name)) || (p.gstin && gstins.has(String(p.gstin).toUpperCase())))
          .map((p) => p.id);
        if (ids.length) {
          await ensurePartyLedgers(qr, tenantId, companyId, ids);
          ledgers.push(...(await loadLedgers(qr, tenantId, companyId)).filter((l) => !kinds.has(l.id)));
          for (const l of ledgers) if (!kinds.has(l.id)) kinds.set(l.id, classifyLedger(l, groups));
        }
      }
    }

    const parties: any[] = await qr.query(
      `SELECT p.name, p.gstin, p.party_type AS "partyType", COALESCE(pl.ledger_id, p.ledger_id) AS "ledgerId"
         FROM parties p LEFT JOIN party_ledger_links pl ON pl.party_id = p.id
        WHERE p.tenant_id = $1 AND p.company_id = $2 AND p.is_active = true`,
      [tenantId, companyId],
    );
    const isSales = batch.importType === ImportType.SALES_REGISTER;
    const isPurchase = batch.importType === ImportType.PURCHASE_REGISTER;
    const isBank = batch.importType === ImportType.BANK_STATEMENT;

    const knownLedgers: PartyLedgerLookup[] = [];
    for (const p of parties) {
      // Any party can be matched (a customer may also sell to us); the scan uses the same rule.
      if (!p.ledgerId || !kinds.has(p.ledgerId)) continue;
      knownLedgers.push({ id: p.ledgerId, name: p.name, gstin: p.gstin });
    }
    // Party control ledgers (debtors / creditors) can also be matched by their own name.
    for (const l of ledgers) {
      const k = kinds.get(l.id)!;
      if ((isSales && k.isDebtor) || (isPurchase && k.isCreditor) || (isBank && (k.isDebtor || k.isCreditor))) {
        knownLedgers.push({ id: l.id, name: l.name });
      }
    }

    let bankLedgerId: string | null = null;
    const allowed = new Set<string>();
    if (isBank) {
      const banks = ledgers.filter((l) => kinds.get(l.id)!.isBank || kinds.get(l.id)!.isCash);
      const chosen = batch.columnMapping?.bankLedgerId;
      if (chosen && banks.some((b) => b.id === chosen)) bankLedgerId = chosen;
      else if (!chosen) {
        const onlyBanks = banks.filter((b) => kinds.get(b.id)!.isBank);
        if (onlyBanks.length === 1) bankLedgerId = onlyBanks[0].id;
      }
      for (const l of ledgers) if (l.id !== bankLedgerId && l.isActive) allowed.add(l.id);
      // Any ledger can be picked as a bank counter-entry; offer names for display.
      for (const l of ledgers) if (!knownLedgers.some((k) => k.id === l.id)) knownLedgers.push({ id: l.id, name: l.name });
    } else {
      for (const l of ledgers) {
        const k = kinds.get(l.id)!;
        if (l.isActive && (k.isDebtor || k.isCreditor || k.isCash || k.isBank)) allowed.add(l.id);
      }
    }

    const fys: any[] = await qr.query(
      `SELECT to_char(start_date,'YYYY-MM-DD') AS start, to_char(end_date,'YYYY-MM-DD') AS "end" FROM financial_years WHERE tenant_id = $1 AND company_id = $2`,
      [tenantId, companyId],
    );
    const locked: any[] = await qr.query(
      `SELECT to_char(start_date,'YYYY-MM-DD') AS start, to_char(end_date,'YYYY-MM-DD') AS "end", period_name AS name
         FROM accounting_periods WHERE tenant_id = $1 AND company_id = $2 AND is_locked = true`,
      [tenantId, companyId],
    );

    // Documents already in the books: posted rows of other batches, and (for sales) invoices.
    const existingKeys = new Map<string, string>();
    const prior: any[] = await qr.query(
      `SELECT r.parsed_data->>'dedupeKey' AS key, b.id AS "batchId", r.row_index AS "rowIndex"
         FROM import_rows r JOIN import_batches b ON b.id = r.batch_id
        WHERE b.tenant_id = $1 AND b.company_id = $2 AND b.id <> $3 AND r.generated_voucher_id IS NOT NULL
          AND r.parsed_data->>'dedupeKey' IS NOT NULL`,
      [tenantId, companyId, batch.id],
    );
    for (const p of prior) existingKeys.set(p.key, `already imported in batch ${String(p.batchId).slice(0, 8)} (row ${p.rowIndex})`);
    if (isSales) {
      const invs: any[] = await qr.query(
        `SELECT invoice_number FROM invoices WHERE tenant_id = $1 AND company_id = $2 AND status <> 'CANCELLED'`,
        [tenantId, companyId],
      );
      for (const i of invs) {
        const key = [ImportType.SALES_REGISTER, String(i.invoice_number).toUpperCase().replace(/\s+/g, ''), ''].join('|');
        if (!existingKeys.has(key)) existingKeys.set(key, 'already exists as an invoice in Billing');
      }
    }

    return {
      posting: await this.postingLedgers(qr, tenantId, companyId),
      companyState,
      knownLedgers,
      existingKeys,
      extras: { allowedLedgerIds: allowed, financialYears: fys, lockedPeriods: locked, bankLedgerId },
    };
  }

  /**
   * The single validation path: every change (mapping, edit, bulk fix, GST
   * fix, master creation, exclusion) ends here. Posted rows are never touched.
   */
  private async revalidateBatch(qr: QueryRunner, tenantId: string, companyId: string, batch: ImportBatchOrmEntity): Promise<ImportBatchOrmEntity> {
    const ctx = await this.buildContext(qr, tenantId, companyId, batch);
    // Remember the bank account the statement was validated against, so posting uses the same one.
    if (batch.importType === ImportType.BANK_STATEMENT && (batch.columnMapping?.bankLedgerId || null) !== (ctx.extras.bankLedgerId || null)) {
      const m = { ...(batch.columnMapping || {}) };
      if (ctx.extras.bankLedgerId) m.bankLedgerId = ctx.extras.bankLedgerId;
      else delete m.bankLedgerId;
      batch.columnMapping = m;
    }
    const rows = await qr.manager.find(ImportRowOrmEntity, { where: { batchId: batch.id, tenantId }, order: { rowIndex: 'ASC' } });
    const mapping = batch.columnMapping || {};
    const mappingApplied = batch.status !== ImportBatchStatus.UPLOADED;
    const firstSeen = new Map<string, number>();

    for (const row of rows) {
      if (row.generatedVoucherId) {
        if (row.parsedData?.dedupeKey) firstSeen.set(row.parsedData.dedupeKey, row.rowIndex);
        continue;
      }
      if (!mappingApplied) continue;
      const v = this.validator.validateRow(row.rowIndex, row.rawData, mapping, ctx.companyState, ctx.knownLedgers, batch.importType, ctx.extras);
      const reasons = [...v.errorReasons];
      let state = v.validationState;
      const missing = this.missingPostingLedgers(batch.importType, v.parsedData, ctx.posting);
      if (missing.length) {
        if (state !== RiskApprovalState.RED) reasons.length = 0;
        reasons.push(`No ${missing.join(', ')} ledger is set up in the chart of accounts.`);
        state = RiskApprovalState.RED;
      }
      const key = v.parsedData.dedupeKey;
      if (key) {
        const before = ctx.existingKeys.get(key);
        const dupRow = firstSeen.get(key);
        const dupMsg = before
          ? `Duplicate: this document is ${before}.`
          : dupRow !== undefined
            ? `Duplicate of row ${dupRow} in this file.`
            : null;
        if (dupMsg) {
          if (state !== RiskApprovalState.RED) reasons.length = 0;
          reasons.unshift(dupMsg);
          state = RiskApprovalState.RED;
        } else {
          firstSeen.set(key, row.rowIndex);
        }
      }
      row.parsedData = v.parsedData;
      row.validationState = state;
      row.errorReasons = reasons;
      row.matchedLedgerId = v.matchedLedgerId || null;
    }
    for (let c = 0; c < rows.length; c += 500) await qr.manager.save(ImportRowOrmEntity, rows.slice(c, c + 500));
    return this.refreshCounters(qr, batch, rows);
  }

  private async refreshCounters(qr: QueryRunner, batch: ImportBatchOrmEntity, rows: ImportRowOrmEntity[]): Promise<ImportBatchOrmEntity> {
    const open = rows.filter((r) => !r.generatedVoucherId);
    batch.totalRows = rows.length;
    batch.validRows = rows.filter((r) => r.validationState === RiskApprovalState.GREEN || r.generatedVoucherId).length;
    batch.blockedRows = open.filter((r) => r.validationState === RiskApprovalState.RED).length;
    batch.clarificationRows = open.filter((r) => r.validationState === RiskApprovalState.YELLOW || r.validationState === RiskApprovalState.BLUE).length;
    const needsWork = open.some((r) => r.validationState === RiskApprovalState.RED || r.validationState === RiskApprovalState.YELLOW);
    if (batch.status !== ImportBatchStatus.UPLOADED) {
      if (open.length === 0 && rows.length > 0 && rows.some((r) => r.generatedVoucherId)) batch.status = ImportBatchStatus.COMPLETED;
      else batch.status = needsWork ? ImportBatchStatus.MAPPING : ImportBatchStatus.READY_FOR_APPROVAL;
      if (batch.status !== ImportBatchStatus.COMPLETED) {
        batch.approvedBy = null as any;
        batch.approvedAt = null as any;
      }
    }
    return qr.manager.save(ImportBatchOrmEntity, batch);
  }

  /**
   * Apply user-confirmed column mapping and validate every row.
   */
  async applyMappingAndValidate(tenantId: string, companyId: string, batchId: string, mapping: ColumnMappingConfig): Promise<ImportBatchOrmEntity> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const batch = await this.loadBatch(qr, tenantId, companyId, batchId);
      this.assertEditable(batch);
      const [{ posted }] = await qr.query(`SELECT count(*)::int AS posted FROM import_rows WHERE batch_id = $1 AND generated_voucher_id IS NOT NULL`, [batchId]);
      if (posted > 0) throw new ConflictException('Some rows of this batch are already posted; the column mapping can no longer change.');

      // Accept { canonical: header } (or the inverted { header: canonical }) and validate it.
      const canonicalKeys = new Set(CANONICAL_IMPORT_FIELDS.map((f) => f.key));
      const headers = new Set<string>(batch.detectedHeaders || []);
      const clean: ColumnMappingConfig = {};
      for (const [k, v] of Object.entries(mapping || {})) {
        if (!v) continue;
        if (MAPPING_SETTING_KEYS.has(k)) clean[k] = String(v);
        else if (canonicalKeys.has(k) && headers.has(String(v))) clean[k] = String(v);
        else if (canonicalKeys.has(String(v)) && headers.has(k)) clean[String(v)] = k;
        else throw new BadRequestException(`Invalid mapping '${k}' → '${v}': not a known field / column in this file.`);
      }
      if (!clean.bankLedgerId && batch.columnMapping?.bankLedgerId) clean.bankLedgerId = batch.columnMapping.bankLedgerId;
      batch.columnMapping = clean;
      batch.status = ImportBatchStatus.MAPPING;
      return this.revalidateBatch(qr, tenantId, companyId, batch);
    });
  }

  /** Re-checks every open row against the current masters, ledgers and books. */
  async revalidate(tenantId: string, companyId: string, batchId: string): Promise<ImportBatchOrmEntity> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const batch = await this.loadBatch(qr, tenantId, companyId, batchId);
      if (!EDITABLE_STATUSES.has(batch.status) || batch.status === ImportBatchStatus.UPLOADED) return batch;
      return this.revalidateBatch(qr, tenantId, companyId, batch);
    });
  }

  async getBatch(tenantId: string, companyId: string, batchId: string): Promise<ImportBatchOrmEntity> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => this.loadBatch(qr, tenantId, companyId, batchId));
  }

  async listBatches(tenantId: string, companyId: string): Promise<ImportBatchOrmEntity[]> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) =>
      qr.manager.find(ImportBatchOrmEntity, { where: { tenantId, companyId }, order: { createdAt: 'DESC' }, take: 50 }),
    );
  }

  async getBatchRows(
    tenantId: string,
    companyId: string,
    batchId: string,
    statusFilter?: RiskApprovalState,
    page: number = 1,
    limit: number = 50,
  ): Promise<{ rows: ImportRowOrmEntity[]; total: number; page: number; limit: number }> {
    const safePage = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
    const safeLimit = Number.isFinite(limit) && limit >= 1 ? Math.min(Math.floor(limit), 500) : 50;
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      await this.loadBatch(qr, tenantId, companyId, batchId);
      const where: any = { batchId, tenantId };
      if (statusFilter) where.validationState = statusFilter;
      const [rows, total] = await qr.manager.findAndCount(ImportRowOrmEntity, {
        where,
        relations: ['matchedLedger'],
        order: { rowIndex: 'ASC' },
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
      });
      return { rows, total, page: safePage, limit: safeLimit };
    });
  }

  // ---------------------------------------------------------------------------
  // Fixing rows
  // ---------------------------------------------------------------------------

  private async loadEditableRows(qr: QueryRunner, tenantId: string, batchId: string, rowIds?: string[]): Promise<ImportRowOrmEntity[]> {
    const where: any = { batchId, tenantId };
    if (rowIds && rowIds.length > 0) where.id = In(rowIds);
    const rows = await qr.manager.find(ImportRowOrmEntity, { where });
    if (rowIds && rowIds.length > 0 && rows.length !== new Set(rowIds).size) {
      throw new BadRequestException('Some rows do not belong to this batch.');
    }
    return rows.filter((r) => !r.generatedVoucherId);
  }

  /** Header to write a canonical field into; adds a synthetic column when the file had none. */
  private headerFor(batch: ImportBatchOrmEntity, key: string, fallback: string): string {
    const mapping = { ...(batch.columnMapping || {}) };
    if (!mapping[key]) {
      mapping[key] = fallback;
      batch.columnMapping = mapping;
      batch.detectedHeaders = [...new Set([...(batch.detectedHeaders || []), fallback])];
    }
    return mapping[key];
  }

  async bulkFixRows(tenantId: string, companyId: string, batchId: string, req: BulkFixRowsRequest): Promise<ImportBatchOrmEntity> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const batch = await this.loadBatch(qr, tenantId, companyId, batchId);
      this.assertEditable(batch);
      if (batch.status === ImportBatchStatus.UPLOADED) throw new BadRequestException('Confirm the column mapping first.');
      const rows = await this.loadEditableRows(qr, tenantId, batchId, req.rowIds);
      const value = req.fixValue === undefined || req.fixValue === null ? '' : String(req.fixValue).trim();

      switch (req.targetField) {
        case 'matchedLedgerId': {
          if (!value) throw new BadRequestException('Choose a ledger.');
          const ctx = await this.buildContext(qr, tenantId, companyId, batch);
          if (!ctx.extras.allowedLedgerIds?.has(value)) throw new BadRequestException('That ledger cannot be used for this import (not found in this company or wrong type).');
          for (const r of rows) r.rawData = { ...r.rawData, [LEDGER_OVERRIDE_KEY]: value };
          break;
        }
        case 'placeOfSupply': {
          const code = parseStateCode(value);
          if (!code) throw new BadRequestException(`'${value}' is not a valid state code or name.`);
          const h = this.headerFor(batch, 'placeOfSupply', 'Place of Supply');
          for (const r of rows) r.rawData = { ...r.rawData, [h]: code };
          break;
        }
        case 'partyName':
        case 'partyGstin':
        case 'hsnCode': {
          if (!value && req.targetField === 'partyName') throw new BadRequestException('Party name cannot be empty.');
          const labels: Record<string, string> = { partyName: 'Party Name', partyGstin: 'Party GSTIN', hsnCode: 'HSN / SAC' };
          const h = this.headerFor(batch, req.targetField, labels[req.targetField]);
          for (const r of rows) {
            r.rawData = { ...r.rawData, [h]: value };
            if (req.targetField === 'partyName') delete r.rawData[LEDGER_OVERRIDE_KEY];
          }
          break;
        }
        case 'recomputeTax': {
          // Total := taxable + taxes, explicitly written to the total column.
          const h = this.headerFor(batch, 'totalAmount', 'Invoice Total');
          for (const r of rows) {
            const p = r.parsedData || {};
            const sum = new Decimal(p.taxableAmount || 0).plus(p.cgstAmount || 0).plus(p.sgstAmount || 0).plus(p.igstAmount || 0);
            r.rawData = { ...r.rawData, [h]: sum.toFixed(2) };
          }
          break;
        }
        default:
          throw new BadRequestException(`Unknown fix '${(req as any).targetField}'.`);
      }
      await qr.manager.save(ImportRowOrmEntity, rows);
      await qr.manager.save(ImportBatchOrmEntity, batch);
      return this.revalidateBatch(qr, tenantId, companyId, batch);
    });
  }

  async updateRowAndRevalidate(
    tenantId: string,
    companyId: string,
    batchId: string,
    rowId: string,
    patch: Record<string, any>,
  ): Promise<ImportRowOrmEntity> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const batch = await this.loadBatch(qr, tenantId, companyId, batchId);
      this.assertEditable(batch);
      if (batch.status === ImportBatchStatus.UPLOADED) throw new BadRequestException('Confirm the column mapping first.');
      const row = await qr.manager.findOne(ImportRowOrmEntity, { where: { id: rowId, batchId, tenantId } });
      if (!row) throw new NotFoundException(`Import row ${rowId} not found`);
      if (row.generatedVoucherId) throw new ConflictException('This row is already posted to the ledger and cannot be edited.');

      const ctx = await this.buildContext(qr, tenantId, companyId, batch);
      const raw = this.applyPatch(batch, { ...(row.rawData || {}) }, patch || {}, ctx);
      row.rawData = raw;
      await qr.manager.save(ImportRowOrmEntity, row);
      await qr.manager.save(ImportBatchOrmEntity, batch);
      await this.revalidateBatch(qr, tenantId, companyId, batch);
      return (await qr.manager.findOne(ImportRowOrmEntity, { where: { id: rowId, tenantId } }))!;
    });
  }

  /** Writes an edit-form patch into a row's raw data (adding columns the file did not have). */
  private applyPatch(batch: ImportBatchOrmEntity, raw: Record<string, any>, patch: Record<string, any>, ctx: ValidationContext): Record<string, any> {
    const editable: Array<[string, string]> = [
      ['voucherNumber', 'Invoice No'],
      ['date', 'Invoice Date'],
      ['partyName', 'Party Name'],
      ['partyGstin', 'Party GSTIN'],
      ['placeOfSupply', 'Place of Supply'],
      ['hsnCode', 'HSN / SAC'],
      ['taxRate', 'GST Rate %'],
      ['taxableAmount', 'Taxable Value'],
      ['cgstAmount', 'CGST'],
      ['sgstAmount', 'SGST'],
      ['igstAmount', 'IGST'],
      ['totalAmount', 'Invoice Total'],
      ['narration', 'Narration'],
      ['debitAmount', 'Withdrawal (Debit)'],
      ['creditAmount', 'Deposit (Credit)'],
    ];
    for (const [key, label] of editable) {
      if (patch[key] === undefined) continue;
      const h = this.headerFor(batch, key, label);
      raw[h] = patch[key] === null ? '' : String(patch[key]).slice(0, 500);
      if (key === 'partyName' && patch.ledgerId === undefined) delete raw[LEDGER_OVERRIDE_KEY];
    }
    if (patch.ledgerId !== undefined) {
      const id = patch.ledgerId ? String(patch.ledgerId) : '';
      if (id && !ctx.extras.allowedLedgerIds?.has(id)) {
        throw new BadRequestException('That ledger cannot be used for this row (not found in this company or wrong type).');
      }
      if (id) raw[LEDGER_OVERRIDE_KEY] = id;
      else delete raw[LEDGER_OVERRIDE_KEY];
    }
    return raw;
  }

  /** Choices for the row edit form: ledgers a row may be booked to, known parties, company state. */
  async ledgerOptions(tenantId: string, companyId: string, batchId: string) {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const batch = await this.loadBatch(qr, tenantId, companyId, batchId);
      const ctx = await this.buildContext(qr, tenantId, companyId, batch);
      const ids = [...(ctx.extras.allowedLedgerIds || new Set<string>())];
      const ledgers: any[] = ids.length
        ? await qr.query(
            `SELECT l.id, l.name, g.name AS "groupName" FROM ledgers l JOIN ledger_groups g ON g.id = l.group_id
              WHERE l.tenant_id = $1 AND l.id = ANY($2::uuid[]) ORDER BY g.name, l.name`,
            [tenantId, ids],
          )
        : [];
      const seen = new Set<string>();
      const parties = ctx.knownLedgers
        .filter((k) => k.gstin !== undefined || !seen.has(k.name))
        .filter((k) => {
          const key = `${k.id}|${k.name}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .map((k) => ({ ledgerId: k.id, name: k.name, gstin: k.gstin || null }));
      return { companyState: ctx.companyState, bankLedgerId: ctx.extras.bankLedgerId || null, ledgers, parties };
    });
  }

  /** Removes staged rows the user does not want to import (never posted rows). */
  async excludeRows(tenantId: string, companyId: string, batchId: string, rowIds: string[]): Promise<ImportBatchOrmEntity> {
    if (!Array.isArray(rowIds) || rowIds.length === 0) throw new BadRequestException('Select the rows to exclude.');
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const batch = await this.loadBatch(qr, tenantId, companyId, batchId);
      this.assertEditable(batch);
      const rows = await this.loadEditableRows(qr, tenantId, batchId, rowIds);
      if (rows.length !== rowIds.length) throw new ConflictException('Posted rows cannot be excluded.');
      await qr.manager.delete(ImportRowOrmEntity, { id: In(rows.map((r) => r.id)), batchId, tenantId });
      return this.revalidateBatch(qr, tenantId, companyId, batch);
    });
  }

  /** Proposed GST split corrections for every open row, without changing anything. */
  private async planGstFix(qr: QueryRunner, tenantId: string, companyId: string, batch: ImportBatchOrmEntity) {
    if (batch.importType === ImportType.BANK_STATEMENT) throw new BadRequestException('GST fix does not apply to bank statements.');
    const ctx = await this.buildContext(qr, tenantId, companyId, batch);
    if (!ctx.companyState) throw new BadRequestException('Set the state / GSTIN on the company branch first.');
    const rows = await this.loadEditableRows(qr, tenantId, batch.id);
    const changes: Array<{
      row: ImportRowOrmEntity;
      rowId: string;
      rowIndex: number;
      voucherNumber?: string;
      partyName?: string;
      placeOfSupply?: string;
      companyState: string;
      description: string;
      before: { cgst: number; sgst: number; igst: number; total: number };
      after: { cgst: number; sgst: number; igst: number; total: number };
    }> = [];
    for (const row of rows.sort((x, y) => x.rowIndex - y.rowIndex)) {
      const p = row.parsedData || {};
      const { updatedData, fixed, description } = this.validator.autoFixGstTaxSplit(p, ctx.companyState);
      if (!fixed) continue;
      // Keep any round-off the invoice carried.
      const total = new Decimal(updatedData.totalAmount || 0).plus(p.roundOff || 0).toDecimalPlaces(2).toNumber();
      changes.push({
        row,
        rowId: row.id,
        rowIndex: row.rowIndex,
        voucherNumber: p.voucherNumber,
        partyName: p.partyName,
        placeOfSupply: p.placeOfSupply,
        companyState: ctx.companyState,
        description,
        before: { cgst: p.cgstAmount || 0, sgst: p.sgstAmount || 0, igst: p.igstAmount || 0, total: p.totalAmount || 0 },
        after: { cgst: updatedData.cgstAmount || 0, sgst: updatedData.sgstAmount || 0, igst: updatedData.igstAmount || 0, total },
      });
    }
    return changes;
  }

  /** Dry run: what "Auto-fix tax splits" would change, row by row. */
  async previewGstFix(tenantId: string, companyId: string, batchId: string) {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const batch = await this.loadBatch(qr, tenantId, companyId, batchId);
      this.assertEditable(batch);
      const changes = await this.planGstFix(qr, tenantId, companyId, batch);
      return { changes: changes.map(({ row, ...c }) => c) };
    });
  }

  /**
   * Re-splits taxes (IGST vs CGST+SGST) by place of supply and writes the
   * corrected amounts to the rows. `rowIds` limits it to the rows the user accepted in the preview.
   */
  async autoFixBatchGst(tenantId: string, companyId: string, batchId: string, rowIds?: string[]): Promise<{ fixedCount: number; batch: ImportBatchOrmEntity }> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const batch = await this.loadBatch(qr, tenantId, companyId, batchId);
      this.assertEditable(batch);
      const only = rowIds && rowIds.length ? new Set(rowIds) : null;
      const changes = (await this.planGstFix(qr, tenantId, companyId, batch)).filter((c) => !only || only.has(c.rowId));
      const h = {
        cgst: this.headerFor(batch, 'cgstAmount', 'CGST'),
        sgst: this.headerFor(batch, 'sgstAmount', 'SGST'),
        igst: this.headerFor(batch, 'igstAmount', 'IGST'),
        total: this.headerFor(batch, 'totalAmount', 'Invoice Total'),
      };
      for (const c of changes) {
        c.row.rawData = {
          ...c.row.rawData,
          [h.cgst]: String(c.after.cgst),
          [h.sgst]: String(c.after.sgst),
          [h.igst]: String(c.after.igst),
          [h.total]: c.after.total.toFixed(2),
        };
      }
      await qr.manager.save(ImportRowOrmEntity, changes.map((c) => c.row));
      await qr.manager.save(ImportBatchOrmEntity, batch);
      const saved = await this.revalidateBatch(qr, tenantId, companyId, batch);
      return { fixedCount: changes.length, batch: saved };
    });
  }

  /** Deletes an import that never reached the books (all of its rows are unposted). */
  async deleteBatch(tenantId: string, companyId: string, batchId: string): Promise<{ deleted: true }> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const batch = await this.loadBatch(qr, tenantId, companyId, batchId);
      if (batch.status === ImportBatchStatus.POSTING) throw new ConflictException('This import is being posted right now; try again when it finishes.');
      const [{ posted }] = await qr.query(`SELECT count(*)::int AS posted FROM import_rows WHERE batch_id = $1 AND generated_voucher_id IS NOT NULL`, [batchId]);
      if (posted > 0) {
        throw new ConflictException(
          `${posted} voucher(s) from this import are already in the books, so it cannot be deleted. Reverse those vouchers first, or exclude the remaining rows instead.`,
        );
      }
      await qr.manager.delete(ImportRowOrmEntity, { batchId, tenantId });
      await qr.manager.delete(ImportBatchOrmEntity, { id: batchId, tenantId, companyId });
      return { deleted: true as const };
    });
  }

  // ---------------------------------------------------------------------------
  // Masters
  // ---------------------------------------------------------------------------

  async scanBatchMissingMasters(tenantId: string, companyId: string, batchId: string): Promise<MissingMastersScanResult> {
    const { batch, rows } = await this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const b = await this.loadBatch(qr, tenantId, companyId, batchId);
      const r = await qr.manager.find(ImportRowOrmEntity, { where: { batchId, tenantId } });
      return { batch: b, rows: r };
    });
    const empty = { hasMissingMasters: false, missingParties: [], missingItems: [], unmappedUnits: [], existingPartiesCount: 0, existingItemsCount: 0 };
    if (batch.importType === ImportType.BANK_STATEMENT) return empty;
    // Only rows whose party could not be matched need a new master.
    const dataRows = rows
      .filter((r) => !r.generatedVoucherId && !r.matchedLedgerId && r.parsedData?.partyName)
      .map((r) => ({ ...r.rawData, ...r.parsedData }));
    const importType = batch.importType === ImportType.PURCHASE_REGISTER ? 'PURCHASE' : 'SALES';
    return this.mastersService.scanMissingMasters(tenantId, companyId, dataRows, importType);
  }

  async resolveBatchMasters(
    tenantId: string,
    companyId: string,
    batchId: string,
    payload: BulkResolveMastersDto,
  ): Promise<{ created: { createdParties: number; createdItems: number; skipped?: string[] }; batch: ImportBatchOrmEntity }> {
    const batch = await this.getBatch(tenantId, companyId, batchId);
    if (!EDITABLE_STATUSES.has(batch.status)) throw new ConflictException(`Batch is ${batch.status}; it can no longer be changed.`);
    const created = await this.mastersService.bulkResolveMasters(tenantId, companyId, payload);
    const updated = await this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const b = await this.loadBatch(qr, tenantId, companyId, batchId);
      return this.revalidateBatch(qr, tenantId, companyId, b);
    });
    return { created, batch: updated };
  }

  // ---------------------------------------------------------------------------
  // Approval & posting
  // ---------------------------------------------------------------------------

  /** Sign-off. Only possible when no row is blocked or unmatched; covers high-value rows. */
  async approveBatch(tenantId: string, companyId: string, batchId: string, approverUserId: string): Promise<ImportBatchOrmEntity> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const batch = await this.loadBatch(qr, tenantId, companyId, batchId);
      if (batch.status === ImportBatchStatus.APPROVED) return batch;
      if (![ImportBatchStatus.READY_FOR_APPROVAL, ImportBatchStatus.FAILED].includes(batch.status as ImportBatchStatus)) {
        throw new ConflictException(`Batch is ${batch.status}; only a batch that is ready for approval can be approved.`);
      }
      const [c] = await qr.query(
        `SELECT count(*) FILTER (WHERE validation_state = 'RED')::int AS red,
                count(*) FILTER (WHERE validation_state = 'YELLOW')::int AS yellow,
                count(*)::int AS open
           FROM import_rows WHERE batch_id = $1 AND generated_voucher_id IS NULL`,
        [batchId],
      );
      if (c.open === 0) throw new BadRequestException('There are no rows left to post in this batch.');
      if (c.red > 0 || c.yellow > 0) {
        throw new BadRequestException(
          `Cannot approve: ${c.red} blocked and ${c.yellow} unmatched row(s). Fix them or exclude them from the import first.`,
        );
      }
      batch.status = ImportBatchStatus.APPROVED;
      batch.approvedBy = approverUserId;
      batch.approvedAt = new Date();
      return qr.manager.save(ImportBatchOrmEntity, batch);
    });
  }

  private async resolvePostingLedgers(tenantId: string, companyId: string) {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => this.postingLedgers(qr, tenantId, companyId));
  }

  private async postingLedgers(qr: QueryRunner, tenantId: string, companyId: string) {
    {
      const groups = await loadGroupIndex(qr, tenantId, companyId);
      const ledgers = (await loadLedgers(qr, tenantId, companyId)).filter((l) => l.isActive);
      const rows: any[] = await qr.query(`SELECT id, system_key AS "systemKey" FROM ledgers WHERE tenant_id = $1 AND company_id = $2`, [tenantId, companyId]);
      const sys = new Map<string, string>(rows.filter((r) => r.systemKey).map((r) => [r.systemKey, r.id]));
      const kinds = new Map(ledgers.map((l) => [l.id, classifyLedger(l, groups)]));
      const first = (pred: (l: LedgerLite, k: LedgerKind) => boolean) => ledgers.find((l) => pred(l, kinds.get(l.id)!))?.id || null;
      const tax = (dir: 'OUTPUT' | 'INPUT', t: string) =>
        sys.get(`LED_${t}_${dir}`) ||
        first(
          (l, k) =>
            (k.isTax || !!l.gstTaxType) &&
            (String(l.gstTaxType || '').toUpperCase() === t || new RegExp(`\\b${t}\\b`, 'i').test(l.name)) &&
            new RegExp(dir, 'i').test(l.name),
        ) ||
        null;
      return {
        names: new Map<string, string>(ledgers.map((l) => [l.id, l.name])),
        sales: sys.get('LED_SALES_GST_DOMESTIC') || first((l, k) => k.nature === 'INCOME' && k.isDirect),
        purchase: sys.get('LED_PURCHASE_GST_DOMESTIC') || first((l, k) => k.isPurchase),
        roundOff: sys.get('LED_ROUND_OFF') || first((l) => /round\s*off/i.test(l.name)),
        cgstOut: tax('OUTPUT', 'CGST'),
        sgstOut: tax('OUTPUT', 'SGST'),
        igstOut: tax('OUTPUT', 'IGST'),
        cgstIn: tax('INPUT', 'CGST'),
        sgstIn: tax('INPUT', 'SGST'),
        igstIn: tax('INPUT', 'IGST'),
        fys: (await qr.query(
          `SELECT id, to_char(start_date,'YYYY-MM-DD') AS start, to_char(end_date,'YYYY-MM-DD') AS "end" FROM financial_years WHERE tenant_id = $1 AND company_id = $2`,
          [tenantId, companyId],
        )) as Array<{ id: string; start: string; end: string }>,
      };
    }
  }

  /** Ledgers a row will post to that are missing in this company (checked at validation time). */
  private missingPostingLedgers(importType: string, d: any, L: Awaited<ReturnType<ImportService['postingLedgers']>>): string[] {
    if (importType === ImportType.BANK_STATEMENT) return [];
    const sales = importType === ImportType.SALES_REGISTER;
    const need: Array<[boolean, string | null, string]> = [
      [true, sales ? L.sales : L.purchase, sales ? 'Sales' : 'Purchase'],
      [Number(d.cgstAmount) > 0, sales ? L.cgstOut : L.cgstIn, sales ? 'Output CGST' : 'Input CGST'],
      [Number(d.sgstAmount) > 0, sales ? L.sgstOut : L.sgstIn, sales ? 'Output SGST' : 'Input SGST'],
      [Number(d.igstAmount) > 0, sales ? L.igstOut : L.igstIn, sales ? 'Output IGST' : 'Input IGST'],
      [Number(d.roundOff || 0) !== 0, L.roundOff, 'Round Off'],
    ];
    return need.filter(([needed, id]) => needed && !id).map(([, , name]) => name);
  }

  /**
   * Post every approved row as a balanced voucher. The batch is claimed
   * atomically (APPROVED/FAILED -> POSTING) so two clicks cannot post twice;
   * each row posts in its own transaction with an idempotency key, so a retry
   * only posts what is left. COMPLETED means every row reached the ledger.
   */
  async postBatchToVouchers(
    tenantId: string,
    companyId: string,
    userId: string,
    batchId: string,
  ): Promise<{ batch: ImportBatchOrmEntity; postedCount: number; failedCount: number; failures: { rowId: string; rowIndex: number; error: string }[] }> {
    const claimed = await this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const batch = await this.loadBatch(qr, tenantId, companyId, batchId);
      if (batch.status !== ImportBatchStatus.APPROVED) {
        throw new ConflictException(
          batch.status === ImportBatchStatus.POSTING
            ? 'This batch is already being posted.'
            : batch.status === ImportBatchStatus.COMPLETED
              ? 'This batch is already fully posted.'
              : `Approve the batch before posting (current status: ${batch.status}).`,
        );
      }
      const res = await qr.query(`UPDATE import_batches SET status = 'POSTING', updated_at = now() WHERE id = $1 AND status = 'APPROVED' RETURNING id`, [batchId]);
      const updated = Array.isArray(res[0]) ? res[0] : res;
      if (!updated.length) throw new ConflictException('This batch is already being posted.');
      return batch;
    });

    const failures: { rowId: string; rowIndex: number; error: string }[] = [];
    let postedCount = 0;
    try {
      const L = await this.resolvePostingLedgers(tenantId, companyId);
      const toPost = await this.uow.executeInTransaction(async (qr: QueryRunner) =>
        qr.manager.find(ImportRowOrmEntity, {
          where: { batchId, tenantId, validationState: In([RiskApprovalState.GREEN, RiskApprovalState.BLUE]) },
          order: { rowIndex: 'ASC' },
        }),
      );
      const bankLedgerId = claimed.columnMapping?.bankLedgerId || null;

      for (const row of toPost) {
        if (row.generatedVoucherId) continue;
        try {
          const voucher = await this.postRow(tenantId, companyId, userId, claimed, row, L, bankLedgerId);
          await this.uow.executeInTransaction(async (qr) => {
            await qr.manager.update(ImportRowOrmEntity, { id: row.id, tenantId }, { generatedVoucherId: voucher.id });
          });
          postedCount++;
        } catch (err: any) {
          const msg = err?.message || 'Posting failed';
          failures.push({ rowId: row.id, rowIndex: row.rowIndex, error: msg });
          await this.uow.executeInTransaction(async (qr) => {
            await qr.manager.update(
              ImportRowOrmEntity,
              { id: row.id, tenantId },
              { validationState: RiskApprovalState.RED, errorReasons: [`Posting failed: ${msg}`] },
            );
          });
        }
      }
    } finally {
      // Never leave the batch stuck in POSTING.
      await this.uow.executeInTransaction(async (qr: QueryRunner) => {
        const [c] = await qr.query(
          `SELECT count(*) FILTER (WHERE generated_voucher_id IS NULL)::int AS open, count(*)::int AS total FROM import_rows WHERE batch_id = $1`,
          [batchId],
        );
        const status = c.total > 0 && c.open === 0 ? ImportBatchStatus.COMPLETED : ImportBatchStatus.FAILED;
        await qr.query(`UPDATE import_batches SET status = $2, updated_at = now() WHERE id = $1`, [batchId, status]);
      });
    }

    const batch = await this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const b = await this.loadBatch(qr, tenantId, companyId, batchId);
      const rows = await qr.manager.find(ImportRowOrmEntity, { where: { batchId, tenantId } });
      const status = b.status;
      const saved = await this.refreshCounters(qr, b, rows);
      if (status === ImportBatchStatus.FAILED && saved.status !== ImportBatchStatus.COMPLETED) {
        saved.status = ImportBatchStatus.FAILED;
        return qr.manager.save(ImportBatchOrmEntity, saved);
      }
      return saved;
    });
    return { batch, postedCount, failedCount: failures.length, failures };
  }

  /**
   * The voucher a row will become: type, financial year and balanced entries.
   * Shared by posting and by the preview so they can never disagree.
   */
  private buildPlan(
    batch: ImportBatchOrmEntity,
    d: any,
    matchedLedgerId: string | null,
    L: Awaited<ReturnType<ImportService['postingLedgers']>>,
    bankLedgerId: string | null,
  ) {
    if (!d.date) throw new Error('Row has no date.');
    const fy = L.fys.find((f) => d.date >= f.start && d.date <= f.end);
    if (!fy) throw new Error(`No financial year covers ${d.date}.`);
    if (!matchedLedgerId) throw new Error('Row has no matched ledger.');

    const money = (n: any) => new Decimal(n || 0).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const taxable = money(d.taxableAmount);
    const cgst = money(d.cgstAmount);
    const sgst = money(d.sgstAmount);
    const igst = money(d.igstAmount);
    const total = money(d.totalAmount);
    const roundOff = total.minus(taxable.plus(cgst).plus(sgst).plus(igst));
    const entries: { ledgerId: string; entryType: EntryType; amount: string; narration?: string }[] = [];
    const add = (ledgerId: string | null, entryType: EntryType, amt: Decimal, narration: string, what: string) => {
      if (amt.isZero()) return;
      if (!ledgerId) throw new Error(`No ${what} ledger is set up for this company.`);
      if (amt.isNegative()) {
        amt = amt.negated();
        entryType = entryType === EntryType.DEBIT ? EntryType.CREDIT : EntryType.DEBIT;
      }
      entries.push({ ledgerId, entryType, amount: amt.toFixed(4), narration });
    };

    let voucherType: VoucherType;
    if (batch.importType === ImportType.BANK_STATEMENT) {
      if (!bankLedgerId) throw new Error('No bank account selected for this statement.');
      const moneyIn = d.bankDirection === 'CREDIT';
      voucherType = moneyIn ? VoucherType.RECEIPT : VoucherType.PAYMENT;
      const text = d.narration || d.partyName || 'Bank statement entry';
      add(bankLedgerId, moneyIn ? EntryType.DEBIT : EntryType.CREDIT, total, text, 'bank');
      add(matchedLedgerId, moneyIn ? EntryType.CREDIT : EntryType.DEBIT, total, text, 'counter');
    } else if (batch.importType === ImportType.PURCHASE_REGISTER) {
      voucherType = VoucherType.PURCHASE;
      add(L.purchase, EntryType.DEBIT, taxable, `Purchase (HSN: ${d.hsnCode || 'N/A'})`, 'Purchase');
      add(L.cgstIn, EntryType.DEBIT, cgst, 'Input CGST', 'Input CGST');
      add(L.sgstIn, EntryType.DEBIT, sgst, 'Input SGST', 'Input SGST');
      add(L.igstIn, EntryType.DEBIT, igst, 'Input IGST', 'Input IGST');
      add(L.roundOff, EntryType.DEBIT, roundOff, 'Round off', 'Round Off');
      add(matchedLedgerId, EntryType.CREDIT, total, `Vendor: ${d.partyName || ''}`, 'vendor');
    } else {
      voucherType = VoucherType.SALES;
      add(matchedLedgerId, EntryType.DEBIT, total, `Party: ${d.partyName || ''}`, 'customer');
      add(L.sales, EntryType.CREDIT, taxable, `Sales (HSN: ${d.hsnCode || 'N/A'})`, 'Sales');
      add(L.cgstOut, EntryType.CREDIT, cgst, 'Output CGST', 'Output CGST');
      add(L.sgstOut, EntryType.CREDIT, sgst, 'Output SGST', 'Output SGST');
      add(L.igstOut, EntryType.CREDIT, igst, 'Output IGST', 'Output IGST');
      add(L.roundOff, EntryType.CREDIT, roundOff, 'Round off', 'Round Off');
    }

    const dr = entries.filter((e) => e.entryType === EntryType.DEBIT).reduce((s, e) => s.plus(e.amount), new Decimal(0));
    const cr = entries.filter((e) => e.entryType === EntryType.CREDIT).reduce((s, e) => s.plus(e.amount), new Decimal(0));
    if (!dr.equals(cr) || dr.isZero()) throw new Error(`Voucher would be unbalanced (Dr ${dr.toFixed(2)} / Cr ${cr.toFixed(2)}).`);

    const ref = d.voucherNumber ? ` - ${batch.importType === ImportType.BANK_STATEMENT ? 'Ref' : 'Inv'} #${d.voucherNumber}` : '';
    const narration = `Import ${batch.id.substring(0, 8)}${ref}${d.narration && batch.importType !== ImportType.BANK_STATEMENT ? ` - ${d.narration}` : ''}`.slice(0, 500);
    return { voucherType, fy, entries, narration, roundOff: roundOff.toNumber() };
  }

  private async postRow(
    tenantId: string,
    companyId: string,
    userId: string,
    batch: ImportBatchOrmEntity,
    row: ImportRowOrmEntity,
    L: Awaited<ReturnType<ImportService['postingLedgers']>>,
    bankLedgerId: string | null,
  ) {
    if (!batch.branchId) throw new Error('Batch has no branch.');
    const plan = this.buildPlan(batch, row.parsedData || {}, row.matchedLedgerId, L, bankLedgerId);
    return this.voucherService.createAndPostVoucher(
      tenantId,
      companyId,
      userId,
      {
        branchId: batch.branchId,
        financialYearId: plan.fy.id,
        voucherType: plan.voucherType,
        voucherDate: row.parsedData.date,
        narration: plan.narration,
        series: 'IMPORT',
        entries: plan.entries,
      } as any,
      `IMPORT_${batch.id}_${row.id}`,
    );
  }

  /**
   * What a row becomes, without saving anything: the validated document, its
   * problems, and the exact ledger entries that posting would create. `patch`
   * lets the edit form check unsaved changes live.
   */
  async previewRow(tenantId: string, companyId: string, batchId: string, rowId: string, patch: Record<string, any> = {}) {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const batch = await this.loadBatch(qr, tenantId, companyId, batchId);
      const row = await qr.manager.findOne(ImportRowOrmEntity, { where: { id: rowId, batchId, tenantId } });
      if (!row) throw new NotFoundException(`Import row ${rowId} not found`);
      const ctx = await this.buildContext(qr, tenantId, companyId, batch);
      const company = await qr.query(`SELECT legal_name AS "legalName" FROM companies WHERE id = $1 AND tenant_id = $2`, [companyId, tenantId]);
      const [branch] = await qr.query(`SELECT gstin, branch_name AS "name" FROM branches WHERE id = $1 AND tenant_id = $2`, [batch.branchId, tenantId]);

      let parsed = row.parsedData || {};
      let state = row.validationState;
      let reasons = row.errorReasons || [];
      let matched = row.matchedLedgerId;
      const posted = !!row.generatedVoucherId;
      const hasPatch = Object.keys(patch || {}).length > 0;
      if (!posted && (hasPatch || batch.status !== ImportBatchStatus.UPLOADED)) {
        const working = { ...batch, columnMapping: { ...(batch.columnMapping || {}) }, detectedHeaders: [...(batch.detectedHeaders || [])] } as ImportBatchOrmEntity;
        const raw = this.applyPatch(working, { ...(row.rawData || {}) }, patch || {}, ctx);
        const v = this.validator.validateRow(row.rowIndex, raw, working.columnMapping, ctx.companyState, ctx.knownLedgers, batch.importType, ctx.extras);
        parsed = v.parsedData;
        state = v.validationState;
        reasons = [...v.errorReasons];
        matched = v.matchedLedgerId || null;
        const missing = this.missingPostingLedgers(batch.importType, parsed, ctx.posting);
        if (missing.length) {
          if (state !== RiskApprovalState.RED) reasons = [];
          reasons.push(`No ${missing.join(', ')} ledger is set up in the chart of accounts.`);
          state = RiskApprovalState.RED;
        }
        const key = parsed.dedupeKey;
        if (key) {
          const before = ctx.existingKeys.get(key);
          const [dup] = await qr.query(
            `SELECT row_index AS "rowIndex" FROM import_rows WHERE batch_id = $1 AND id <> $2 AND parsed_data->>'dedupeKey' = $3 ORDER BY row_index LIMIT 1`,
            [batchId, rowId, key],
          );
          const msg = before ? `Duplicate: this document is ${before}.` : dup ? `Duplicate of row ${dup.rowIndex} in this file.` : null;
          if (msg) {
            if (state !== RiskApprovalState.RED) reasons = [];
            reasons.unshift(msg);
            state = RiskApprovalState.RED;
          }
        }
      }

      let plan: any = null;
      let planError: string | null = null;
      try {
        plan = this.buildPlan(batch, parsed, matched, ctx.posting, ctx.extras.bankLedgerId || null);
      } catch (e: any) {
        planError = e?.message || 'Cannot build the voucher.';
      }
      const name = (id: string | null) => (id ? ctx.posting.names.get(id) || ctx.knownLedgers.find((k) => k.id === id)?.name || 'Unknown ledger' : null);
      return {
        rowId: row.id,
        rowIndex: row.rowIndex,
        importType: batch.importType,
        posted,
        generatedVoucherId: row.generatedVoucherId,
        validationState: state,
        errorReasons: reasons,
        company: { name: company[0]?.legalName || '', gstin: branch?.gstin || null, stateCode: ctx.companyState, branch: branch?.name || null },
        document: { ...parsed, matchedLedgerId: matched, matchedLedgerName: name(matched) },
        voucher: plan
          ? {
              voucherType: plan.voucherType,
              financialYear: plan.fy.start + ' to ' + plan.fy.end,
              narration: plan.narration,
              entries: plan.entries.map((e: any) => ({ ledgerId: e.ledgerId, ledgerName: name(e.ledgerId), side: e.entryType, amount: Number(e.amount), narration: e.narration })),
            }
          : null,
        voucherError: planError,
      };
    });
  }
}
