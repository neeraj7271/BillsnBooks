import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { QueryRunner } from 'typeorm';
import * as crypto from 'crypto';
import { UnitOfWorkService } from '../../infrastructure/persistence/unit-of-work/unit-of-work.service';
import { Voucher, JournalEntry, Money } from '@platform/accounting-core';
import { VoucherType, VoucherStatus, OutboxStatus } from '@platform/shared-types';
import { CreateVoucherDto, AmendVoucherDto } from './dto/create-voucher.dto';
import { VoucherOrmEntity } from '../../infrastructure/persistence/entities/voucher.orm-entity';
import { JournalEntryOrmEntity } from '../../infrastructure/persistence/entities/journal-entry.orm-entity';
import { VoucherSequenceOrmEntity } from '../../infrastructure/persistence/entities/voucher-sequence.orm-entity';
import { AccountingPeriodOrmEntity } from '../../infrastructure/persistence/entities/accounting-period.orm-entity';
import { OutboxOrmEntity } from '../../infrastructure/persistence/entities/outbox.orm-entity';
import { AuditLogOrmEntity } from '../../infrastructure/persistence/entities/audit-log.orm-entity';
import { VoucherMapper } from '../../infrastructure/persistence/mappers/voucher.mapper';

@Injectable()
export class VoucherService {
  constructor(private readonly uow: UnitOfWorkService) {}

  async createAndPostVoucher(
    tenantId: string,
    companyId: string,
    userId: string,
    dto: CreateVoucherDto,
    idempotencyKey?: string,
  ): Promise<Voucher> {
    return this.uow.executeInTransaction((qr: QueryRunner) =>
      this.postVoucherWithin(qr, tenantId, companyId, userId, dto, idempotencyKey),
    );
  }

  /**
   * Post a voucher inside the caller's transaction, so a document and the
   * voucher it generates commit or roll back together.
   */
  async postVoucherWithin(
    qr: QueryRunner,
    tenantId: string,
    companyId: string,
    userId: string,
    dto: CreateVoucherDto,
    idempotencyKey?: string,
  ): Promise<Voucher> {
    {
      // 1. Idempotency Check
      if (idempotencyKey) {
        const existing = await qr.manager.findOne(VoucherOrmEntity, {
          where: { tenantId, companyId, idempotencyKey },
          relations: ['entries'],
        });
        if (existing) {
          return VoucherMapper.toDomain(existing);
        }
      }

      // 1.5. Period Lock Check
      const lockedPeriod = await qr.manager
        .createQueryBuilder(AccountingPeriodOrmEntity, 'period')
        .where('period.tenant_id = :tenantId', { tenantId })
        .andWhere('period.company_id = :companyId', { companyId })
        .andWhere('period.is_locked = true')
        .andWhere(':vDate BETWEEN period.start_date AND period.end_date', { vDate: dto.voucherDate })
        .getOne();

      if (lockedPeriod) {
        throw new BadRequestException(
          `Cannot post voucher on ${dto.voucherDate}: Accounting period "${lockedPeriod.periodName}" is locked.`,
        );
      }

      // 2. Concurrency-safe, gap-free document number allocation via pessimistic lock
      const series = dto.series || 'DEFAULT';
      let voucherNumber: string;
      const customVoucherNumber = dto.voucherNumber?.trim();
      if (customVoucherNumber) {
        const dup = await qr.manager
          .createQueryBuilder(VoucherOrmEntity, 'v')
          .where('v.tenantId = :tenantId', { tenantId })
          .andWhere('v.companyId = :companyId', { companyId })
          .andWhere('v.financialYearId = :financialYearId', { financialYearId: dto.financialYearId })
          .andWhere('LOWER(v.voucherNumber) = LOWER(:num)', { num: customVoucherNumber })
          .getOne();
        if (dup) {
          throw new ConflictException(`Voucher number "${customVoucherNumber}" already exists.`);
        }
        voucherNumber = customVoucherNumber;
      } else {
        voucherNumber = await this.allocateSequenceNumber(
          qr,
          tenantId,
          companyId,
          dto.voucherType,
          series,
          dto.financialYearId,
        );
      }

      // 3. Assemble domain aggregate
      const voucherId = crypto.randomUUID();
      const domainVoucher = new Voucher({
        id: voucherId,
        tenantId,
        companyId,
        branchId: dto.branchId,
        financialYearId: dto.financialYearId,
        voucherType: dto.voucherType,
        voucherNumber,
        voucherDate: new Date(dto.voucherDate),
        status: VoucherStatus.DRAFT,
        narration: dto.narration,
        idempotencyKey,
      });

      let lineIndex = 1;
      for (const entry of dto.entries) {
        domainVoucher.addEntry(
          new JournalEntry({
            voucherId,
            ledgerId: entry.ledgerId,
            entryType: entry.entryType,
            amount: new Money(entry.amount),
            narration: entry.narration,
            lineIndex: lineIndex++,
          }),
        );
      }

      // 4. Validate domain rules and transition to POSTED
      domainVoucher.post();

      // 5. Convert to ORM entities and persist
      const voucherOrm = VoucherMapper.toOrm(domainVoucher);
      voucherOrm.createdBy = userId;
      await qr.manager.save(VoucherOrmEntity, voucherOrm);
      await qr.manager.save(JournalEntryOrmEntity, voucherOrm.entries);

      // 6. Transactional Outbox Event
      const outboxEvent = new OutboxOrmEntity();
      outboxEvent.tenantId = tenantId;
      outboxEvent.aggregateType = 'VOUCHER';
      outboxEvent.aggregateId = voucherId;
      outboxEvent.eventType = 'VOUCHER_POSTED';
      outboxEvent.payload = {
        voucherId,
        companyId,
        voucherType: dto.voucherType,
        voucherNumber,
        totalAmount: domainVoucher.getTotalDebit().toFixed4(),
        voucherDate: dto.voucherDate,
      };
      outboxEvent.status = OutboxStatus.PENDING;
      await qr.manager.save(OutboxOrmEntity, outboxEvent);

      // 7. Tamper-evident Audit Log
      const auditLog = new AuditLogOrmEntity();
      auditLog.tenantId = tenantId;
      auditLog.companyId = companyId;
      auditLog.actorId = userId;
      auditLog.entityType = 'VOUCHER';
      auditLog.entityId = voucherId;
      auditLog.action = 'POST';
      auditLog.payloadAfter = outboxEvent.payload;
      auditLog.recordHash = crypto
        .createHash('sha256')
        .update(JSON.stringify(outboxEvent.payload) + Date.now().toString())
        .digest('hex');
      await qr.manager.save(AuditLogOrmEntity, auditLog);

      return domainVoucher;
    }
  }

