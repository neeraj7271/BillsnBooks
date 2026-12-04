import { Injectable, Optional } from '@nestjs/common';
import { validateGstin, isValidStateCode, INDIAN_GST_STATES } from '@platform/gst-rules';
import { RiskApprovalState, ColumnMappingConfig, ParsedRowData } from '@platform/shared-types';
import { Decimal } from 'decimal.js';
import { MappingRuleOrmEntity } from '../../infrastructure/persistence/entities/mapping-rule.orm-entity';
import { RuleEngineService } from '../rule-engine/rule-engine.service';
import { RuleScope } from '../rule-engine/rule-engine.types';

export interface ValidatedRowResult {
  rowIndex: number;
  rawData: Record<string, any>;
  parsedData: ParsedRowData;
  validationState: RiskApprovalState;
  errorReasons: string[];
  matchedLedgerId?: string | null;
  matchedLedgerName?: string | null;
}

/** A ledger a row can be booked against (party ledgers; any ledger for bank counter-entries). */
export interface PartyLedgerLookup {
  id: string;
  name: string;
  gstin?: string | null;
}

export interface ValidationExtras {
  /** Ledgers a user may pick manually (bulk-fix / bank counter-entry); validated against this set. */
  allowedLedgerIds?: Set<string>;
  /** Financial years of the company; rows outside every FY are blocked. */
  financialYears?: Array<{ start: string; end: string }>;
  lockedPeriods?: Array<{ start: string; end: string; name: string }>;
  /** Bank statement imports: the bank ledger the statement belongs to. */
  bankLedgerId?: string | null;
  /** Preloaded active mapping rules for the company & import scope. */
  mappingRules?: MappingRuleOrmEntity[];
}

/** Reserved raw-data key holding a ledger chosen manually by the user. */
export const LEDGER_OVERRIDE_KEY = '__ledgerId';
export const BANK_BOOKING_MODE_KEY = '__bankBookingMode';
export const BANK_SPLITS_KEY = '__bankSplits';
export const BANK_GST_KEY = '__bankGst';
export const BANK_PARTY_LEDGER_KEY = '__bankPartyLedgerId';

export const STATUTORY_GST_SLABS = [0, 0.1, 0.25, 1.5, 3, 5, 12, 18, 28, 40];
export const ROUND_OFF_TOLERANCE = 1.0;
export const HIGH_VALUE_THRESHOLD = 500000;

/**
 * Normalises a party name for matching: case/spacing/punctuation-insensitive,
 * Unicode letters kept, common company suffixes unified.
 */
export function normalizePartyName(name: string): string {
  return String(name || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\bprivate\b/g, 'pvt')
    .replace(/\blimited\b/g, 'ltd')
    .replace(/\bcompany\b/g, 'co')
    .replace(/\s+/g, ' ')
    .trim();
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

/** Strict calendar date parser returning YYYY-MM-DD (no timezone involved). */
export function parseImportDate(input: string): string | null {
  const s = String(input || '').trim();
  if (!s) return null;
  const iso = (y: number, m: number, d: number) => {
    if (y < 2000 || y > 2099 || m < 1 || m > 12 || d < 1) return null;
    const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
    if (d > dim) return null;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  };
  const year = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));

  let m: RegExpMatchArray | null;
  // Excel serial day number (1900 date system): 36526 = 2000-01-01
  if ((m = s.match(/^(\d{5})(\.0+)?$/))) {
    const serial = Number(m[1]);
    if (serial < 36526 || serial > 73050) return null;
    const dt = new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000);
    return iso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }
  // YYYY-MM-DD (optionally followed by a time)
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/))) return iso(+m[1], +m[2], +m[3]);
  // DD/MM/YYYY, DD-MM-YY, DD.MM.YYYY (Indian day-first convention)
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/))) return iso(year(m[3]), +m[2], +m[1]);
  // 15-Apr-2026, 15 Apr 2026, 15-April-26
  if ((m = s.match(/^(\d{1,2})[-\s/]([A-Za-z]{3,9})[-\s/,]+(\d{2}|\d{4})$/))) {
    const mon = MONTHS[m[2].toLowerCase().slice(0, m[2].toLowerCase().startsWith('sept') ? 4 : 3)];
    return mon ? iso(year(m[3]), mon, +m[1]) : null;
  }
  // Apr 15, 2026
  if ((m = s.match(/^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/))) {
    const mon = MONTHS[m[1].toLowerCase().slice(0, 3)];
    return mon ? iso(+m[3], mon, +m[2]) : null;
  }
  return null;
}

