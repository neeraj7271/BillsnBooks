import { ExtractorResult, RuleLedgerCandidate } from '../rule-engine.types';

export interface SystemBankRule {
  category: string;
  keywords: string[];
  defaultName: string;
  synonyms: string[];
  bookingMode?: string;
}

export const SYSTEM_BANK_RULES: SystemBankRule[] = [
  {
    category: 'bank_charges',
    keywords: [
      'SMS CHG', 'SMS CHARGES', 'MIN BAL', 'MINIMUM BALANCE', 'SERVICE CHG',
      'SERVICE CHARGE', 'DEBIT CARD AMC', 'CONSOLIDATED CHARGES', 'LEDGER FOLIO',
      'ANNUAL MAINT', 'ATM DECLINE', 'CHQ RETURN', 'CHEQUE RETURN', 'INSUFFICIENT FUNDS',
      'OUTWARD RET', 'INWARD RET', 'STOP PAYMENT CHG', 'ECS RETURN', 'NACH RETURN',
      'MTHLY CHG', 'CHARGE FOR NON', 'PENAL CHARGES', 'IMPS CHG', 'NEFT CHG',
    ],
    defaultName: 'Bank Charges',
    synonyms: ['Bank Charges', 'Bank Commission', 'Bank Fees', 'Bank Charges and Commission', 'Bank & Finance Charges'],
    bookingMode: 'EXPENSE',
  },
  {
    category: 'bank_interest',
    keywords: [
      'INT.PD', 'INTEREST CR', 'INT TRF', 'FD INT', 'INTEREST PAID',
      'SAVING BANK INT', 'SB INT', 'CREDIT INTEREST', 'TERM DEPOSIT INT',
      'INT ON FD', 'INT RECEIVED', 'INTEREST RECEIVED',
    ],
    defaultName: 'Interest Received',
    synonyms: ['Interest Received', 'Bank Interest', 'Interest on Savings', 'Interest Income', 'Interest on FD', 'Interest'],
    bookingMode: 'INCOME',
  },
  {
    category: 'cash',
    keywords: [
      'ATM WDL', 'CASH WDL', 'ATM CASH', 'SELF CHEQUE', 'CASH WITHDRAWAL',
      'BY CASH', 'CASH DEP', 'CDM CASH', 'CASH DEPOSIT', 'SELF CHQ', 'CASH TRANSFER',
    ],
    defaultName: 'Cash',
    synonyms: ['Cash', 'Cash A/c', 'Cash in Hand', 'Petty Cash'],
    bookingMode: 'CONTRA',
  },
  {
    category: 'tax_charges',
    keywords: [
      'GST@18%', 'CGST ON', 'SGST ON', 'IGST ON', 'GST ON CHARGES', 'TAX ON CHG', 'GST ON CHG',
    ],
    defaultName: 'Bank Charges',
    synonyms: ['Bank Charges', 'GST Input', 'CGST Input', 'SGST Input', 'Input Tax'],
    bookingMode: 'EXPENSE',
  },
  {
    category: 'sweep',
    keywords: [
      'AUTO SWEEP', 'SWEEP TRF', 'MOD BAL', 'REVERSE SWEEP', 'SWEEP TRANSFER',
    ],
    defaultName: 'Sweep Account',
    synonyms: ['Sweep Account', 'Fixed Deposit', 'MOD Account', 'Sweep A/c', 'Auto Sweep A/c'],
    bookingMode: 'CONTRA',
  },
];

export const PAYROLL_SETTLEMENT_SYNONYMS = [
  'Salary',
  'Salaries & Wages',
  'Salary Expenses',
  'Salaries Payable',
  'Salary A/c',
  'Full & Final Settlement',
  'Settlement',
  'Staff Advances',
  'Staff Welfare',
];

const BANK_IFSC_PREFIXES = new Set([
  'SBI', 'SBIN', 'HDFC', 'ICIC', 'ICICI', 'AXIS', 'UTIB', 'PUNB', 'PNB',
  'YESB', 'YES', 'BOI', 'BKID', 'BOB', 'BARB', 'CANB', 'CNRB', 'UBIN',
  'IDIB', 'IDBI', 'IBKL', 'CBIN', 'IOBA', 'IOB', 'KKBK', 'KOTAK', 'INDB',
]);

const COMMON_PAYMENT_REMARKS = new Set([
  'FANDF', 'F&F', 'SETTLEMENT', 'SETTLEMEN', 'SALARY', 'SAL', 'BONUS',
  'ADVANCE', 'REIMBURSEMENT', 'REIMB', 'RENT', 'INVOICE', 'INV',
  'PAYMENT', 'BILL', 'EXPENSE', 'EXPENSES', 'DIVIDEND', 'FEES', 'FEE',
  'STIPEND', 'WAGES', 'HONORARIUM', 'ARREARS', 'INCENTIVE',
]);