  async reverseVoucher(
    tenantId: string,
    companyId: string,
    userId: string,
    voucherId: string,
  ): Promise<Voucher> {
    return this.uow.executeInTransaction((qr: QueryRunner) =>
      this.reverseVoucherWithin(qr, tenantId, companyId, userId, voucherId),
    );
  }

  /**
   * Reverse a posted voucher inside the caller's transaction. `asOwningDocument`
   * is for the document that generated the voucher (e.g. a credit note being
   * cancelled): it may reverse its own voucher, which the vouchers screen may not.
   */
  async reverseVoucherWithin(
    qr: QueryRunner,
    tenantId: string,
    companyId: string,
    userId: string,
    voucherId: string,
    opts: { asOwningDocument?: boolean } = {},
  ): Promise<Voucher> {
    {
      const existingOrm = await qr.manager.findOne(VoucherOrmEntity, {
        where: { id: voucherId, tenantId, companyId },
        relations: ['entries'],
      });

      if (!existingOrm) {
        throw new NotFoundException(`Voucher ${voucherId} not found`);
      }

      // A voucher owned by an invoice / gateway settlement must be undone from that document,
      // otherwise the document would keep claiming a posting that no longer stands.
      if (existingOrm.status !== VoucherStatus.POSTED || existingOrm.reversalOfId) {
        throw new BadRequestException('Only a posted, original voucher can be reversed.');
      }
      const links = await this.loadLinks(qr, tenantId, [voucherId]);
      const notes = links.notes.get(voucherId);
      const guard = this.editability(
        existingOrm,
        opts.asOwningDocument ? null : links.invoices.get(voucherId),
        links.settlements.get(voucherId),
        notes,
      );
      if (!guard.canEdit) {
        throw new BadRequestException(guard.lockedReason);
      }

      const originalDomain = VoucherMapper.toDomain(existingOrm);

      // Period-lock pre-check: the reversal is dated today, so refuse early with
      // a clear error if today falls in a locked accounting period (the DB
      // trigger would otherwise reject the insert with a raw error).
      const reversalDateIso = new Date().toISOString().split('T')[0];
      const lockedPeriod = await qr.manager
        .createQueryBuilder(AccountingPeriodOrmEntity, 'period')
        .where('period.tenant_id = :tenantId', { tenantId })
        .andWhere('period.company_id = :companyId', { companyId })
        .andWhere('period.is_locked = true')
        .andWhere(':vDate BETWEEN period.start_date AND period.end_date', { vDate: reversalDateIso })
        .getOne();
      if (lockedPeriod) {
        throw new BadRequestException(
          `Cannot reverse voucher on ${reversalDateIso}: accounting period "${lockedPeriod.periodName}" is locked.`,
        );
      }

      const reversalId = crypto.randomUUID();

      const reversalNumber = await this.allocateSequenceNumber(
        qr,
        tenantId,
        companyId,
        originalDomain.voucherType,
        'REVERSAL',
        originalDomain.financialYearId,
      );

      const reversalDomain = originalDomain.createReversal(reversalId, reversalNumber);
      reversalDomain.post();

      // Update original status to REVERSED in database
      existingOrm.status = VoucherStatus.REVERSED;
      await qr.manager.save(VoucherOrmEntity, existingOrm);

      // Save reversal voucher
      const reversalOrm = VoucherMapper.toOrm(reversalDomain);
      reversalOrm.createdBy = userId;
      await qr.manager.save(VoucherOrmEntity, reversalOrm);
      await qr.manager.save(JournalEntryOrmEntity, reversalOrm.entries);

      // A reversed voucher can no longer back a bank match: release the statement lines.
      const released = await qr.query(
        `DELETE FROM bank_reconciliation_items WHERE voucher_id = $1 AND tenant_id = $2 RETURNING transaction_id AS "transactionId"`,
        [voucherId, tenantId],
      );
      if (released.length) {
        await qr.query(`UPDATE bank_transactions SET match_status = 'UNMATCHED' WHERE id = ANY($1::uuid[]) AND tenant_id = $2`, [
          released.map((r: any) => r.transactionId),
          tenantId,
        ]);
      }

      // Outbox and Audit
      const outbox = new OutboxOrmEntity();
      outbox.tenantId = tenantId;
      outbox.aggregateType = 'VOUCHER';
      outbox.aggregateId = reversalId;
      outbox.eventType = 'VOUCHER_REVERSED';
      outbox.payload = {
        reversalVoucherId: reversalId,
        originalVoucherId: voucherId,
      };
      await qr.manager.save(OutboxOrmEntity, outbox);

      return reversalDomain;
    }
  }

