import {
  allocateOutstandingFifo,
  classifyLedger,
  daysBetween,
  fyStartOf,
  GroupIndex,
  openingAsDebit,
  toIsoDate,
} from '../src/modules/reports/report-helpers';

describe('report helpers', () => {
  it('normalises pg DATE values (parsed as local-midnight Date objects) to ISO strings', () => {
    expect(toIsoDate(new Date(2026, 4, 10))).toBe('2026-05-10');
    expect(toIsoDate('2026-05-10')).toBe('2026-05-10');
    // The original bug: a Date compared with a string is always false.
    expect(new Date(2026, 4, 10) < ('2026-04-01' as any)).toBe(false);
    expect(toIsoDate(new Date(2026, 4, 10)) < '2026-04-01').toBe(false);
    expect(toIsoDate(new Date(2026, 2, 10)) < '2026-04-01').toBe(true);
  });

  it('derives the Indian financial year start', () => {
    expect(fyStartOf('2026-03-31')).toBe('2025-04-01');
    expect(fyStartOf('2026-04-01')).toBe('2026-04-01');
    expect(fyStartOf('2026-11-30')).toBe('2026-04-01');
  });

  it('counts days between ISO dates', () => {
    expect(daysBetween('2026-08-01', '2026-10-31')).toBe(91);
    expect(daysBetween('2026-10-31', '2026-10-31')).toBe(0);
  });

  it('allocates an outstanding balance to the newest documents first (FIFO settlement)', () => {
    const docs = [
      { id: 'old', date: '2026-01-01', amount: 100 },
      { id: 'mid', date: '2026-02-01', amount: 100 },
      { id: 'new', date: '2026-03-01', amount: 100 },
    ];
    const out = allocateOutstandingFifo(docs, 150);
    expect(out.map((d) => [d.id, d.outstanding])).toEqual([
      ['old', 0],
      ['mid', 50],
      ['new', 100],
    ]);
    expect(allocateOutstandingFifo(docs, -20).every((d) => d.outstanding === 0)).toBe(true);
    expect(allocateOutstandingFifo(docs, 999).reduce((s, d) => s + d.outstanding, 0)).toBe(300);
  });

  describe('classifyLedger', () => {
    const groups: GroupIndex = new Map([
      ['g-bank', { id: 'g-bank', name: 'Bank Accounts', nature: 'ASSET', keys: new Set(['GRP_BANK_ACCOUNTS', 'GRP_CURRENT_ASSETS']), names: new Set(['bank accounts']), affectsGrossProfit: false }],
      ['g-indirect', { id: 'g-indirect', name: 'Indirect Expenses', nature: 'EXPENSE', keys: new Set(['GRP_INDIRECT_EXPENSES']), names: new Set(['indirect expenses']), affectsGrossProfit: false }],
      ['g-direct', { id: 'g-direct', name: 'Direct Expenses', nature: 'EXPENSE', keys: new Set(['GRP_DIRECT_EXPENSES']), names: new Set(['direct expenses']), affectsGrossProfit: true }],
      ['g-cred', { id: 'g-cred', name: 'Sundry Creditors', nature: 'LIABILITY', keys: new Set(['GRP_SUNDRY_CREDITORS']), names: new Set(['sundry creditors']), affectsGrossProfit: false }],
      ['g-tally', { id: 'g-tally', name: 'Cash-in-Hand', nature: 'ASSET', keys: new Set(), names: new Set(['cash-in-hand']), affectsGrossProfit: false }],
    ]);
    const ledger = (groupId: string, name: string, extra: any = {}) => ({
      id: name, code: name, name, groupId, openingBalance: 0, isBankOrCash: false, isActive: true, ...extra,
    });

    it('does not treat "Bank Charges" (an expense) as a bank account', () => {
      const k = classifyLedger(ledger('g-indirect', 'Bank Charges & Commission'), groups);
      expect(k.isBank).toBe(false);
      expect(k.isExpense).toBe(true);
    });

    it('classifies by group, not by ledger name', () => {
      expect(classifyLedger(ledger('g-bank', 'HDFC Current A/c'), groups).isBank).toBe(true);
      expect(classifyLedger(ledger('g-cred', 'Acme Supplies'), groups).isCreditor).toBe(true);
      expect(classifyLedger(ledger('g-tally', 'Petty Cash'), groups).isCash).toBe(true); // Tally-imported group, no system key
    });

    it('uses affectsGrossProfit for direct vs indirect ("Indirect" contains "direct")', () => {
      expect(classifyLedger(ledger('g-indirect', 'Office Rent'), groups).isDirect).toBe(false);
      expect(classifyLedger(ledger('g-direct', 'Freight Inward'), groups).isDirect).toBe(true);
    });

    it('expresses opening balances debit-positive', () => {
      const cred = ledger('g-cred', 'Vendor', { openingBalance: 500 });
      expect(openingAsDebit(cred, classifyLedger(cred, groups))).toBe(-500);
      const bank = ledger('g-bank', 'Bank', { openingBalance: 500 });
      expect(openingAsDebit(bank, classifyLedger(bank, groups))).toBe(500);
    });
  });
});