const BANK_CHANNELS = new Set([
  'INF', 'NEFT', 'RTGS', 'IMPS', 'UPI', 'CR', 'DR', 'INB', 'NETBANK',
  'NETBANKING', 'CMS', 'TRANSFER', 'TRFR', 'CLEARING', 'CLG', 'P2A',
  'P2P', 'POS', 'ECOM', 'PUR', 'BIL', 'BILLDESK', 'TPT', 'CHQ', 'CHEQUE',
  'WDL', 'DEP', 'TFR', 'CDM', 'ACH', 'ACHDR', 'ACHCR', 'NACH',
]);

function isIfscCode(token: string): boolean {
  return /^[A-Z]{4}0[A-Z0-9]{6}$/i.test(token.trim());
}

function isRefOrAccount(token: string): boolean {
  const s = token.trim().replace(/\s+/g, '');
  if (/^\d+$/.test(s) && s.length >= 4) return true;
  if (/^[A-Z]{1,4}\d{6,}$/i.test(s)) return true;
  const digitCount = (s.match(/\d/g) || []).length;
  if (/^[A-Z0-9]{10,24}$/i.test(s) && digitCount >= 5) return true;
  return false;
}

export function isBankNoiseToken(token: string): boolean {
  const u = token.trim().toUpperCase();
  if (!u) return true;
  if (BANK_CHANNELS.has(u) || BANK_IFSC_PREFIXES.has(u)) return true;
  if (isIfscCode(u) || isRefOrAccount(u)) return true;
  if (['NETBANK', 'BILLDESK', 'PAYTM', 'RAZORPAY'].some((k) => u.includes(k)) && u.length <= 20) {
    return true;
  }
  return false;
}

export function isRemarkToken(token: string): boolean {
  const words = token.toUpperCase().match(/[A-Z]+/g) || [];
  return words.some((w) => COMMON_PAYMENT_REMARKS.has(w));
}

function detectChannel(upper: string): string | null {
  if (upper.includes('UPI')) return 'UPI';
  if (upper.includes('NEFT')) return 'NEFT';
  if (upper.includes('RTGS')) return 'RTGS';
  if (upper.includes('IMPS')) return 'IMPS';
  if (upper.includes('ACH') || upper.includes('NACH')) return 'ACH';
  if (upper.includes('POS') || upper.includes('ECOM')) return 'POS';
  if (upper.includes('CHQ') || upper.includes('CHEQUE') || upper.includes('CLEARING')) return 'CHEQUE';
  return null;
}

function stripTitlePrefix(s: string): string {
  return s.replace(/^(?:OF\s+)?(?:Mr\.?|Mrs\.?|Ms\.?|M\/s\.?|Sepoy|Shri)\s+/i, '').trim();
}

/**
 * Strips Indian bank narration noise (transaction prefixes, UTRs, IFSCs,
 * account numbers, branch codes) to extract the core party/merchant name.
 */
