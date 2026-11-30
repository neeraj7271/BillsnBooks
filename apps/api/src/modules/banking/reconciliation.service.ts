import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { QueryRunner } from 'typeorm';
import { UnitOfWorkService } from '../../infrastructure/persistence/unit-of-work/unit-of-work.service';
import { BankAccountOrmEntity } from '../../infrastructure/persistence/entities/bank-account.orm-entity';
import { BankTransactionOrmEntity } from '../../infrastructure/persistence/entities/bank-transaction.orm-entity';
import { BankReconciliationItemOrmEntity } from '../../infrastructure/persistence/entities/bank-reconciliation-item.orm-entity';
import { VoucherOrmEntity } from '../../infrastructure/persistence/entities/voucher.orm-entity';
import { JournalEntryOrmEntity } from '../../infrastructure/persistence/entities/journal-entry.orm-entity';

export interface BRSStatementSummary {
  bankAccountId: string;
  bankName: string;
  accountNumberMasked: string;
  currency: string;
  asOfDate: string;
  bankStatementBalance: number;
  bookLedgerBalance: number;
  /** Book balance adjusted for all unreconciled items; should equal bankStatementBalance. */
  expectedBankBalance: number;
  unreconciledBankCredits: number;
  unreconciledBankDebits: number;
  unreconciledBookCredits: number;
  unreconciledBookDebits: number;
  /** Unexplained difference: bankStatementBalance - expectedBankBalance. */
  netVariance: number;
  isBalanced: boolean;
  totalTransactionsCount: number;
  matchedTransactionsCount: number;
  unmatchedTransactionsCount: number;
}

export interface MatchCandidate {
  voucherId: string;
  voucherNumber: string;
  voucherDate: string;
  voucherType: string;
  amount: number;
  narration: string | null;
  confidenceScore: number;
  matchReasons: string[];
}

@Injectable()
export class ReconciliationService {
  constructor(private readonly uow: UnitOfWorkService) {}

