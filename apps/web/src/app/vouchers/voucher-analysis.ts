/**
 * Reads a voucher's double-entry lines the way an accountant would: which line
 * is the party, which are tax, which are the bank/cash leg. Used only to lay out
 * the printable document — it never changes what is posted.
 */

export interface VoucherLine {
  id?: string;
  ledgerId: string;
  entryType: 'DEBIT' | 'CREDIT';
  amount: number;
  narration?: string | null;
  ledger?: {
    id: string;
    code: string;
    name: string;
    groupName?: string | null;
    groupNature?: string | null;
    groupSystemKey?: string | null;
    isBankOrCash?: boolean;
    gstTaxType?: string | null;
  };
}

export type TaxKind = 'CGST' | 'SGST' | 'IGST' | 'CESS' | 'OTHER';

export interface AnalysedLine extends VoucherLine {
  role: 'PARTY' | 'TAX' | 'MONEY' | 'ROUND_OFF' | 'OTHER';
  taxKind?: TaxKind;
}

const TAX_KIND = (name: string, gstTaxType?: string | null): TaxKind | null => {
  const hay = `${gstTaxType || ''} ${name}`.toUpperCase();
  if (/IGST/.test(hay)) return 'IGST';
  if (/CGST|UTGST/.test(hay)) return 'CGST';
  if (/SGST/.test(hay)) return 'SGST';
  if (/CESS/.test(hay)) return 'CESS';
  return null;
};

export function classifyLine(line: VoucherLine): AnalysedLine {
  const l = line.ledger;
  const name = l?.name || '';
  const group = `${l?.groupName || ''} ${l?.groupSystemKey || ''}`.toUpperCase();

  if (l?.isBankOrCash || /BANK|CASH/.test(group)) return { ...line, role: 'MONEY' };
  if (/SUNDRY|DEBTOR|CREDITOR/.test(group)) return { ...line, role: 'PARTY' };

  const taxKind = TAX_KIND(name, l?.gstTaxType);
  if (taxKind && (l?.gstTaxType || /DUT|TAX|GST/.test(group))) return { ...line, role: 'TAX', taxKind };

  if (/ROUND/i.test(name)) return { ...line, role: 'ROUND_OFF' };
  return { ...line, role: 'OTHER' };
}

export const INVOICE_LIKE = ['PURCHASE', 'SALES', 'CREDIT_NOTE', 'DEBIT_NOTE'];

export const VOUCHER_TITLES: Record<string, { title: string; subtitle: string }> = {
  PURCHASE: { title: 'Purchase Invoice', subtitle: 'Purchase voucher — supplier bill booked to the books' },
  SALES: { title: 'Sales Voucher', subtitle: 'Sales voucher — posted to the books' },
  CREDIT_NOTE: { title: 'Credit Note', subtitle: 'Credit note voucher' },
  DEBIT_NOTE: { title: 'Debit Note', subtitle: 'Debit note voucher' },
  PAYMENT: { title: 'Payment Voucher', subtitle: 'Cash / bank payment voucher' },
  RECEIPT: { title: 'Receipt Voucher', subtitle: 'Cash / bank receipt voucher' },
  CONTRA: { title: 'Contra Voucher', subtitle: 'Cash / bank transfer voucher' },
  JOURNAL: { title: 'Journal Voucher', subtitle: 'Non-cash adjustment voucher' },
};

export function analyseVoucher(voucher: { voucherType: string; entries?: VoucherLine[] }) {
  const lines = (voucher.entries || []).map(classifyLine);
  const sum = (arr: AnalysedLine[]) => arr.reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const debit = sum(lines.filter((l) => l.entryType === 'DEBIT'));
  const credit = sum(lines.filter((l) => l.entryType === 'CREDIT'));

  const isInvoiceLike = INVOICE_LIKE.includes(voucher.voucherType);
  // The side the party sits on: suppliers are credited on a purchase, customers debited on a sale.
  const partySide: 'DEBIT' | 'CREDIT' =
    voucher.voucherType === 'PURCHASE' || voucher.voucherType === 'DEBIT_NOTE' ? 'CREDIT' : 'DEBIT';

  const party = lines.filter((l) => l.role === 'PARTY');
  const partyOnSide = party.filter((l) => l.entryType === partySide);
  const tax = lines.filter((l) => l.role === 'TAX');
  const money = lines.filter((l) => l.role === 'MONEY');

  const taxTotals = { CGST: 0, SGST: 0, IGST: 0, CESS: 0, OTHER: 0 } as Record<TaxKind, number>;
  for (const t of tax) {
    const sign = t.entryType === partySide ? -1 : 1;
    taxTotals[t.taxKind || 'OTHER'] += sign * (Number(t.amount) || 0);
  }
  const totalTax = Object.values(taxTotals).reduce((a, b) => a + b, 0);

  const roundOff = lines
    .filter((l) => l.role === 'ROUND_OFF')
    .reduce((s, l) => s + (l.entryType === partySide ? -1 : 1) * (Number(l.amount) || 0), 0);

  // Taxable value = the purchase / sales (non-party, non-tax, non-round-off) lines on the opposite side.
  const taxable = lines
    .filter((l) => l.role === 'OTHER' && l.entryType !== partySide)
    .reduce((s, l) => s + (Number(l.amount) || 0), 0);

  return {
    lines,
    totalDebit: debit,
    totalCredit: credit,
    isInvoiceLike,
    partySide,
    party: partyOnSide.length ? partyOnSide : party,
    tax,
    taxTotals,
    totalTax,
    roundOff,
    taxable,
    money,
    // Debit side = what the voucher is worth.
    voucherAmount: debit,
  };
}