export function extractBankNarrationDetails(narration: string): ExtractorResult {
  if (!narration || !String(narration).trim()) {
    return { extractedKey: '', remark: null, channel: null };
  }

  const t = String(narration).trim().replace(/\s+/g, ' ');
  const upperT = t.toUpperCase();
  const channel = detectChannel(upperT);

  // 1. Delimited NEFT / RTGS / IMPS / ACH / INF transactions
  if (['NEFT', 'RTGS', 'IMPS', 'INF/', 'ACH', 'NACH'].some((m) => upperT.includes(m))) {
    const delim = t.includes('/') ? '/' : t.includes('-') ? '-' : null;
    if (delim) {
      const parts = t.split(delim).map((p) => p.trim()).filter(Boolean);
      const candTokens = parts.filter((p) => !isBankNoiseToken(p));
      if (candTokens.length > 0) {
        const remarks = candTokens.filter((p) => isRemarkToken(p));
        const nonRemarks = candTokens.filter((p) => !isRemarkToken(p));
        const remark = remarks[0] || null;
        let party = nonRemarks.length > 0 ? nonRemarks[nonRemarks.length - 1] : candTokens[candTokens.length - 1];
        if (party) {
          party = stripTitlePrefix(party);
          if (party.length >= 2 && !isBankNoiseToken(party)) {
            return { extractedKey: party, remark, channel };
          }
        }
      }
    }
  }

  // 2. UPI: UPI/<ref>/[CR|DR]/[PAYMENT TO/]<name>/...
  if (upperT.startsWith('UPI') || upperT.includes('/UPI') || upperT.includes('UPI/')) {
    const upiParts = t.split(/[/_]/).map((p) => p.trim()).filter(Boolean);
    const upiNonNoise = upiParts.filter((p) => {
      if (isBankNoiseToken(p)) return false;
      if (/^(?:CR|DR|GREEN-DEBIT|GREEN-CREDIT)$/i.test(p)) return false;
      if (/^(?:DEBIT|CREDIT)$/i.test(p)) return false;
      return true;
    });
    if (upiNonNoise.length > 0) {
      // If a part contains a hyphen like "GREEN-DEBIT", skip if both halves are noise/direction
      const filtered = upiNonNoise.filter((p) => {
        const sub = p.split('-').map((x) => x.trim().toUpperCase());
        return !sub.every((x) => ['GREEN', 'RED', 'YELLOW', 'BLUE', 'DEBIT', 'CREDIT', 'DR', 'CR', 'UPI'].includes(x));
      });
      const pick = (filtered[filtered.length - 1] || upiNonNoise[0])
        .replace(/^(?:TO|FROM|PAYMENT\s+TO)\s+/i, '')
        .trim();
      if (pick.length >= 3 && !/^\d+$/.test(pick) && !isBankNoiseToken(pick)) {
        return { extractedKey: pick, remark: null, channel: 'UPI' };
      }
    }
  }

  // 3. Explicit Cheque / Transfer with "OF [Title] <Name>"
  const mOf = t.match(
    /\bOF\s+(?:(?:Mr\.?|Mrs\.?|Ms\.?|M\/s\.?|Sepoy|Shri)\s+)?([A-Za-z\s&.,'-]{3,60}?)(?:\s+AT\s+\d+.*|$)/i,
  );
  if (mOf) {
    const cand = stripTitlePrefix(mOf[1].trim());
    if (cand.length >= 3 && !/^\d+$/.test(cand) && !isBankNoiseToken(cand)) {
      return { extractedKey: cand, remark: null, channel };
    }
  }

  // 4. Cheque / Clearing with bank code & account/cheque numbers
  const mChq = t.match(
    /(?:BY\s+CLEARING\s*\/\s*CHEQUE|CHEQUE|CHQ|CLG)\s*(?:[A-Z]{3,4}\s+)?(?:\d+[-\s]*\d*\s+)+([A-Za-z\s&.,'-]{3,60}?)(?:\s+AT\s+\d+.*|$)/i,
  );
  if (mChq) {
    const cand = stripTitlePrefix(mChq[1].trim());
    if (cand.length >= 3 && !/^\d+$/.test(cand) && !isBankNoiseToken(cand)) {
      return { extractedKey: cand, remark: null, channel: 'CHEQUE' };
    }
  }

  // 5. POS / Card purchases
  const mPos = t.match(
    /(?:POS|ECOM)\s*(?:PUR\/)?(?:\d+[xX*]+\d+\s+)?([A-Za-z0-9\s&.,'-]{3,50}?)(?:\s+[A-Z]{2,}\s+\d+.*|\/.*|$)/i,
  );
  if (mPos) {
    const cand = mPos[1].trim();
    if (cand.length >= 3 && !/^\d+$/.test(cand) && !isBankNoiseToken(cand)) {
      return { extractedKey: cand, remark: null, channel: 'POS' };
    }
  }

  // 6. Fallback generic cleanup
  let cand = t
    .replace(/^(?:BY\s+TRANSFER[-/\s]*INB|BY\s+TRANSFER|TO\s+TRANSFER|DEP\s+TFR|CHQ\s+WDL|BY\s+CLEARING|CHEQUE\s+TRANSFER)\s*(?:TO|FROM)?\s*/i, '')
    .replace(/^(?:[A-Z]{3,4}\s+)?(?:\d+[-\s]*\d*\s+)+/, '')
    .replace(/\s+AT\s+\d+.*$/i, '')
    .trim();
  cand = stripTitlePrefix(cand);

  if (isBankNoiseToken(cand)) {
    return { extractedKey: t, remark: null, channel };
  }
  return { extractedKey: cand.length >= 3 ? cand : t, remark: null, channel };
}

export function findMatchingCompanyLedger(
  synonyms: string[],
  ledgers: RuleLedgerCandidate[],
): RuleLedgerCandidate | null {
  if (!ledgers.length) return null;
  for (const syn of synonyms) {
    const synLow = syn.toLowerCase().trim();
    const exact = ledgers.find((l) => l.name.toLowerCase().trim() === synLow);
    if (exact) return exact;
  }
  for (const syn of synonyms) {
    const synLow = syn.toLowerCase().trim();
    const partial = ledgers.find((l) => l.name.toLowerCase().trim().includes(synLow));
    if (partial) return partial;
  }
  return null;
}

export function resolveSystemBankRule(
  narration: string,
  ledgers: RuleLedgerCandidate[],
): { ledger: RuleLedgerCandidate; rule: SystemBankRule; keyword: string } | null {
  if (!narration || !narration.trim()) return null;
  const upper = narration.toUpperCase().trim();
  for (const rule of SYSTEM_BANK_RULES) {
    for (const kw of rule.keywords) {
      if (upper.includes(kw)) {
        const matched = findMatchingCompanyLedger(rule.synonyms, ledgers);
        if (matched) {
          return { ledger: matched, rule, keyword: kw };
        }
      }
    }
  }
  return null;
}