/**
 * Strict amount parser. Accepts digits with Indian/Western grouping, an
 * optional currency marker (₹, Rs, Rs., INR, $), and (x) or trailing/leading
 * minus for negatives. Returns null when the text is not a number.
 */
export function parseImportAmount(input: string): Decimal | null {
  let s = String(input ?? '').trim();
  if (s === '' || s === '-') return new Decimal(0);
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  s = s.replace(/^(₹|rs\.?|inr|\$)\s*/i, '').replace(/\s*(₹|rs\.?|inr|\/-)$/i, '').trim();
  if (/^-/.test(s)) {
    negative = !negative;
    s = s.slice(1).trim();
  } else if (/-$/.test(s)) {
    negative = !negative;
    s = s.slice(0, -1).trim();
  }
  s = s.replace(/^(₹|rs\.?|inr|\$)\s*/i, '');
  if (!/^\d{1,3}(,\d{2,3})*(\.\d+)?$|^\d+(\.\d+)?$|^\.\d+$/.test(s)) return null;
  const d = new Decimal(s.replace(/,/g, ''));
  return negative ? d.negated() : d;
}

/** Accepts "27", "7", "27-Maharashtra", "Maharashtra (27)" or a state name. */
export function parseStateCode(input: string): string | null {
  const s = String(input || '').trim();
  if (!s) return null;
  const digits = s.match(/\b(\d{1,2})\b/);
  if (digits) {
    const code = digits[1].padStart(2, '0');
    return isValidStateCode(code) ? code : null;
  }
  const name = s.toLowerCase().replace(/[^a-z]/g, '');
  for (const info of Object.values(INDIAN_GST_STATES)) {
    if (info.name.toLowerCase().replace(/[^a-z]/g, '') === name) return info.code;
  }
  return null;
}

@Injectable()
export class ImportValidationService {
  constructor(@Optional() private readonly ruleEngine?: RuleEngineService) {}

