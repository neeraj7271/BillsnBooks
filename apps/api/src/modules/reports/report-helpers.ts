import { Decimal } from 'decimal.js';
import { QueryRunner } from 'typeorm';

/**
 * Shared building blocks for every report.
 *
 * Rules every report follows:
 *  - Only booked vouchers count: POSTED plus REVERSED. Reversing a voucher
 *    marks the original REVERSED and posts an offsetting POSTED voucher, so the
 *    pair nets to zero. Drafts and cancelled vouchers never reach a report.
 *  - Ledgers are classified by their group ancestry (seeded system keys, with a
 *    Tally group-name fallback), never by free-text matching on ledger names.
 *  - Dates are handled as ISO 'YYYY-MM-DD' strings. node-postgres parses DATE
 *    columns into JS Date objects on raw queries, so we always select
 *    to_char(...) or normalise with toIsoDate().
 */

export const BOOKED_STATUSES = ['POSTED', 'REVERSED'];
/** SQL fragment for a vouchers alias, e.g. bookedSql('v'). */
export const bookedSql = (alias: string) => `${alias}.status IN ('POSTED','REVERSED')`;

export function r2(n: Decimal.Value): number {
  return new Decimal(n || 0).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();
}

export function toIsoDate(v: unknown): string {
  if (!v) return '';
  if (v instanceof Date) {
    // pg parses DATE as local midnight, so read local parts (not UTC).
    const y = v.getFullYear();
    const m = String(v.getMonth() + 1).padStart(2, '0');
    const d = String(v.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(v).slice(0, 10);
}

export function todayIso(): string {
  return toIsoDate(new Date());
}

/** Start (1 April) of the Indian financial year containing `date`. */
export function fyStartOf(date: string): string {
  const [y, m] = date.split('-').map(Number);
  return `${m >= 4 ? y : y - 1}-04-01`;
}

export function daysBetween(fromIso: string, toIso: string): number {
  const a = Date.UTC(+fromIso.slice(0, 4), +fromIso.slice(5, 7) - 1, +fromIso.slice(8, 10));
  const b = Date.UTC(+toIso.slice(0, 4), +toIso.slice(5, 7) - 1, +toIso.slice(8, 10));
  return Math.floor((b - a) / 86_400_000);
}

export function addDays(iso: string, days: number): string {
  const t = Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) + days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Chart-of-accounts classification
// ---------------------------------------------------------------------------

export interface GroupInfo {
  id: string;
  name: string;
  nature: string;
  keys: Set<string>; // system keys of the group and all its ancestors
  names: Set<string>; // lower-cased names (and Tally names) of the group and ancestors
  affectsGrossProfit: boolean;
}

export type GroupIndex = Map<string, GroupInfo>;

/**
 * Standard (Tally) primary groups that belong to the Trading account. Used
 * when a group's affects_gross_profit flag was never set (companies created
 * before the chart-of-accounts seeder, or imported groups without system keys).
 */
const TRADING_GROUP_KEYS = new Set(['GRP_SALES_ACCOUNTS', 'GRP_PURCHASE_ACCOUNTS', 'GRP_DIRECT_INCOMES', 'GRP_DIRECT_EXPENSES', 'GRP_STOCK_IN_HAND']);
const TRADING_GROUP_NAMES = new Set(['sales accounts', 'purchase accounts', 'direct incomes', 'direct income', 'direct expenses', 'stock-in-hand', 'stock in hand', 'manufacturing expenses']);

export async function loadGroupIndex(qr: QueryRunner, tenantId: string, companyId: string): Promise<GroupIndex> {
  const rows: any[] = await qr.query(
    `SELECT id, parent_group_id AS "parentId", name, nature, system_key AS "systemKey",
            tally_group_name AS "tallyName", affects_gross_profit AS "agp"
       FROM ledger_groups WHERE tenant_id = $1 AND company_id = $2`,
    [tenantId, companyId],
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const index: GroupIndex = new Map();
  for (const g of rows) {
    const keys = new Set<string>();
    const names = new Set<string>();
    let agp = false;
    let cur: any = g;
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      if (cur.systemKey) keys.add(cur.systemKey);
      if (cur.name) names.add(String(cur.name).toLowerCase());
      if (cur.tallyName) names.add(String(cur.tallyName).toLowerCase());
      if (cur.agp || TRADING_GROUP_KEYS.has(cur.systemKey) || TRADING_GROUP_NAMES.has(String(cur.name || '').toLowerCase()) || TRADING_GROUP_NAMES.has(String(cur.tallyName || '').toLowerCase())) {
        agp = true;
      }
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    index.set(g.id, { id: g.id, name: g.name, nature: g.nature, keys, names, affectsGrossProfit: agp });
  }
  return index;
}

export interface LedgerLite {
  id: string;
  code: string;
  name: string;
  groupId: string;
  openingBalance: number;
  isBankOrCash: boolean;
  gstTaxType?: string | null;
  isActive: boolean;
}

export interface LedgerKind {
  nature: string;
  groupName: string;
  isCash: boolean;
  isBank: boolean;
  isOverdraft: boolean; // Bank OD / CC account: a negative balance is normal
  isCreditor: boolean;
  isDebtor: boolean;
  isPurchase: boolean;
  isTax: boolean;
  isDirect: boolean; // affects gross profit (Trading account)
  isCapital: boolean;
  isExpense: boolean;
}

const has = (g: GroupInfo | undefined, key: string, ...fallbackNames: string[]) =>
  !!g && (g.keys.has(key) || fallbackNames.some((n) => g.names.has(n)));

export function classifyLedger(l: LedgerLite, groups: GroupIndex): LedgerKind {
  const g = groups.get(l.groupId);
  let isCash = has(g, 'GRP_CASH_IN_HAND', 'cash-in-hand', 'cash in hand');
  let isBank = has(g, 'GRP_BANK_ACCOUNTS', 'bank accounts') || has(g, 'GRP_BANK_OD_OCC', 'bank od a/c', 'bank occ a/c');
  if (l.isBankOrCash && !isCash && !isBank) {
    // Flagged as cash/bank but filed under a custom group: decide by the flag + name.
    if (/\bcash\b/i.test(l.name) && !/cash credit/i.test(l.name)) isCash = true;
    else isBank = true;
  }
  const nature = g?.nature || 'ASSET';
  return {
    nature,
    groupName: g?.name || 'Ungrouped',
    isCash,
    isBank,
    isOverdraft: has(g, 'GRP_BANK_OD_OCC', 'bank od a/c', 'bank occ a/c'),
    isCreditor: has(g, 'GRP_SUNDRY_CREDITORS', 'sundry creditors'),
    isDebtor: has(g, 'GRP_SUNDRY_DEBTORS', 'sundry debtors'),
    isPurchase: has(g, 'GRP_PURCHASE_ACCOUNTS', 'purchase accounts'),
    isTax: has(g, 'GRP_DUTIES_AND_TAXES', 'duties & taxes', 'duties and taxes') || !!l.gstTaxType,
    isDirect: !!g?.affectsGrossProfit,
    isCapital: has(g, 'GRP_CAPITAL_ACCOUNT', 'capital account'),
    isExpense: nature === 'EXPENSE',
  };
}

export async function loadLedgers(qr: QueryRunner, tenantId: string, companyId: string): Promise<LedgerLite[]> {
  const rows: any[] = await qr.query(
    `SELECT id, code, name, group_id AS "groupId", opening_balance AS "openingBalance",
            is_bank_or_cash AS "isBankOrCash", gst_tax_type AS "gstTaxType", is_active AS "isActive"
       FROM ledgers WHERE tenant_id = $1 AND company_id = $2`,
    [tenantId, companyId],
  );
  return rows.map((r) => ({ ...r, openingBalance: Number(r.openingBalance) || 0 }));
}

/** Opening balance expressed as debit-positive (ledger opening is stored in the nature's own sign). */
export function openingAsDebit(l: LedgerLite, kind: LedgerKind): number {
  return kind.nature === 'ASSET' || kind.nature === 'EXPENSE' ? l.openingBalance : -l.openingBalance;
}

// ---------------------------------------------------------------------------
// Posted journal lines
// ---------------------------------------------------------------------------

export interface PostedLine {
  entryId: string;
  voucherId: string;
  ledgerId: string;
  isDebit: boolean;
  amount: number;
  date: string;
  voucherType: string;
  voucherNumber: string;
  narration: string;
  lineIndex: number;
}

export interface LineFilter {
  from?: string;
  to?: string;
  before?: string; // strictly before this date
  ledgerIds?: string[];
  voucherIds?: string[];
  voucherTypes?: string[];
}

/** One query for all posted journal lines of a company matching the filter, ordered chronologically. */
export async function loadPostedLines(
  qr: QueryRunner,
  tenantId: string,
  companyId: string,
  f: LineFilter = {},
): Promise<PostedLine[]> {
  const params: any[] = [tenantId, companyId];
  const where = ['je.tenant_id = $1', 'v.company_id = $2', bookedSql('v')];
  const add = (sql: string, val: any) => {
    params.push(val);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (f.from) add('v.voucher_date >= ?::date', f.from);
  if (f.to) add('v.voucher_date <= ?::date', f.to);
  if (f.before) add('v.voucher_date < ?::date', f.before);
  if (f.ledgerIds) {
    if (f.ledgerIds.length === 0) return [];
    add('je.ledger_id = ANY(?::uuid[])', f.ledgerIds);
  }
  if (f.voucherIds) {
    if (f.voucherIds.length === 0) return [];
    add('je.voucher_id = ANY(?::uuid[])', f.voucherIds);
  }
  if (f.voucherTypes) add('v.voucher_type = ANY(?::text[])', f.voucherTypes);

  const rows: any[] = await qr.query(
    `SELECT je.id AS "entryId", je.voucher_id AS "voucherId", je.ledger_id AS "ledgerId",
            je.entry_type AS "entryType", je.amount AS "amount", je.line_index AS "lineIndex",
            COALESCE(NULLIF(je.narration, ''), v.narration, '') AS "narration",
            to_char(v.voucher_date, 'YYYY-MM-DD') AS "date", v.voucher_type AS "voucherType",
            v.voucher_number AS "voucherNumber"
       FROM journal_entries je
       JOIN vouchers v ON v.id = je.voucher_id
      WHERE ${where.join(' AND ')}
      ORDER BY v.voucher_date ASC, v.created_at ASC, je.voucher_id ASC, je.line_index ASC`,
    params,
  );
  return rows.map((r) => ({
    entryId: r.entryId,
    voucherId: r.voucherId,
    ledgerId: r.ledgerId,
    isDebit: r.entryType === 'DEBIT',
    amount: Number(r.amount) || 0,
    date: r.date,
    voucherType: r.voucherType,
    voucherNumber: r.voucherNumber,
    narration: r.narration || '',
    lineIndex: Number(r.lineIndex) || 0,
  }));
}

export function groupByVoucher(lines: PostedLine[]): Map<string, PostedLine[]> {
  const m = new Map<string, PostedLine[]>();
  for (const l of lines) {
    const arr = m.get(l.voucherId);
    if (arr) arr.push(l);
    else m.set(l.voucherId, [l]);
  }
  return m;
}

/** Net debit-positive movement per ledger. */
export function netByLedger(lines: PostedLine[]): Map<string, { dr: number; cr: number }> {
  const m = new Map<string, { dr: number; cr: number }>();
  for (const l of lines) {
    const a = m.get(l.ledgerId) || { dr: 0, cr: 0 };
    if (l.isDebit) a.dr += l.amount;
    else a.cr += l.amount;
    m.set(l.ledgerId, a);
  }
  return m;
}

// ---------------------------------------------------------------------------
// Parties linked to ledgers
// ---------------------------------------------------------------------------

export interface PartyLite {
  id: string;
  name: string;
  pan?: string | null;
  gstin?: string | null;
  partyType: string;
  registrationType?: string | null;
  paymentTermsDays?: number | null;
}

/** ledgerId -> parties posting to it (via parties.ledger_id and party_ledger_links). */
export async function loadPartiesByLedger(
  qr: QueryRunner,
  tenantId: string,
  companyId: string,
): Promise<Map<string, PartyLite[]>> {
  const rows: any[] = await qr.query(
    `SELECT DISTINCT p.id, p.name, p.pan, p.gstin, p.party_type AS "partyType",
            p.registration_type AS "registrationType", p.payment_terms_days AS "paymentTermsDays",
            COALESCE(pl.ledger_id, p.ledger_id) AS "ledgerId"
       FROM parties p
       LEFT JOIN party_ledger_links pl ON pl.party_id = p.id AND pl.tenant_id = p.tenant_id
      WHERE p.tenant_id = $1 AND p.company_id = $2`,
    [tenantId, companyId],
  );
  const m = new Map<string, PartyLite[]>();
  for (const r of rows) {
    if (!r.ledgerId) continue;
    const arr = m.get(r.ledgerId) || [];
    if (!arr.some((p) => p.id === r.id)) arr.push(r);
    m.set(r.ledgerId, arr);
  }
  return m;
}

/** The party a ledger belongs to, only when the ledger is exclusive to one party. */
export function soleParty(partiesByLedger: Map<string, PartyLite[]>, ledgerId: string): PartyLite | undefined {
  const arr = partiesByLedger.get(ledgerId);
  return arr && arr.length === 1 ? arr[0] : undefined;
}

// ---------------------------------------------------------------------------
// FIFO bill-wise outstanding & ageing
// ---------------------------------------------------------------------------

/**
 * Payments/credits settle the oldest documents first, so an outstanding
 * balance sits on the newest documents. Returns each document's unpaid part.
 */
export function allocateOutstandingFifo<T extends { date: string; amount: number }>(
  docs: T[],
  outstanding: number,
): Array<T & { outstanding: number }> {
  const sorted = [...docs].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  let remaining = new Decimal(Math.max(0, outstanding));
  const out = sorted.map((d) => ({ ...d, outstanding: 0 }));
  for (let i = out.length - 1; i >= 0 && remaining.gt(0); i--) {
    const take = Decimal.min(remaining, out[i].amount);
    out[i].outstanding = take.toNumber();
    remaining = remaining.minus(take);
  }
  return out;
}

export interface AgeingBuckets {
  current_0_30: number;
  bracket_31_60: number;
  bracket_61_90: number;
  bracket_90_plus: number;
}

export function emptyBuckets(): AgeingBuckets {
  return { current_0_30: 0, bracket_31_60: 0, bracket_61_90: 0, bracket_90_plus: 0 };
}

export function addToBucket(b: AgeingBuckets, ageDays: number, amount: number) {
  if (ageDays <= 30) b.current_0_30 += amount;
  else if (ageDays <= 60) b.bracket_31_60 += amount;
  else if (ageDays <= 90) b.bracket_61_90 += amount;
  else b.bracket_90_plus += amount;
}

// ---------------------------------------------------------------------------
// Per-ledger aggregates (SQL-side, for statements over large books)
// ---------------------------------------------------------------------------

export interface LedgerMovement {
  preDr: number; // booked before `from`
  preCr: number;
  dr: number; // booked from `from` (or the beginning) up to `to`
  cr: number;
}

export async function aggregateByLedger(
  qr: QueryRunner,
  tenantId: string,
  companyId: string,
  opts: { from?: string; to: string },
): Promise<Map<string, LedgerMovement>> {
  const rows: any[] = await qr.query(
    `SELECT je.ledger_id AS "ledgerId",
            SUM(CASE WHEN $3::date IS NOT NULL AND v.voucher_date < $3::date AND je.entry_type = 'DEBIT'  THEN je.amount ELSE 0 END) AS "preDr",
            SUM(CASE WHEN $3::date IS NOT NULL AND v.voucher_date < $3::date AND je.entry_type = 'CREDIT' THEN je.amount ELSE 0 END) AS "preCr",
            SUM(CASE WHEN ($3::date IS NULL OR v.voucher_date >= $3::date) AND je.entry_type = 'DEBIT'  THEN je.amount ELSE 0 END) AS "dr",
            SUM(CASE WHEN ($3::date IS NULL OR v.voucher_date >= $3::date) AND je.entry_type = 'CREDIT' THEN je.amount ELSE 0 END) AS "cr"
       FROM journal_entries je
       JOIN vouchers v ON v.id = je.voucher_id
      WHERE je.tenant_id = $1 AND v.company_id = $2 AND ${bookedSql('v')}
        AND v.voucher_date <= $4::date
      GROUP BY je.ledger_id`,
    [tenantId, companyId, opts.from || null, opts.to],
  );
  const m = new Map<string, LedgerMovement>();
  for (const r of rows) {
    m.set(r.ledgerId, { preDr: Number(r.preDr) || 0, preCr: Number(r.preCr) || 0, dr: Number(r.dr) || 0, cr: Number(r.cr) || 0 });
  }
  return m;
}

// ---------------------------------------------------------------------------
// Receivables: invoice-wise outstanding derived from the books
// ---------------------------------------------------------------------------

export interface ReceivableInvoice {
  invoiceId: string;
  invoiceNumber: string;
  partyId: string;
  ledgerId: string | null;
  status: string;
  date: string;
  dueDate: string;
  amount: number;
  outstanding: number;
}

/** SQL condition for invoices that are real, issued tax invoices. */
export const issuedTaxInvoiceSql = (alias: string) =>
  `${alias}.status IN ('ISSUED','PAID') AND COALESCE(${alias}.document_type, 'TAX_INVOICE') = 'TAX_INVOICE'`;

/**
 * Invoice-level outstanding as at `asOf`.
 *
 * Invoices carry no paid-amount column, and receipts are posted as vouchers
 * against the customer's ledger, so the ledger balance is the source of truth:
 * each receivable ledger's closing debit balance is spread over its unpaid
 * invoices newest-first (receipts settle the oldest bills first - FIFO).
 * Invoices marked PAID (settled through a payment link) are always fully paid.
 */
export async function computeReceivables(
  qr: QueryRunner,
  tenantId: string,
  companyId: string,
  asOf: string,
): Promise<ReceivableInvoice[]> {
  const invoices: any[] = await qr.query(
    `SELECT i.id AS "invoiceId", i.invoice_number AS "invoiceNumber", i.party_id AS "partyId", i.status,
            to_char(i.invoice_date, 'YYYY-MM-DD') AS "date",
            to_char(COALESCE(i.due_date, i.invoice_date), 'YYYY-MM-DD') AS "dueDate",
            i.total_amount AS "amount",
            COALESCE(
              (SELECT je.ledger_id FROM journal_entries je
                 WHERE je.voucher_id = i.voucher_id AND je.entry_type = 'DEBIT'
                 ORDER BY je.line_index ASC LIMIT 1),
              p.ledger_id
            ) AS "ledgerId"
       FROM invoices i
       LEFT JOIN parties p ON p.id = i.party_id
      WHERE i.tenant_id = $1 AND i.company_id = $2 AND ${issuedTaxInvoiceSql('i')}
        AND i.invoice_date <= $3::date`,
    [tenantId, companyId, asOf],
  );
  const result: ReceivableInvoice[] = invoices.map((r) => ({ ...r, amount: Number(r.amount) || 0, outstanding: 0 }));

  const ledgerIds = [...new Set(result.map((r) => r.ledgerId).filter(Boolean))] as string[];
  if (ledgerIds.length === 0) {
    for (const r of result) r.outstanding = r.status === 'PAID' ? 0 : r.amount;
    return result;
  }

  const balances: any[] = await qr.query(
    `SELECT l.id AS "ledgerId", l.opening_balance AS "opening",
            COALESCE((
              SELECT SUM(CASE WHEN je.entry_type = 'DEBIT' THEN je.amount ELSE -je.amount END)
                FROM journal_entries je JOIN vouchers v ON v.id = je.voucher_id
               WHERE je.ledger_id = l.id AND ${bookedSql('v')} AND v.voucher_date <= $3::date
            ), 0) AS "net"
       FROM ledgers l
      WHERE l.id = ANY($1::uuid[]) AND l.tenant_id = $2`,
    [ledgerIds, tenantId, asOf],
  );
  // Receivable ledgers are assets: stored opening is debit-positive.
  const balanceByLedger = new Map(balances.map((b) => [b.ledgerId, (Number(b.opening) || 0) + (Number(b.net) || 0)]));

  const byLedger = new Map<string, ReceivableInvoice[]>();
  for (const r of result) {
    if (r.status === 'PAID') continue; // settled outside the ledger flow
    if (!r.ledgerId) {
      r.outstanding = r.amount;
      continue;
    }
    const arr = byLedger.get(r.ledgerId) || [];
    arr.push(r);
    byLedger.set(r.ledgerId, arr);
  }
  for (const [ledgerId, docs] of byLedger) {
    const allocated = allocateOutstandingFifo(docs, balanceByLedger.get(ledgerId) || 0);
    for (const a of allocated) {
      const target = docs.find((d) => d.invoiceId === a.invoiceId)!;
      target.outstanding = r2(a.outstanding);
    }
  }
  return result;
}