  /**
   * Edit a posted voucher. The ledger is append-only, so this reverses the
   * original (dated on the original's date, so every period nets correctly) and
   * posts the corrected voucher, then moves every record that pointed at the
   * old voucher onto the new one — all in one transaction.
   */
  async amendVoucher(
    tenantId: string,
    companyId: string,
    userId: string,
    voucherId: string,
    dto: AmendVoucherDto,
  ): Promise<{
    voucher: Voucher;
    reversal: Voucher;
    original: { id: string; voucherNumber: string };
    impact: {
      reportsRecomputed: true;
      importRowsRelinked: number;
      discoveryTicketsRelinked: number;
      bankMatchesKept: number;
      bankMatchesReleased: number;
      tallyPostingsToResync: number;
    };
  }> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      // Serialise concurrent edits of the same voucher.
      await qr.query(`SELECT id FROM vouchers WHERE id = $1 AND tenant_id = $2 FOR UPDATE`, [voucherId, tenantId]);

      const originalOrm = await qr.manager.findOne(VoucherOrmEntity, {
        where: { id: voucherId, tenantId, companyId },
        relations: ['entries'],
      });
      if (!originalOrm) throw new NotFoundException(`Voucher ${voucherId} not found`);

      const links = await this.loadLinks(qr, tenantId, [voucherId]);
      const state = this.editability(
        originalOrm,
        links.invoices.get(voucherId),
        links.settlements.get(voucherId),
        links.notes.get(voucherId),
      );
      if (!state.canEdit) throw new BadRequestException(state.lockedReason);

      if (!dto.entries || dto.entries.length < 2) {
        throw new BadRequestException('A voucher needs at least two lines.');
      }

      // Both the old and the new date must be open periods.
      const originalDate = String(originalOrm.voucherDate).slice(0, 10);
      for (const d of new Set([originalDate, dto.voucherDate])) {
        const locked = await qr.manager
          .createQueryBuilder(AccountingPeriodOrmEntity, 'period')
          .where('period.tenant_id = :tenantId', { tenantId })
          .andWhere('period.company_id = :companyId', { companyId })
          .andWhere('period.is_locked = true')
          .andWhere(':vDate BETWEEN period.start_date AND period.end_date', { vDate: d })
          .getOne();
        if (locked) {
          throw new BadRequestException(
            `Cannot amend: ${d} falls in locked accounting period "${locked.periodName}".`,
          );
        }
      }

      // Financial year for the (possibly changed) date.
      const [fy] = await qr.query(
        `SELECT id FROM financial_years WHERE tenant_id = $1 AND company_id = $2 AND $3::date BETWEEN start_date AND end_date LIMIT 1`,
        [tenantId, companyId, dto.voucherDate],
      );
      if (!fy) throw new BadRequestException(`No financial year covers ${dto.voucherDate}.`);

