import * as ExcelJS from 'exceljs';
import { FileParserService } from '../src/modules/import/file-parser.service';
import {
  ImportValidationService,
  normalizePartyName,
  parseImportAmount,
  parseImportDate,
  parseStateCode,
  LEDGER_OVERRIDE_KEY,
} from '../src/modules/import/import-validation.service';
import { RiskApprovalState } from '@platform/shared-types';

describe('Import hardening', () => {
  describe('parseImportDate', () => {
    it.each([
      ['15/04/2026', '2026-04-15'],
      ['15-04-26', '2026-04-15'],
      ['15.4.2026', '2026-04-15'],
      ['2026-04-15', '2026-04-15'],
      ['2026-04-15T00:00:00Z', '2026-04-15'],
      ['15-Apr-2026', '2026-04-15'],
      ['15 April 2026', '2026-04-15'],
      ['Apr 15, 2026', '2026-04-15'],
      ['46143', '2026-05-01'], // Excel serial
    ])('%s -> %s (no timezone shift)', (input, out) => {
      expect(parseImportDate(input)).toBe(out);
    });
    it.each(['2026-02-30', '31/04/2026', '13/13/2026', '1999-12-31', 'yesterday', '45', ''])('rejects %s', (input) => {
      expect(parseImportDate(input)).toBeNull();
    });
  });

  describe('parseImportAmount', () => {
    it.each([
      ['1,23,456.50', 123456.5],
      ['1,234.5', 1234.5],
      ['Rs. 1000', 1000],
      ['₹ 1,000', 1000],
      ['INR 99', 99],
      ['1000/-', 1000],
      ['(500)', -500],
      ['-500', -500],
      ['', 0],
    ])('%s -> %d', (input, n) => {
      expect(parseImportAmount(input)!.toNumber()).toBe(n);
    });
    it.each(['1000abc', '12,34,5', '1.2.3', 'abc'])('rejects %s', (input) => {
      expect(parseImportAmount(input)).toBeNull();
    });
  });

  it('parses state codes and names', () => {
    expect(parseStateCode('7')).toBe('07');
    expect(parseStateCode('27-Maharashtra')).toBe('27');
    expect(parseStateCode('Tamil Nadu')).toBe('33');
    expect(parseStateCode('99')).toBeNull();
  });

  it('normalises party names without collapsing non-Latin names to empty', () => {
    expect(normalizePartyName('Acme Pvt. Ltd.')).toBe(normalizePartyName('ACME PRIVATE LIMITED'));
    expect(normalizePartyName('ООО Ромашка')).not.toBe('');
  });

  describe('FileParserService', () => {
    const parser = new FileParserService();

    it('strips the UTF-8 BOM and detects semicolon delimiters', async () => {
      const csv = '﻿Invoice No;Invoice Date;Customer Name\nA-1;01/05/2026;"Acme; Retail"\n';
      const r = await parser.parseBuffer(Buffer.from(csv), 'x.csv');
      expect(r.headers).toEqual(['Invoice No', 'Invoice Date', 'Customer Name']);
      expect(r.allRows[0]['Customer Name']).toBe('Acme; Retail');
    });

    it('makes duplicate headers unique', async () => {
      const r = await parser.parseBuffer(Buffer.from('Amount,Amount\n1,2\n'), 'x.csv');
      expect(r.headers).toEqual(['Amount', 'Amount (2)']);
    });

    it('rejects legacy .xls and corrupt workbooks with a 400', async () => {
      await expect(parser.parseBuffer(Buffer.from('x'), 'old.xls')).rejects.toThrow(/97-2003/);
      await expect(parser.parseBuffer(Buffer.from('not a zip'), 'bad.xlsx')).rejects.toThrow(/not a valid .xlsx/);
    });

    it('reads Excel dates, formula results and keeps columns aligned past a blank header', async () => {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('S');
      ws.addRow(['Invoice No', 'Date', '', 'Party', 'Total']);
      ws.addRow(['X-1', new Date(Date.UTC(2026, 4, 20)), 'junk', 'Acme', { formula: '1000+180', result: 1180 }]);
      const r = await parser.parseBuffer(Buffer.from(await wb.xlsx.writeBuffer()), 'x.xlsx');
      expect(r.allRows[0]).toMatchObject({ Date: '2026-05-20', Party: 'Acme', Total: '1180' });
    });

    it('maps each header to one field only', () => {
      const m = parser.autoDetectMapping(['Invoice No', 'Invoice Date', 'Customer Name', 'Customer GSTIN', 'Invoice Total']);
      expect(m).toMatchObject({ voucherNumber: 'Invoice No', date: 'Invoice Date', partyName: 'Customer Name', partyGstin: 'Customer GSTIN', totalAmount: 'Invoice Total' });
    });
  });

  describe('validateRow', () => {
    const v = new ImportValidationService();
    const mapping = {
      voucherNumber: 'No',
      date: 'Date',
      partyName: 'Party',
      placeOfSupply: 'POS',
      taxableAmount: 'Taxable',
      cgstAmount: 'CGST',
      sgstAmount: 'SGST',
      igstAmount: 'IGST',
      totalAmount: 'Total',
    };
    const ledgers = [
      { id: 'L-ACME', name: 'Acme Retail' },
      { id: 'L-ACMEW', name: 'Acme Wholesale' },
    ];
    const row = (o: Record<string, string>) => ({ No: 'A-1', Date: '01/05/2026', Party: 'Acme Retail', POS: '27', Taxable: '1000', CGST: '90', SGST: '90', IGST: '0', Total: '1180', ...o });

    it('uses the real company state for intra/inter-state checks', () => {
      expect(v.validateRow(1, row({}), mapping, '27', ledgers, 'SALES_REGISTER').validationState).toBe(RiskApprovalState.GREEN);
      const igst = v.validateRow(1, row({ CGST: '0', SGST: '0', IGST: '180' }), mapping, '27', ledgers, 'SALES_REGISTER');
      expect(igst.validationState).toBe(RiskApprovalState.RED);
    });

    it('matches parties exactly, never by substring', () => {
      const r = v.validateRow(1, row({ Party: 'Acme' }), mapping, '27', ledgers, 'SALES_REGISTER');
      expect(r.matchedLedgerId).toBeNull();
      expect(r.validationState).toBe(RiskApprovalState.YELLOW);
      expect(v.validateRow(1, row({ Party: 'ACME RETAIL.' }), mapping, '27', ledgers, 'SALES_REGISTER').matchedLedgerId).toBe('L-ACME');
    });

    it('records a round-off within ₹1 and blocks larger mismatches', () => {
      expect(v.validateRow(1, row({ Total: '1180.40' }), mapping, '27', ledgers, 'SALES_REGISTER').parsedData.roundOff).toBe(0.4);
      expect(v.validateRow(1, row({ Total: '1190' }), mapping, '27', ledgers, 'SALES_REGISTER').validationState).toBe(RiskApprovalState.RED);
    });

    it('rejects garbage and negative amounts', () => {
      expect(v.validateRow(1, row({ Taxable: '1000abc' }), mapping, '27', ledgers, 'SALES_REGISTER').validationState).toBe(RiskApprovalState.RED);
      expect(v.validateRow(1, row({ Taxable: '-1000' }), mapping, '27', ledgers, 'SALES_REGISTER').validationState).toBe(RiskApprovalState.RED);
    });

    it('blocks dates outside the company financial years and in locked periods', () => {
      const extras = { financialYears: [{ start: '2026-04-01', end: '2027-03-31' }], lockedPeriods: [{ start: '2026-05-01', end: '2026-05-31', name: 'May-26' }] };
      expect(v.validateRow(1, row({ Date: '01/03/2026' }), mapping, '27', ledgers, 'SALES_REGISTER', extras).errorReasons.join(' ')).toMatch(/No financial year/);
      expect(v.validateRow(1, row({}), mapping, '27', ledgers, 'SALES_REGISTER', extras).errorReasons.join(' ')).toMatch(/locked/);
    });

    it('only accepts a manual ledger choice from the allowed set', () => {
      const extras = { allowedLedgerIds: new Set(['L-ACME']) };
      expect(v.validateRow(1, row({ Party: 'Someone', [LEDGER_OVERRIDE_KEY]: 'L-ACME' }), mapping, '27', ledgers, 'SALES_REGISTER', extras).matchedLedgerId).toBe('L-ACME');
      expect(v.validateRow(1, row({ Party: 'Someone', [LEDGER_OVERRIDE_KEY]: 'L-OTHER-TENANT' }), mapping, '27', ledgers, 'SALES_REGISTER', extras).validationState).toBe(RiskApprovalState.RED);
    });

    it('bank statements need a bank account and a counter account', () => {
      const bankMap = { date: 'Date', narration: 'Narration', debitAmount: 'Withdrawal', creditAmount: 'Deposit' };
      const raw = { Date: '03/05/2026', Narration: 'NEFT from Acme Retail', Withdrawal: '', Deposit: '5000' };
      expect(v.validateRow(1, raw, bankMap, '27', ledgers, 'BANK_STATEMENT', {}).errorReasons.join(' ')).toMatch(/bank account/);
      const ok = v.validateRow(1, raw, bankMap, '27', ledgers, 'BANK_STATEMENT', { bankLedgerId: 'BANK' });
      expect(ok.matchedLedgerId).toBe('L-ACME');
      expect(ok.parsedData.bankDirection).toBe('CREDIT');
      const both = v.validateRow(1, { ...raw, Withdrawal: '10' }, bankMap, '27', ledgers, 'BANK_STATEMENT', { bankLedgerId: 'BANK' });
      expect(both.validationState).toBe(RiskApprovalState.RED);
    });
  });
});