  /**
   * Bank Reconciliation Statement as at a date.
   *
   *   Balance as per books (bank ledger, posted vouchers only)
   *   + cheques issued / payments not yet debited by the bank   (book credits not matched)
   *   - deposits not yet credited by the bank                   (book debits not matched)
   *   + bank credits not yet recorded in the books              (unmatched statement credits)
   *   - bank debits not yet recorded in the books               (unmatched statement debits)
   *   = expected balance as per bank statement
   *
   * The statement balances when the expected balance equals the actual
   * statement balance; any remainder is an unexplained difference.
   */
  async calculateBRS(tenantId: string, bankAccountId: string, asOfDateStr?: string): Promise<BRSStatementSummary> {
    const asOfDate = asOfDateStr || new Date().toISOString().split('T')[0];
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      // Bind RLS to the (trusted) tenant; also used by public share-link exports.
      await qr.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]).catch(() => undefined);
      const bankAccount = await qr.manager.findOne(BankAccountOrmEntity, {
        where: { id: bankAccountId, tenantId },
      });
      if (!bankAccount) {
        throw new NotFoundException(`Bank account ${bankAccountId} not found.`);
      }

      // --- Bank side (statement lines up to asOfDate) ---
      const txns: any[] = await qr.query(
        `SELECT id, debit_amount AS "debit", credit_amount AS "credit", balance_after AS "balanceAfter",
                match_status AS "matchStatus"
           FROM bank_transactions
          WHERE tenant_id = $1 AND bank_account_id = $2 AND transaction_date <= $3::date
          ORDER BY transaction_date ASC, created_at ASC`,
        [tenantId, bankAccountId, asOfDate],
      );
      const latest = txns[txns.length - 1];
      const bankStatementBalance = latest ? Number(latest.balanceAfter) || 0 : Number(bankAccount.openingBalance) || 0;

      let unreconciledBankCredits = 0;
      let unreconciledBankDebits = 0;
      let matchedCount = 0;
      for (const t of txns) {
        if (t.matchStatus === 'MATCHED') {
          matchedCount++;
        } else {
          unreconciledBankCredits += Number(t.credit) || 0;
          unreconciledBankDebits += Number(t.debit) || 0;
        }
      }

      // --- Book side (bank ledger, booked vouchers up to asOfDate) ---
      let bookLedgerBalance = 0;
      let unreconciledBookDebits = 0;
      let unreconciledBookCredits = 0;
      if (bankAccount.ledgerId) {
        const [ledger] = await qr.query(`SELECT opening_balance AS "opening" FROM ledgers WHERE id = $1 AND tenant_id = $2`, [
          bankAccount.ledgerId,
          tenantId,
        ]);
        const lines: any[] = await qr.query(
          `SELECT je.entry_type AS "entryType", je.amount,
                  EXISTS (
                    SELECT 1 FROM bank_reconciliation_items bri
                      JOIN bank_transactions bt ON bt.id = bri.transaction_id
                     WHERE bri.voucher_id = je.voucher_id AND bt.bank_account_id = $3
                       AND bt.transaction_date <= $4::date
                  ) AS "reconciled"
             FROM journal_entries je
             JOIN vouchers v ON v.id = je.voucher_id
            WHERE je.tenant_id = $1 AND je.ledger_id = $2
              AND v.status IN ('POSTED','REVERSED') AND v.voucher_date <= $4::date`,
          [tenantId, bankAccount.ledgerId, bankAccountId, asOfDate],
        );
        bookLedgerBalance = Number(ledger?.opening) || 0; // bank ledger is an asset: debit-positive
        for (const l of lines) {
          const amt = Number(l.amount) || 0;
          const isDebit = l.entryType === 'DEBIT';
          bookLedgerBalance += isDebit ? amt : -amt;
          if (!l.reconciled) {
            if (isDebit) unreconciledBookDebits += amt;
            else unreconciledBookCredits += amt;
          }
        }
      }

      const round = (n: number) => Math.round(n * 100) / 100;
      const expectedBankBalance =
        bookLedgerBalance + unreconciledBookCredits - unreconciledBookDebits + unreconciledBankCredits - unreconciledBankDebits;
      const netVariance = round(bankStatementBalance - expectedBankBalance);

      const rawAccNum = bankAccount.accountNumberEncrypted || 'XXXX';
      const masked = rawAccNum.length > 4 ? `•••• ${rawAccNum.slice(-4)}` : rawAccNum;

      return {
        bankAccountId: bankAccount.id,
        bankName: bankAccount.bankName,
        accountNumberMasked: masked,
        currency: bankAccount.currency,
        asOfDate,
        bankStatementBalance: round(bankStatementBalance),
        bookLedgerBalance: round(bookLedgerBalance),
        unreconciledBankCredits: round(unreconciledBankCredits),
        unreconciledBankDebits: round(unreconciledBankDebits),
        unreconciledBookCredits: round(unreconciledBookCredits),
        unreconciledBookDebits: round(unreconciledBookDebits),
        expectedBankBalance: round(expectedBankBalance),
        netVariance,
        isBalanced: Math.abs(netVariance) < 0.01,
        totalTransactionsCount: txns.length,
        matchedTransactionsCount: matchedCount,
        unmatchedTransactionsCount: txns.length - matchedCount,
      };
    });
  }

  async getMatchSuggestions(
    tenantId: string,
    transactionId: string,
  ): Promise<MatchCandidate[]> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const txn = await qr.manager.findOne(BankTransactionOrmEntity, {
        where: { id: transactionId, tenantId },
        relations: ['bankAccount'],
      });

      if (!txn) {
        throw new NotFoundException(`Transaction ${transactionId} not found.`);
      }

      const companyId = txn.bankAccount.companyId;
      const txnAmount = Number(txn.creditAmount) > 0 ? Number(txn.creditAmount) : Number(txn.debitAmount);

      const matchedItems = await qr.manager.find(BankReconciliationItemOrmEntity, {
        where: { tenantId },
        select: ['voucherId'],
      });
      const matchedVoucherIds = new Set(matchedItems.map((m: BankReconciliationItemOrmEntity) => m.voucherId));

      const vouchers = await qr.manager.find(VoucherOrmEntity, {
        where: { companyId, tenantId },
        relations: ['entries', 'entries.ledger'],
        order: { voucherDate: 'DESC' },
        take: 50,
      });

      const suggestions: MatchCandidate[] = [];
      const txnDateMs = new Date(txn.transactionDate).getTime();

      for (const v of vouchers) {
        if (matchedVoucherIds.has(v.id)) continue;

        const vAmount = Number(v.totalAmount);
        const vDateMs = new Date(v.voucherDate).getTime();
        const dayDiff = Math.abs(txnDateMs - vDateMs) / (1000 * 60 * 60 * 24);

        let score = 0;
        const reasons: string[] = [];

        const amountDiff = Math.abs(txnAmount - vAmount);
        if (amountDiff < 0.01) {
          score += 50;
          reasons.push('Exact amount match');
        } else if (amountDiff / txnAmount < 0.05) {
          score += 20;
          reasons.push('Approximate amount match (within 5%)');
        }

        if (
          txn.referenceNumber &&
          ((v.narration && v.narration.includes(txn.referenceNumber)) ||
            v.voucherNumber.includes(txn.referenceNumber))
        ) {
          score += 40;
          reasons.push(`Reference/UTR match (${txn.referenceNumber})`);
        }

        if (txn.extractedPartyName) {
          const partyNormalized = txn.extractedPartyName.toLowerCase();
          const hasPartyLedger = v.entries.some((e: JournalEntryOrmEntity) =>
            e.ledger?.name.toLowerCase().includes(partyNormalized),
          );
          const inNarration = v.narration && v.narration.toLowerCase().includes(partyNormalized);

          if (hasPartyLedger || inNarration) {
            score += 30;
            reasons.push(`Party name match (${txn.extractedPartyName})`);
          }
        }

        if (dayDiff <= 3) {
          score += 15;
          reasons.push('Within 3 days');
        } else if (dayDiff <= 10) {
          score += 10;
          reasons.push('Within 10 days');
        }

        if (score >= 40) {
          suggestions.push({
            voucherId: v.id,
            voucherNumber: v.voucherNumber,
            voucherDate: v.voucherDate,
            voucherType: v.voucherType,
            amount: vAmount,
            narration: v.narration ?? null,
            confidenceScore: Math.min(score, 100),
            matchReasons: reasons,
          });
        }
      }

      return suggestions.sort((a, b) => b.confidenceScore - a.confidenceScore);
    });
  }

  async matchTransaction(
    tenantId: string,
    transactionId: string,
    voucherId: string,
    userId?: string,
  ): Promise<BankReconciliationItemOrmEntity> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const txn = await qr.manager.findOne(BankTransactionOrmEntity, { where: { id: transactionId, tenantId } });
      if (!txn) {
        throw new NotFoundException(`Transaction ${transactionId} not found.`);
      }

      const voucher = await qr.manager.findOne(VoucherOrmEntity, { where: { id: voucherId, tenantId } });
      if (!voucher) {
        throw new NotFoundException(`Voucher ${voucherId} not found.`);
      }

      const existing = await qr.manager.findOne(BankReconciliationItemOrmEntity, { where: { transactionId, tenantId } });
      if (existing) {
        throw new BadRequestException('Transaction is already reconciled.');
      }

      const allocatedAmount = Number(txn.creditAmount) > 0 ? Number(txn.creditAmount) : Number(txn.debitAmount);

      const reconItem = qr.manager.create(BankReconciliationItemOrmEntity, {
        tenantId,
        transactionId,
        voucherId,
        matchType: 'EXACT_1_TO_1',
        allocatedAmount,
        matchedBy: userId || null,
        matchedAt: new Date(),
      });

      const saved = await qr.manager.save(BankReconciliationItemOrmEntity, reconItem);

      txn.matchStatus = 'MATCHED';
      await qr.manager.save(BankTransactionOrmEntity, txn);

      return saved;
    });
  }

  async unmatchTransaction(tenantId: string, transactionId: string): Promise<void> {
    return this.uow.executeInTransaction(async (qr: QueryRunner) => {
      const txn = await qr.manager.findOne(BankTransactionOrmEntity, { where: { id: transactionId, tenantId } });
      if (!txn) {
        throw new NotFoundException(`Transaction ${transactionId} not found.`);
      }

      await qr.manager.delete(BankReconciliationItemOrmEntity, { transactionId, tenantId });

      txn.matchStatus = 'UNMATCHED';
      await qr.manager.save(BankTransactionOrmEntity, txn);
    });
  }
}