      // Branch must belong to this company.
      const branchId = dto.branchId || originalOrm.branchId;
      const [branch] = await qr.query(`SELECT id FROM branches WHERE id = $1 AND tenant_id = $2 AND company_id = $3`, [
        branchId,
        tenantId,
        companyId,
      ]);
      if (!branch) throw new BadRequestException('Selected branch does not belong to this company.');

      // Every ledger must be an active ledger of this company.
      const ledgerIds = [...new Set(dto.entries.map((e) => e.ledgerId))];
      const okLedgers = await qr.query(
        `SELECT id FROM ledgers WHERE tenant_id = $1 AND company_id = $2 AND is_active = true AND id = ANY($3::uuid[])`,
        [tenantId, companyId, ledgerIds],
      );
      if (okLedgers.length !== ledgerIds.length) {
        throw new BadRequestException('One or more selected ledgers are missing or inactive.');
      }

      // ---- 1. Reverse the original (dated on the original voucher's date).
      const originalDomain = VoucherMapper.toDomain(originalOrm);
      const reversalId = crypto.randomUUID();
      const reversalNumber = await this.allocateSequenceNumber(
        qr,
        tenantId,
        companyId,
        originalDomain.voucherType,
        'REVERSAL',
        originalDomain.financialYearId,
      );
      const reversalDomain = originalDomain.createReversal(reversalId, reversalNumber);
      reversalDomain.post();

      originalOrm.status = VoucherStatus.REVERSED;
      await qr.manager.save(VoucherOrmEntity, originalOrm);

      const reversalOrm = VoucherMapper.toOrm(reversalDomain);
      reversalOrm.voucherDate = originalDate;
      reversalOrm.createdBy = userId;
      await qr.manager.save(VoucherOrmEntity, reversalOrm);
      await qr.manager.save(JournalEntryOrmEntity, reversalOrm.entries);

      // ---- 2. Post the corrected voucher (same type).
      const newId = crypto.randomUUID();
      const newNumber = await this.allocateSequenceNumber(
        qr,
        tenantId,
        companyId,
        originalDomain.voucherType,
        'DEFAULT',
        fy.id,
      );
      const newDomain = new Voucher({
        id: newId,
        tenantId,
        companyId,
        branchId,
        financialYearId: fy.id,
        voucherType: originalDomain.voucherType,
        voucherNumber: newNumber,
        voucherDate: new Date(dto.voucherDate),
        status: VoucherStatus.DRAFT,
        narration: dto.narration,
      });
      let lineIndex = 1;
      for (const entry of dto.entries) {
        newDomain.addEntry(
          new JournalEntry({
            voucherId: newId,
            ledgerId: entry.ledgerId,
            entryType: entry.entryType,
            amount: new Money(entry.amount),
            narration: entry.narration,
            lineIndex: lineIndex++,
          }),
        );
      }
      newDomain.post();

      const newOrm = VoucherMapper.toOrm(newDomain);
      newOrm.createdBy = userId;
      newOrm.amendedFromId = voucherId;
      await qr.manager.save(VoucherOrmEntity, newOrm);
      await qr.manager.save(JournalEntryOrmEntity, newOrm.entries);

      // ---- 3. Move everything that referenced the old voucher onto the new one.
      const importRows = await qr.query(
        `UPDATE import_rows SET generated_voucher_id = $1 WHERE generated_voucher_id = $2 AND tenant_id = $3 RETURNING id`,
        [newId, voucherId, tenantId],
      );
      const tickets = await qr.query(
        `UPDATE sales_discovery_tickets SET generated_voucher_id = $1 WHERE generated_voucher_id = $2 AND tenant_id = $3 RETURNING id`,
        [newId, voucherId, tenantId],
      );

      // Bank matches stay only if the money legs (bank/cash ledger lines) are unchanged.
      const moneyKey = (rows: { ledgerId: string; entryType: string; amount: any }[], bankIds: Set<string>) =>
        rows
          .filter((r) => bankIds.has(r.ledgerId))
          .map((r) => `${r.ledgerId}|${r.entryType}|${new Money(String(r.amount)).toFixed4()}`)
          .sort()
          .join(',');
      const bankRows = await qr.query(
        `SELECT id FROM ledgers WHERE tenant_id = $1 AND company_id = $2 AND is_bank_or_cash = true AND id = ANY($3::uuid[])`,
        [tenantId, companyId, [...new Set([...originalOrm.entries.map((e) => e.ledgerId), ...ledgerIds])]],
      );
      const bankIds = new Set<string>(bankRows.map((r: any) => r.id));
      const sameMoney =
        moneyKey(originalOrm.entries.map((e) => ({ ledgerId: e.ledgerId, entryType: e.entryType, amount: e.amount })), bankIds) ===
        moneyKey(dto.entries, bankIds);