  /**
   * Parse and validate a single row against accounting and GST rules.
   *
   * @param companyGstinOrState the company's GSTIN or 2-digit state code
   * @param knownLedgers ledgers rows may be matched to (parties' ledgers)
   */
  public validateRow(
    rowIndex: number,
    rawRow: Record<string, any>,
    mapping: ColumnMappingConfig,
    companyGstinOrState?: string | null,
    knownLedgers: PartyLedgerLookup[] = [],
    importType?: string,
    extras: ValidationExtras = {},
  ): ValidatedRowResult {
    const errorReasons: string[] = [];
    const parsedData: ParsedRowData = {};
    const isBank = importType === 'BANK_STATEMENT';
    const isPurchase = importType === 'PURCHASE_REGISTER';
    const companyState = companyGstinOrState ? String(companyGstinOrState).substring(0, 2) : null;

    const headerFor = (key: string): string | undefined => {
      if (mapping[key]) return mapping[key];
      for (const [k, v] of Object.entries(mapping)) if (v === key) return k; // inverted mapping
      return undefined;
    };
    const getVal = (key: string, ...fallbackHeaders: string[]): string => {
      const h = headerFor(key);
      if (h && rawRow[h] !== undefined && rawRow[h] !== null && String(rawRow[h]).trim() !== '') return String(rawRow[h]).trim();
      for (const f of fallbackHeaders) {
        if (rawRow[f] !== undefined && rawRow[f] !== null && String(rawRow[f]).trim() !== '') return String(rawRow[f]).trim();
      }
      return '';
    };
    const amount = (key: string, label: string, ...fallbacks: string[]): Decimal => {
      const raw = getVal(key, ...fallbacks);
      const d = parseImportAmount(raw);
      if (d === null) {
        errorReasons.push(`${label} '${raw}' is not a valid amount`);
        return new Decimal(0);
      }
      if (d.isNegative()) {
        errorReasons.push(`${label} cannot be negative (${raw}). Import credit notes / returns separately.`);
        return new Decimal(0);
      }
      return d;
    };

    // 1. Document number
    const voucherNumber = getVal('voucherNumber', 'Cheque / Ref No', 'Ref No');
    if (voucherNumber) parsedData.voucherNumber = voucherNumber.slice(0, 50);
    else if (!isBank) errorReasons.push('Invoice / Voucher Number is missing');

    // 2. Date
    const rawDate = getVal('date');
    if (!rawDate) {
      errorReasons.push('Transaction date is missing');
    } else {
      const d = parseImportDate(rawDate);
      if (!d) {
        errorReasons.push(`Invalid date '${rawDate}'. Use DD/MM/YYYY or YYYY-MM-DD (years 2000-2099).`);
      } else {
        parsedData.date = d;
        if (extras.financialYears && !extras.financialYears.some((fy) => d >= fy.start && d <= fy.end)) {
          errorReasons.push(`No financial year is set up for ${d}. Create the financial year first.`);
        }
        const locked = (extras.lockedPeriods || []).find((p) => d >= p.start && d <= p.end);
        if (locked) errorReasons.push(`Accounting period "${locked.name}" containing ${d} is locked.`);
      }
    }

    // 3. Narration & party
    const narration = getVal('narration', 'Narration / Description*', 'Narration', 'Description');
    if (narration) parsedData.narration = narration.slice(0, 500);
    const partyName = getVal('partyName');
    if (partyName) parsedData.partyName = partyName.slice(0, 200);
    else if (!isBank) errorReasons.push('Party / Customer / Vendor name is missing');

    // 4-6. GSTIN, place of supply, HSN (registers only)
    if (!isBank) {
      const partyGstin = getVal('partyGstin').toUpperCase().replace(/\s/g, '');
      if (partyGstin) {
        const g = validateGstin(partyGstin);
        if (!g.isValid) errorReasons.push(`Invalid Party GSTIN '${partyGstin}': ${g.error}`);
        else parsedData.partyGstin = partyGstin;
      }
      const rawPos = getVal('placeOfSupply');
      if (rawPos) {
        const pos = parseStateCode(rawPos);
        if (!pos) errorReasons.push(`Invalid Place of Supply '${rawPos}'`);
        else parsedData.placeOfSupply = pos;
      } else if (parsedData.partyGstin) {
        parsedData.placeOfSupply = parsedData.partyGstin.substring(0, 2);
      }
      const hsnCode = getVal('hsnCode');
      if (hsnCode) {
        const cleanHsn = hsnCode.replace(/[^0-9]/g, '');
        const isService = cleanHsn.startsWith('99') && cleanHsn.length === 6;
        const isGoods = [4, 6, 8].includes(cleanHsn.length);
        if (!isService && !isGoods) {
          errorReasons.push(`Invalid HSN/SAC code '${hsnCode}'. HSN must be 4, 6, or 8 digits; Services (SAC) must be 6 digits starting with 99.`);
        }
        parsedData.hsnCode = cleanHsn;
      }
    }

    // 7. Amounts
    let taxable = new Decimal(0);
    let cgst = new Decimal(0);
    let sgst = new Decimal(0);
    let igst = new Decimal(0);
    let total = new Decimal(0);

    if (isBank) {
      const credit = amount('creditAmount', 'Deposit (Credit)', 'Deposit (Credit)', 'Credit', 'Deposit');
      const debit = amount('debitAmount', 'Withdrawal (Debit)', 'Withdrawal (Debit)', 'Debit', 'Withdrawal');
      if (credit.gt(0) && debit.gt(0)) {
        errorReasons.push('Row has both a deposit and a withdrawal amount; split it into two rows.');
      } else if (credit.gt(0) || debit.gt(0)) {
        parsedData.bankDirection = credit.gt(0) ? 'CREDIT' : 'DEBIT';
        total = credit.gt(0) ? credit : debit;
        taxable = total;
      } else {
        errorReasons.push('Row has no deposit or withdrawal amount');
      }
    } else {
      taxable = amount('taxableAmount', 'Taxable value');
      cgst = amount('cgstAmount', 'CGST');
      sgst = amount('sgstAmount', 'SGST');
      igst = amount('igstAmount', 'IGST');
      total = amount('totalAmount', 'Invoice total');

      // Quantity x rate when no taxable column is present (template files).
      if (taxable.isZero()) {
        const qty = parseImportAmount(getVal('quantity', 'Quantity', 'Quantity*', 'Qty'));
        const rate = parseImportAmount(getVal('rate', 'Rate', 'Unit Price / Rate*', 'Rate / Price*', 'Unit Price', 'Price'));
        const disc = parseImportAmount(getVal('discount', 'Discount', 'Discount Amount') || '0');
        if (qty && rate && qty.gt(0) && rate.gt(0)) taxable = qty.times(rate).minus(disc && disc.gt(0) ? disc : 0);
      }

      const rawRate = getVal('taxRate', 'Tax Rate', 'Tax Rate %*', 'Tax Rate %', 'GST Rate');
      if (rawRate) {
        const rate = parseImportAmount(rawRate.replace(/%/g, ''));
        if (rate === null || !STATUTORY_GST_SLABS.includes(rate.toNumber())) {
          errorReasons.push(`Invalid GST rate '${rawRate}'. Must be one of ${STATUTORY_GST_SLABS.join(', ')}.`);
        } else {
          parsedData.taxRate = rate.toNumber();
          if (rate.gt(0) && cgst.isZero() && sgst.isZero() && igst.isZero()) {
            if (taxable.isZero() && total.gt(0)) {
              taxable = total.dividedBy(rate.dividedBy(100).plus(1)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
            }
            const tax = taxable.times(rate).dividedBy(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
            const inter = parsedData.placeOfSupply && companyState && parsedData.placeOfSupply !== companyState;
            if (inter) igst = tax;
            else {
              cgst = tax.dividedBy(2).toDecimalPlaces(2, Decimal.ROUND_DOWN);
              sgst = tax.minus(cgst);
            }
          }
        }
      }

      const sumOfParts = taxable.plus(cgst).plus(sgst).plus(igst);
      if (total.isZero()) total = sumOfParts;
      if (taxable.lte(0) && total.lte(0)) errorReasons.push('Invoice must have a positive taxable or total amount');
      if (taxable.isZero() && total.gt(0)) taxable = total.minus(cgst).minus(sgst).minus(igst);

      const diff = total.minus(taxable.plus(cgst).plus(sgst).plus(igst)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      if (diff.abs().gt(ROUND_OFF_TOLERANCE)) {
        errorReasons.push(`Math discrepancy: Total (₹${total.toFixed(2)}) ≠ Taxable + Taxes (₹${taxable.plus(cgst).plus(sgst).plus(igst).toFixed(2)})`);
      } else if (!diff.isZero()) {
        parsedData.roundOff = diff.toNumber();
      }

      // 8. Inter/intra-state tax type (company state is the supplier for sales, the recipient for purchases)
      if (companyState && parsedData.placeOfSupply) {
        const interState = companyState !== parsedData.placeOfSupply;
        const st = (c: string) => `${INDIAN_GST_STATES[c]?.name || 'state'} (${c})`;
        const other = isPurchase ? "vendor's state" : 'place of supply';
        if (interState && (cgst.gt(0) || sgst.gt(0))) {
          errorReasons.push(
            `Inter-state supply (${isPurchase ? 'purchase' : 'sale'}): ${other} is ${st(parsedData.placeOfSupply)} but your company is registered in ${st(companyState)}, so the tax must be IGST, not CGST/SGST. ` +
              `If your company's state is wrong, fix it in Settings → Companies; otherwise use "Fix GST type".`,
          );
        }
        if (!interState && igst.gt(0)) {
          errorReasons.push(
            `Intra-state supply (${isPurchase ? 'purchase' : 'sale'}) within ${st(companyState)}: the tax must be CGST + SGST, not IGST. Use "Fix GST type" or correct the ${other}.`,
          );
        }
      }
      if (cgst.minus(sgst).abs().gt(0.05)) errorReasons.push('CGST and SGST amounts must be equal');
    }

    parsedData.taxableAmount = taxable.toDecimalPlaces(2).toNumber();
    parsedData.cgstAmount = cgst.toDecimalPlaces(2).toNumber();
    parsedData.sgstAmount = sgst.toDecimalPlaces(2).toNumber();
    parsedData.igstAmount = igst.toDecimalPlaces(2).toNumber();
    parsedData.totalAmount = total.toDecimalPlaces(2).toNumber();

    // Duplicate-detection key
    if (isBank) {
      parsedData.dedupeKey = ['BANK', extras.bankLedgerId || '', parsedData.date || '', parsedData.bankDirection || '', parsedData.totalAmount, (voucherNumber || normalizePartyName(narration)).toUpperCase()].join('|');
    } else if (voucherNumber) {
      // Vendor bill numbers repeat across vendors, so purchases are keyed by vendor too.
      parsedData.dedupeKey = [importType || 'SALES_REGISTER', voucherNumber.toUpperCase().replace(/\s+/g, ''), isPurchase ? parsedData.partyGstin || normalizePartyName(partyName) : ''].join('|');
    }

    const bankSplits = isBank && Array.isArray(rawRow[BANK_SPLITS_KEY]) ? rawRow[BANK_SPLITS_KEY] : null;
    const bankBookingMode = isBank && rawRow[BANK_BOOKING_MODE_KEY] ? String(rawRow[BANK_BOOKING_MODE_KEY]) : null;
    const bankGst = isBank && rawRow[BANK_GST_KEY] ? rawRow[BANK_GST_KEY] : null;
    const bankPartyLedgerId = isBank && rawRow[BANK_PARTY_LEDGER_KEY] ? String(rawRow[BANK_PARTY_LEDGER_KEY]) : null;
    if (bankBookingMode) (parsedData as any).bankBookingMode = bankBookingMode;
    if (bankSplits) (parsedData as any).bankSplits = bankSplits;
    if (bankGst) (parsedData as any).bankGst = bankGst;
    if (bankPartyLedgerId) (parsedData as any).bankPartyLedgerId = bankPartyLedgerId;

    if (bankPartyLedgerId) {
      if (extras.allowedLedgerIds && !extras.allowedLedgerIds.has(bankPartyLedgerId)) {
        errorReasons.push('The party ledger chosen for this bank row does not belong to this company.');
      } else if (extras.bankLedgerId && bankPartyLedgerId === extras.bankLedgerId) {
        errorReasons.push('The party ledger cannot be the bank account itself.');
      }
    }

    // 9. Ledger matching
    let matchedLedgerId: string | null = null;
    let matchedLedgerName: string | null = null;
    let matchProblem: string | null = null;

    const override = rawRow[LEDGER_OVERRIDE_KEY];
    if (isBank && bankSplits && bankSplits.length > 0) {
      let grossSum = new Decimal(0);
      let tdsSum = new Decimal(0);
      for (let idx = 0; idx < bankSplits.length; idx++) {
        const sp = bankSplits[idx] || {};
        if (!sp.ledgerId || (extras.allowedLedgerIds && !extras.allowedLedgerIds.has(sp.ledgerId))) {
          errorReasons.push(`Split line #${idx + 1} has an invalid or missing ledger.`);
        } else if (extras.bankLedgerId && sp.ledgerId === extras.bankLedgerId) {
          errorReasons.push(`Split line #${idx + 1} cannot target the bank account itself.`);
        }
        const spAmt = new Decimal(sp.amount || 0);
        const spTds = new Decimal(sp.tdsAmount || 0);
        if (spAmt.lte(0)) errorReasons.push(`Split line #${idx + 1} amount must be greater than zero.`);
        if (spTds.lt(0)) errorReasons.push(`Split line #${idx + 1} TDS cannot be negative.`);
        if (spTds.gt(0) && (!sp.tdsLedgerId || (extras.allowedLedgerIds && !extras.allowedLedgerIds.has(sp.tdsLedgerId)))) {
          errorReasons.push(`Split line #${idx + 1} requires a valid TDS ledger.`);
        }
        grossSum = grossSum.plus(spAmt);
        tdsSum = tdsSum.plus(spTds);
      }
      const netSum = grossSum.minus(tdsSum);
      const diff = netSum.minus(total).abs();
      if (diff.gt(0.01)) {
        errorReasons.push(
          `Split net allocation (₹${netSum.toFixed(2)}) does not match bank amount (₹${total.toFixed(2)}). Difference: ₹${diff.toFixed(2)}.`,
        );
      }
      matchedLedgerId = bankSplits[0]?.ledgerId || null;
      matchedLedgerName = matchedLedgerId ? knownLedgers.find((l) => l.id === matchedLedgerId)?.name || null : null;
    } else if (override) {
      if (extras.allowedLedgerIds && !extras.allowedLedgerIds.has(override)) {
        errorReasons.push('The ledger chosen for this row does not belong to this company.');
      } else {
        matchedLedgerId = override;
        matchedLedgerName = knownLedgers.find((l) => l.id === override)?.name || null;
      }
    } else if (isBank) {
      const rawNarration = [narration, partyName].filter(Boolean).join(' ').trim();
      if (this.ruleEngine && rawNarration) {
        const res = this.ruleEngine.resolveSync(
          {
            scope: 'BANK_STATEMENT',
            fieldType: 'ledger',
            rawText: rawNarration,
            direction: parsedData.bankDirection,
            amount: total.toNumber(),
          },
          extras.mappingRules || [],
          knownLedgers,
          extras.allowedLedgerIds,
        );
        if (res.matched && res.actions.targetLedgerId) {
          matchedLedgerId = res.actions.targetLedgerId;
          matchedLedgerName =
            res.actions.targetLedgerName ||
            knownLedgers.find((l) => l.id === res.actions.targetLedgerId)?.name ||
            null;
          if (!bankBookingMode && res.actions.bookingMode) {
            const mode = res.actions.bookingMode;
            if (!(mode === 'SALES' && parsedData.bankDirection !== 'CREDIT')) {
              (parsedData as any).bankBookingMode = mode;
            }
          }
          if (
            !bankPartyLedgerId &&
            res.actions.partyLedgerId &&
            (!extras.allowedLedgerIds || extras.allowedLedgerIds.has(res.actions.partyLedgerId)) &&
            res.actions.partyLedgerId !== extras.bankLedgerId
          ) {
            (parsedData as any).bankPartyLedgerId = res.actions.partyLedgerId;
          }
          (parsedData as any).ruleMatch = {
            source: res.source,
            confidence: res.confidence,
            ruleId: res.ruleId,
            extractedKey: res.extractedKey,
          };
        } else {
          if (res.extractedKey) (parsedData as any).extractedKey = res.extractedKey;
          if (res.suggestedLedger) (parsedData as any).fuzzySuggestion = res.suggestedLedger;
        }
      }
      if (!matchedLedgerId) {
        const text = ` ${normalizePartyName(`${narration} ${partyName}`)} `;
        const hits = new Map<string, PartyLedgerLookup>();
        for (const l of knownLedgers) {
          const n = normalizePartyName(l.name);
          if (n.length >= 4 && text.includes(` ${n} `)) hits.set(l.id, l);
        }
        if (hits.size === 1) {
          const [l] = [...hits.values()];
          matchedLedgerId = l.id;
          matchedLedgerName = l.name;
          (parsedData as any).ruleMatch = { source: 'exact_master', confidence: 0.9, ruleId: null };
        } else {
          matchProblem = hits.size > 1 ? 'Narration matches more than one party — choose the account for this transaction.' : 'Choose the account (party / expense / income) for this transaction.';
        }
      }
    } else if (partyName || parsedData.partyGstin) {
      const byGstin = parsedData.partyGstin ? knownLedgers.filter((l) => l.gstin && l.gstin.toUpperCase() === parsedData.partyGstin) : [];
      const target = normalizePartyName(partyName);
      const byName = target ? knownLedgers.filter((l) => normalizePartyName(l.name) === target) : [];
      const candidates = byGstin.length ? byGstin : byName;
      const distinct = [...new Map(candidates.map((c) => [c.id, c])).values()];
      if (distinct.length === 1) {
        matchedLedgerId = distinct[0].id;
        matchedLedgerName = distinct[0].name;
      } else if (distinct.length > 1) {
        matchProblem = `More than one ledger matches '${partyName}'. Choose the right one.`;
      } else if (this.ruleEngine && (partyName || parsedData.partyGstin)) {
        const scope = (importType === 'PURCHASE_REGISTER' ? 'PURCHASE_REGISTER' : 'SALES_REGISTER') as RuleScope;
        const res = this.ruleEngine.resolveSync(
          {
            scope,
            fieldType: 'ledger',
            rawText: partyName || parsedData.partyGstin || '',
          },
          extras.mappingRules || [],
          knownLedgers,
          extras.allowedLedgerIds,
        );
        if (res.matched && res.actions.targetLedgerId) {
          matchedLedgerId = res.actions.targetLedgerId;
          matchedLedgerName =
            res.actions.targetLedgerName ||
            knownLedgers.find((l) => l.id === res.actions.targetLedgerId)?.name ||
            null;
          (parsedData as any).ruleMatch = {
            source: res.source,
            confidence: res.confidence,
            ruleId: res.ruleId,
            extractedKey: res.extractedKey,
          };
        } else {
          matchProblem = `Party '${partyName}' not found — create it from "Missing masters" or map it to a ledger.`;
        }
      } else {
        matchProblem = `Party '${partyName}' not found — create it from "Missing masters" or map it to a ledger.`;
      }
    }
    if (isBank && bankBookingMode === 'SALES' && parsedData.bankDirection !== 'CREDIT') {
      errorReasons.push('Direct Bank Sale can only be booked for money-in (Deposit/Credit) transactions.');
    }
    if (isBank && !extras.bankLedgerId) {
      errorReasons.push('Choose which bank account this statement belongs to.');
    }
    if (matchedLedgerId && isBank && matchedLedgerId === extras.bankLedgerId) {
      errorReasons.push('The counter account cannot be the bank account itself.');
    }

    // 10. Outcome
    let validationState: RiskApprovalState;
    if (errorReasons.length > 0) {
      validationState = RiskApprovalState.RED;
    } else if (matchProblem) {
      validationState = RiskApprovalState.YELLOW;
      errorReasons.push(matchProblem);
    } else if (total.gt(HIGH_VALUE_THRESHOLD)) {
      validationState = RiskApprovalState.BLUE;
      errorReasons.push('High value (over ₹5,00,000) — confirmed when the batch is approved.');
    } else {
      validationState = RiskApprovalState.GREEN;
    }

    return { rowIndex, rawData: rawRow, parsedData, validationState, errorReasons, matchedLedgerId, matchedLedgerName };
  }

  /**
   * Re-splits taxes between IGST and CGST+SGST according to place of supply.
   * Returns the corrected amounts (total unchanged except for the split).
   */
  public autoFixGstTaxSplit(
    parsedData: ParsedRowData,
    companyStateCode: string,
  ): { updatedData: ParsedRowData; fixed: boolean; description: string } {
    const pos = parsedData.placeOfSupply;
    if (!pos || !companyStateCode) {
      return { updatedData: parsedData, fixed: false, description: 'Missing POS or Company State' };
    }
    const cgst = new Decimal(parsedData.cgstAmount || 0);
    const sgst = new Decimal(parsedData.sgstAmount || 0);
    const igst = new Decimal(parsedData.igstAmount || 0);
    const taxable = new Decimal(parsedData.taxableAmount || 0);
    const totalTax = cgst.plus(sgst).plus(igst);
    const updated = { ...parsedData };

    if (pos !== companyStateCode) {
      if (cgst.gt(0) || sgst.gt(0)) {
        updated.igstAmount = totalTax.toNumber();
        updated.cgstAmount = 0;
        updated.sgstAmount = 0;
        updated.totalAmount = taxable.plus(totalTax).toNumber();
        return { updatedData: updated, fixed: true, description: `Converted CGST+SGST to IGST ₹${totalTax.toFixed(2)} for Inter-State supply (POS ${pos})` };
      }
    } else if (igst.gt(0) || !cgst.minus(sgst).abs().lte(0.05)) {
      const half = totalTax.dividedBy(2).toDecimalPlaces(2, Decimal.ROUND_DOWN);
      updated.cgstAmount = half.toNumber();
      updated.sgstAmount = totalTax.minus(half).toNumber();
      updated.igstAmount = 0;
      updated.totalAmount = taxable.plus(totalTax).toNumber();
      return { updatedData: updated, fixed: true, description: `Split tax into CGST ₹${half.toFixed(2)} + SGST ₹${totalTax.minus(half).toFixed(2)} for Intra-State supply (POS ${pos})` };
    }
    return { updatedData: parsedData, fixed: false, description: 'Already correct' };
  }
}
