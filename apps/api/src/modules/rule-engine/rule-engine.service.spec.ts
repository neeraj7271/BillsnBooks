import { RuleEngineService } from './rule-engine.service';
import { extractBankNarrationDetails } from './extractors/bank-narration.extractor';
import { MappingRuleOrmEntity } from '../../infrastructure/persistence/entities/mapping-rule.orm-entity';

describe('RuleEngineService & BankNarrationExtractor', () => {
  const service = new RuleEngineService({} as any);

  const ledgers = [
    { id: 'led-tcs', name: 'Tata Consultancy Services Ltd' },
    { id: 'led-zoho', name: 'Zoho Corporation Pvt Ltd' },
    { id: 'led-mahindra', name: 'Mahindra Logistics Ltd' },
    { id: 'led-sec-dep', name: 'Security Deposit - Office Premises' },
    { id: 'led-bank-chg', name: 'Bank Charges' },
    { id: 'led-int', name: 'Interest Received' },
    { id: 'led-cash', name: 'Cash in Hand' },
    { id: 'led-salary', name: 'Salaries & Wages' },
    { id: 'led-cloud', name: 'Cloud Hosting Expenses' },
  ];

  describe('extractBankNarrationDetails', () => {
    it('extracts counterparty from NEFT/RTGS/ACH/UPI narrations', () => {
      expect(extractBankNarrationDetails('NEFT/1000/TATA CONSULTANCY SERVICES LTD').extractedKey).toBe(
        'TATA CONSULTANCY SERVICES LTD',
      );
      expect(extractBankNarrationDetails('ACH-DR/1001/ZOHO CORPORATION PVT LTD').extractedKey).toBe(
        'ZOHO CORPORATION PVT LTD',
      );
      expect(extractBankNarrationDetails('UPI/1003/BHARTI AIRTEL ENTERPRISE').extractedKey).toBe(
        'BHARTI AIRTEL ENTERPRISE',
      );
      expect(extractBankNarrationDetails('UPI/GREEN-DEBIT/NARIMAN COMMERCIAL RENT').extractedKey).toBe(
        'NARIMAN COMMERCIAL RENT',
      );
      expect(extractBankNarrationDetails('INF/NEFT/SBIN0001234/SALARY/RAHUL SHARMA').remark).toBe('SALARY');
      expect(extractBankNarrationDetails('INF/NEFT/SBIN0001234/SALARY/RAHUL SHARMA').extractedKey).toBe(
        'RAHUL SHARMA',
      );
    });
  });

  describe('resolveSync', () => {
    it('resolves system bank rules (charges, interest, cash)', () => {
      const chg = service.resolveSync(
        { scope: 'BANK_STATEMENT', rawText: 'SMS CHG FOR QTR ENDING MAR', direction: 'DEBIT' },
        [],
        ledgers,
      );
      expect(chg.matched).toBe(true);
      expect(chg.source).toBe('system_rule');
      expect(chg.actions.targetLedgerId).toBe('led-bank-chg');
      expect(chg.actions.bookingMode).toBe('EXPENSE');

      const intr = service.resolveSync(
        { scope: 'BANK_STATEMENT', rawText: 'SAVING BANK INT.PD CR', direction: 'CREDIT' },
        [],
        ledgers,
      );
      expect(intr.matched).toBe(true);
      expect(intr.actions.targetLedgerId).toBe('led-int');

      const atm = service.resolveSync(
        { scope: 'BANK_STATEMENT', rawText: 'ATM WDL 456789 MUMBAI', direction: 'DEBIT' },
        [],
        ledgers,
      );
      expect(atm.matched).toBe(true);
      expect(atm.actions.targetLedgerId).toBe('led-cash');
      expect(atm.actions.bookingMode).toBe('CONTRA');
    });

    it('matches exact master ledger from cleaned narration', () => {
      const res = service.resolveSync(
        { scope: 'BANK_STATEMENT', rawText: 'NEFT/1000/TATA CONSULTANCY SERVICES LTD', direction: 'CREDIT' },
        [],
        ledgers,
      );
      expect(res.matched).toBe(true);
      expect(res.source).toBe('exact_master');
      expect(res.actions.targetLedgerId).toBe('led-tcs');
    });

    it('prefers learned rule over master match and respects direction', () => {
      const rule = new MappingRuleOrmEntity();
      rule.id = 'rule-1';
      rule.scope = 'BANK_STATEMENT';
      rule.fieldType = 'ledger';
      rule.matchType = 'exact_norm';
      rule.sourceText = 'MAHINDRA LOGISTICS LTD';
      rule.sourceNorm = 'mahindra logistics ltd';
      rule.conditions = { direction: 'DEBIT' };
      rule.actions = {
        targetLedgerId: 'led-sec-dep',
        targetLedgerName: 'Security Deposit - Office Premises',
        bookingMode: 'EXPENSE',
      };
      rule.priority = 100;
      rule.origin = 'learned';
      rule.confidenceBase = '0.95';
      rule.status = 'active';

      const debitRes = service.resolveSync(
        { scope: 'BANK_STATEMENT', rawText: 'RTGS/1002/MAHINDRA LOGISTICS LTD', direction: 'DEBIT' },
        [rule],
        ledgers,
      );
      expect(debitRes.matched).toBe(true);
      expect(debitRes.source).toBe('learned_rule');
      expect(debitRes.actions.targetLedgerId).toBe('led-sec-dep');
      expect(debitRes.actions.bookingMode).toBe('EXPENSE');

      // CREDIT with same party does NOT use the DEBIT-only learned rule; falls back to master ledger
      const creditRes = service.resolveSync(
        { scope: 'BANK_STATEMENT', rawText: 'RTGS/1002/MAHINDRA LOGISTICS LTD', direction: 'CREDIT' },
        [rule],
        ledgers,
      );
      expect(creditRes.source).toBe('exact_master');
      expect(creditRes.actions.targetLedgerId).toBe('led-mahindra');
    });

    it('evaluates user-created contains keyword rules', () => {
      const kwRule = new MappingRuleOrmEntity();
      kwRule.id = 'rule-kw';
      kwRule.scope = 'BANK_STATEMENT';
      kwRule.fieldType = 'ledger';
      kwRule.matchType = 'contains';
      kwRule.sourceText = 'AMAZON WEB SERVICES';
      kwRule.sourceNorm = 'amazon web services';
      kwRule.conditions = { direction: 'DEBIT' };
      kwRule.actions = { targetLedgerId: 'led-cloud', bookingMode: 'EXPENSE' };
      kwRule.priority = 150;
      kwRule.origin = 'manual';
      kwRule.confidenceBase = '1.00';
      kwRule.status = 'active';

      const res = service.resolveSync(
        { scope: 'BANK_STATEMENT', rawText: 'POS/445512/AMAZON WEB SERVICES MUMBAI', direction: 'DEBIT' },
        [kwRule],
        ledgers,
      );
      expect(res.matched).toBe(true);
      expect(res.source).toBe('keyword_rule');
      expect(res.actions.targetLedgerId).toBe('led-cloud');
    });

    it('resolves non-bank scopes (SALES_REGISTER, PURCHASE_REGISTER, INVOICE_OCR)', () => {
      const salesRule = new MappingRuleOrmEntity();
      salesRule.id = 'rule-sales';
      salesRule.scope = 'SALES_REGISTER';
      salesRule.fieldType = 'ledger';
      salesRule.matchType = 'exact_norm';
      salesRule.sourceText = 'TATA CONSULTANCY';
      salesRule.sourceNorm = 'tata consultancy';
      salesRule.conditions = {};
      salesRule.actions = { targetLedgerId: 'led-tcs', targetLedgerName: 'Tata Consultancy Services Ltd' };
      salesRule.priority = 100;
      salesRule.origin = 'learned';
      salesRule.confidenceBase = '0.95';
      salesRule.status = 'active';

      const salesHit = service.resolveSync(
        { scope: 'SALES_REGISTER', rawText: 'M/s. TATA CONSULTANCY' },
        [salesRule],
        ledgers,
      );
      expect(salesHit.matched).toBe(true);
      expect(salesHit.source).toBe('learned_rule');
      expect(salesHit.actions.targetLedgerId).toBe('led-tcs');

      const purchaseFuzzy = service.resolveSync(
        { scope: 'PURCHASE_REGISTER', rawText: 'Zoho Corporation Private Limited' },
        [],
        ledgers,
      );
      expect(purchaseFuzzy.matched).toBe(true);
      expect(purchaseFuzzy.actions.targetLedgerId).toBe('led-zoho');
    });
  });
});