      let bankKept = 0;
      let bankReleased = 0;
      const matches = await qr.query(
        `SELECT id, transaction_id AS "transactionId" FROM bank_reconciliation_items WHERE voucher_id = $1 AND tenant_id = $2`,
        [voucherId, tenantId],
      );
      if (matches.length) {
        if (sameMoney) {
          await qr.query(`UPDATE bank_reconciliation_items SET voucher_id = $1 WHERE voucher_id = $2 AND tenant_id = $3`, [
            newId,
            voucherId,
            tenantId,
          ]);
          bankKept = matches.length;
        } else {
          const txnIds = matches.map((m: any) => m.transactionId);
          await qr.query(`DELETE FROM bank_reconciliation_items WHERE voucher_id = $1 AND tenant_id = $2`, [voucherId, tenantId]);
          await qr.query(`UPDATE bank_transactions SET match_status = 'UNMATCHED' WHERE id = ANY($1::uuid[]) AND tenant_id = $2`, [
            txnIds,
            tenantId,
          ]);
          bankReleased = matches.length;
        }
      }

      const [tally] = await qr.query(
        `SELECT COUNT(*)::int AS n FROM tally_posting_logs WHERE voucher_id = $1 AND tenant_id = $2`,
        [voucherId, tenantId],
      );

      // ---- 4. Outbox + audit.
      const beforeSnapshot = {
        voucherNumber: originalOrm.voucherNumber,
        voucherDate: originalDate,
        narration: originalOrm.narration,
        totalAmount: originalOrm.totalAmount.toString(),
        entries: originalOrm.entries.map((e) => ({ ledgerId: e.ledgerId, entryType: e.entryType, amount: e.amount.toString(), narration: e.narration })),
      };
      const afterSnapshot = {
        voucherId: newId,
        voucherNumber: newNumber,
        voucherDate: dto.voucherDate,
        narration: dto.narration ?? null,
        totalAmount: newDomain.getTotalDebit().toFixed4(),
        entries: dto.entries,
        reversalVoucherId: reversalId,
        amendedFromId: voucherId,
      };

      const outbox = new OutboxOrmEntity();
      outbox.tenantId = tenantId;
      outbox.aggregateType = 'VOUCHER';
      outbox.aggregateId = newId;
      outbox.eventType = 'VOUCHER_AMENDED';
      outbox.payload = { companyId, originalVoucherId: voucherId, reversalVoucherId: reversalId, newVoucherId: newId, voucherType: originalDomain.voucherType };
      outbox.status = OutboxStatus.PENDING;
      await qr.manager.save(OutboxOrmEntity, outbox);

      const audit = new AuditLogOrmEntity();
      audit.tenantId = tenantId;
      audit.companyId = companyId;
      audit.actorId = userId;
      audit.entityType = 'VOUCHER';
      audit.entityId = voucherId;
      audit.action = 'AMEND';
      audit.payloadBefore = beforeSnapshot;
      audit.payloadAfter = afterSnapshot;
      audit.recordHash = crypto
        .createHash('sha256')
        .update(JSON.stringify({ beforeSnapshot, afterSnapshot }) + Date.now().toString())
        .digest('hex');
      await qr.manager.save(AuditLogOrmEntity, audit);

      return {
        voucher: newDomain,
        reversal: reversalDomain,
        original: { id: voucherId, voucherNumber: originalOrm.voucherNumber },
        impact: {
          reportsRecomputed: true as const,
          importRowsRelinked: importRows.length,
          discoveryTicketsRelinked: tickets.length,
          bankMatchesKept: bankKept,
          bankMatchesReleased: bankReleased,
          tallyPostingsToResync: tally?.n ?? 0,
        },
      };
    });
  }

  async listVouchers(
    tenantId: string,
    companyId: string,
    filters?: {
      voucherType?: string;
      status?: string;
      fromDate?: string;
      toDate?: string;
      limit?: number;
    },
  ): Promise<any[]> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const idQb = qr.manager
        .getRepository(VoucherOrmEntity)
        .createQueryBuilder('v')
        .select('v.id', 'id')
        .where('v.tenant_id = :tenantId', { tenantId })
        .andWhere('v.company_id = :companyId', { companyId })
        .orderBy('v.voucher_date', 'DESC')
        .addOrderBy('v.created_at', 'DESC')
        .limit(filters?.limit || 100);

      if (filters?.voucherType) {
        idQb.andWhere('v.voucher_type = :vType', { vType: filters.voucherType });
      }
      if (filters?.status) {
        idQb.andWhere('v.status = :status', { status: filters.status });
      }
      if (filters?.fromDate) {
        idQb.andWhere('v.voucher_date >= :fromDate', { fromDate: filters.fromDate });
      }
      if (filters?.toDate) {
        idQb.andWhere('v.voucher_date <= :toDate', { toDate: filters.toDate });
      }

      const idRows = await idQb.getRawMany();
      const ids = idRows.map((r) => r.id);
      if (ids.length === 0) return [];

      const vouchers = await qr.manager
        .getRepository(VoucherOrmEntity)
        .createQueryBuilder('v')
        .leftJoinAndSelect('v.entries', 'entries')
        .leftJoinAndSelect('entries.ledger', 'ledger')
        .where('v.id IN (:...ids)', { ids })
        .orderBy('v.voucher_date', 'DESC')
        .addOrderBy('v.created_at', 'DESC')
        .getMany();

      const links = await this.loadLinks(qr, tenantId, ids);

      return vouchers.map((v) => ({
        id: v.id,
        voucherType: v.voucherType,
        voucherNumber: v.voucherNumber,
        voucherDate: v.voucherDate,
        status: v.status,
        totalAmount: Number(v.totalAmount),
        narration: v.narration,
        reversalOfId: v.reversalOfId,
        amendedFromId: v.amendedFromId ?? null,
        linkedInvoice: links.invoices.get(v.id) ?? null,
        ...this.editability(v, links.invoices.get(v.id), links.settlements.get(v.id)),
        entries: (v.entries || []).map((e) => ({
          id: e.id,
          ledgerId: e.ledgerId,
          ledgerName: e.ledger?.name,
          ledgerCode: e.ledger?.code,
          ledger: e.ledger ? { id: e.ledger.id, name: e.ledger.name, code: e.ledger.code } : undefined,
          entryType: e.entryType,
          amount: Number(e.amount),
        })),
      }));
    });
  }

  async getVoucherById(tenantId: string, companyId: string, voucherId: string): Promise<any> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const v = await qr.manager.findOne(VoucherOrmEntity, {
        where: { id: voucherId, tenantId, companyId },
        relations: ['entries', 'entries.ledger', 'entries.ledger.group', 'branch', 'financialYear'],
      });

      if (!v) {
        throw new NotFoundException(`Voucher ${voucherId} not found.`);
      }

      const links = await this.loadLinks(qr, tenantId, [v.id]);
      const invoice = links.invoices.get(v.id);
      const settlement = links.settlements.get(v.id);
      const notes = links.notes.get(v.id) ?? [];

      const [reversedBy] = await qr.query(
        `SELECT id, voucher_number AS "voucherNumber" FROM vouchers WHERE reversal_of_id = $1 AND tenant_id = $2 LIMIT 1`,
        [v.id, tenantId],
      );
      const [amendedTo] = await qr.query(
        `SELECT id, voucher_number AS "voucherNumber" FROM vouchers WHERE amended_from_id = $1 AND tenant_id = $2 LIMIT 1`,
        [v.id, tenantId],
      );
      const related = async (id?: string | null) =>
        id
          ? (
              await qr.query(
                `SELECT id, voucher_number AS "voucherNumber" FROM vouchers WHERE id = $1 AND tenant_id = $2`,
                [id, tenantId],
              )
            )[0] ?? null
          : null;
      const reversalOf = await related(v.reversalOfId);
      const amendedFrom = await related(v.amendedFromId);

      const [creator] = v.createdBy
        ? await qr.query(
            `SELECT first_name AS "firstName", last_name AS "lastName" FROM users WHERE id = $1 AND tenant_id = $2`,
            [v.createdBy, tenantId],
          )
        : [];
      const [recon] = await qr.query(
        `SELECT COUNT(*)::int AS n FROM bank_reconciliation_items WHERE voucher_id = $1 AND tenant_id = $2`,
        [v.id, tenantId],
      );
      const [imp] = await qr.query(
        `SELECT batch_id AS "batchId" FROM import_rows WHERE generated_voucher_id = $1 AND tenant_id = $2 LIMIT 1`,
        [v.id, tenantId],
      );

      return {
        id: v.id,
        companyId: v.companyId,
        voucherType: v.voucherType,
        voucherNumber: v.voucherNumber,
        voucherDate: v.voucherDate,
        status: v.status,
        totalAmount: Number(v.totalAmount),
        narration: v.narration,
        branchId: v.branchId,
        financialYearId: v.financialYearId,
        branch: v.branch
          ? { id: v.branch.id, name: v.branch.branchName, gstin: v.branch.gstin ?? null, stateCode: v.branch.stateCode, addressLine1: v.branch.addressLine1 ?? null, pincode: v.branch.pincode ?? null }
          : null,
        financialYear: v.financialYear ? { id: v.financialYear.id, name: v.financialYear.name } : null,
        reversalOfId: v.reversalOfId,
        reversalOf,
        reversedBy: reversedBy ?? null,
        amendedFrom,
        amendedTo: amendedTo ?? null,
        createdAt: v.createdAt,
        createdByName: creator ? `${creator.firstName} ${creator.lastName}`.trim() : null,
        linkedInvoice: invoice ?? null,
        // Active credit / debit notes raised against this voucher.
        linkedNotes: notes,
        importBatchId: imp?.batchId ?? null,
        reconciledCount: recon?.n ?? 0,
        ...this.editability(v, invoice, settlement, notes),
        entries: [...v.entries]
          .sort((a, b) => a.lineIndex - b.lineIndex)
          .map((e) => ({
            id: e.id,
            ledgerId: e.ledgerId,
            ledgerName: e.ledger?.name,
            ledgerCode: e.ledger?.code,
            ledger: e.ledger
              ? {
                  id: e.ledger.id,
                  code: e.ledger.code,
                  name: e.ledger.name,
                  groupName: e.ledger.group?.name ?? null,
                  groupNature: e.ledger.group?.nature ?? null,
                  groupSystemKey: e.ledger.group?.systemKey ?? null,
                  isBankOrCash: e.ledger.isBankOrCash,
                  gstTaxType: e.ledger.gstTaxType ?? null,
                }
              : undefined,
            entryType: e.entryType,
            amount: Number(e.amount),
            narration: e.narration ?? null,
            lineIndex: e.lineIndex,
          })),
      };
    });
  }

  /** Invoices / gateway settlements that own a voucher; they decide whether it can be edited here. */
  private async loadLinks(qr: QueryRunner, tenantId: string, ids: string[]) {
    const invoices = new Map<string, { id: string; invoiceNumber: string; documentType: string }>();
    const settlements = new Map<string, { settlementId: string }>();
    const notes = new Map<string, { id: string; invoiceNumber: string; documentType: string }[]>();
    if (ids.length === 0) return { invoices, settlements, notes };
    const inv = await qr.query(
      `SELECT id, voucher_id AS "voucherId", invoice_number AS "invoiceNumber", document_type AS "documentType"
         FROM invoices WHERE tenant_id = $1 AND voucher_id = ANY($2::uuid[])`,
      [tenantId, ids],
    );
    for (const r of inv) invoices.set(r.voucherId, { id: r.id, invoiceNumber: r.invoiceNumber, documentType: r.documentType });
    const gs = await qr.query(
      `SELECT voucher_id AS "voucherId", settlement_id AS "settlementId"
         FROM gateway_settlements WHERE tenant_id = $1 AND voucher_id = ANY($2::uuid[])`,
      [tenantId, ids],
    );
    for (const r of gs) settlements.set(r.voucherId, { settlementId: r.settlementId });
    const nt = await qr.query(
      `SELECT id, original_voucher_id AS "voucherId", invoice_number AS "invoiceNumber", document_type AS "documentType"
         FROM invoices
        WHERE tenant_id = $1 AND original_voucher_id = ANY($2::uuid[]) AND status <> 'CANCELLED'
        ORDER BY invoice_date, invoice_number`,
      [tenantId, ids],
    );
    for (const r of nt) {
      const list = notes.get(r.voucherId) ?? [];
      list.push({ id: r.id, invoiceNumber: r.invoiceNumber, documentType: r.documentType });
      notes.set(r.voucherId, list);
    }
    return { invoices, settlements, notes };
  }

  /**
   * Single source of truth for what the UI may offer on a voucher. Posted
   * vouchers are immutable, so "edit" means amend (reverse + repost); documents
   * that own their voucher must be changed from the document instead.
   */
  private editability(
    v: { status: VoucherStatus; reversalOfId?: string | null },
    invoice?: { invoiceNumber: string; documentType?: string } | null,
    settlement?: { settlementId: string } | null,
    notes?: { invoiceNumber: string }[] | null,
  ): { canEdit: boolean; canReverse: boolean; lockedReason: string | null } {
    const canReverse = v.status === VoucherStatus.POSTED && !v.reversalOfId && !(notes && notes.length);
    let lockedReason: string | null = null;
    if (v.status === VoucherStatus.REVERSED) lockedReason = 'This voucher has been reversed and can no longer be changed.';
    else if (v.status !== VoucherStatus.POSTED) lockedReason = 'Only posted vouchers can be edited.';
    else if (v.reversalOfId) lockedReason = 'This is a reversal entry; it is part of the audit trail and cannot be edited.';
    else if (invoice && (invoice.documentType === 'CREDIT_NOTE' || invoice.documentType === 'DEBIT_NOTE'))
      lockedReason = `This voucher was generated by ${invoice.documentType === 'CREDIT_NOTE' ? 'credit' : 'debit'} note ${invoice.invoiceNumber}. Cancel the note instead so both stay in step.`;
    else if (invoice) lockedReason = `This voucher was generated by invoice ${invoice.invoiceNumber}. Edit or cancel the invoice instead so both stay in step.`;
    else if (notes && notes.length)
      lockedReason = `${notes.map((n) => n.invoiceNumber).join(', ')} ${notes.length === 1 ? 'adjusts' : 'adjust'} this voucher. Cancel ${notes.length === 1 ? 'that note' : 'those notes'} first.`;
    else if (settlement) lockedReason = `This voucher belongs to payment-gateway settlement ${settlement.settlementId}. Change the settlement instead.`;
    return { canEdit: lockedReason === null, canReverse, lockedReason };
  }

  private async allocateSequenceNumber(
    qr: QueryRunner,
    tenantId: string,
    companyId: string,
    voucherType: VoucherType,
    series: string,
    financialYearId: string,
  ): Promise<string> {
    // Pessimistic write lock: SELECT FOR UPDATE
    let seq = await qr.manager
      .createQueryBuilder(VoucherSequenceOrmEntity, 'seq')
      .setLock('pessimistic_write')
      .where('seq.companyId = :companyId', { companyId })
      .andWhere('seq.voucherType = :voucherType', { voucherType })
      .andWhere('seq.series = :series', { series })
      .andWhere('seq.financialYearId = :financialYearId', { financialYearId })
      .getOne();

    if (!seq) {
      seq = new VoucherSequenceOrmEntity();
      seq.tenantId = tenantId;
      seq.companyId = companyId;
      seq.voucherType = voucherType;
      seq.series = series;
      seq.financialYearId = financialYearId;
      seq.lastSequence = 0;
      seq.prefix = `${voucherType.substring(0, 3)}/`;
      seq.padding = 4;
      await qr.manager.save(VoucherSequenceOrmEntity, seq);
    }

    seq.lastSequence = Number(seq.lastSequence) + 1;
    await qr.manager.save(VoucherSequenceOrmEntity, seq);

    const paddedNum = String(seq.lastSequence).padStart(seq.padding, '0');
    return `${seq.prefix}${paddedNum}${seq.suffix}`;
  }

  /**
   * Read-only preview of the next voucher number that would be allocated for this type/series/FY.
   */
  async previewSequenceNumber(
    tenantId: string,
    companyId: string,
    voucherType: VoucherType,
    series: string,
    financialYearId: string,
  ): Promise<string> {
    return this.uow.executeInTransaction(async (qr) => {
      const seq = await qr.manager
        .createQueryBuilder(VoucherSequenceOrmEntity, 'seq')
        .where('seq.tenantId = :tenantId', { tenantId })
        .andWhere('seq.companyId = :companyId', { companyId })
        .andWhere('seq.voucherType = :voucherType', { voucherType })
        .andWhere('seq.series = :series', { series })
        .andWhere('seq.financialYearId = :financialYearId', { financialYearId })
        .getOne();

      const nextNum = seq ? Number(seq.lastSequence) + 1 : 1;
      const prefix = seq ? seq.prefix : `${voucherType.substring(0, 3)}/`;
      const padding = seq ? seq.padding : 4;
      const suffix = seq ? seq.suffix : '';
      return `${prefix}${String(nextNum).padStart(padding, '0')}${suffix}`;
    });
  }

  /**
   * Checks whether a voucher number is already taken for the company/financial year.
   */
  async isVoucherNumberTaken(
    tenantId: string,
    companyId: string,
    voucherNumber: string,
    financialYearId?: string,
  ): Promise<boolean> {
    const trimmed = voucherNumber.trim();
    if (!trimmed) return false;
    return this.uow.executeInTransaction(async (qr) => {
      const qb = qr.manager
        .createQueryBuilder(VoucherOrmEntity, 'v')
        .where('v.tenantId = :tenantId', { tenantId })
        .andWhere('v.companyId = :companyId', { companyId })
        .andWhere('LOWER(v.voucherNumber) = LOWER(:num)', { num: trimmed });
      if (financialYearId) {
        qb.andWhere('v.financialYearId = :financialYearId', { financialYearId });
      }
      const existing = await qb.getOne();
      return Boolean(existing);
    });
  }
}
