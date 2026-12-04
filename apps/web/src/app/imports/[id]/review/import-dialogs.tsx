import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  Button,
  Input,
  FormField,
  formatMoney,
} from '@platform/ui';
import { INDIAN_GST_STATES_LIST } from '@platform/shared-types';
import { apiClient } from '@/lib/api-client';
import { InvoiceDocument, LedgerPostings, ReasonList, StateBadge } from './voucher-preview';

const GST_RATES = [0, 0.1, 0.25, 1.5, 3, 5, 12, 18, 28, 40];
const errText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

// ---------------------------------------------------------------------------
// Invoice preview
// ---------------------------------------------------------------------------

export function InvoicePreviewDialog({
  open,
  onOpenChange,
  companyId,
  batchId,
  row,
  onEdit,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  companyId: string;
  batchId: string;
  row: any | null;
  onEdit?: () => void;
}) {
  const [preview, setPreview] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !row) return;
    setPreview(null);
    setError(null);
    apiClient
      .previewImportRow(companyId, batchId, row.id)
      .then(setPreview)
      .catch((e) => setError(errText(e, 'Could not load the preview')));
  }, [open, row, companyId, batchId]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>
            Row {row?.rowIndex} · {preview?.posted ? 'Posted voucher' : 'Preview — this is how it will be created'}
          </DialogTitle>
          <DialogDescription>
            {preview?.posted
              ? 'This row is already in the books.'
              : 'Nothing is saved or posted from this screen. Ledger postings below are exactly what “Approve & Post” will create.'}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 max-h-[65vh] overflow-y-auto py-1">
          {error && <div className="text-xs text-status-danger-text">{error}</div>}
          {!preview && !error && <div className="text-xs text-muted">Loading…</div>}
          {preview && (
            <>
              <div className="flex items-center gap-2">
                <StateBadge state={preview.validationState} />
              </div>
              <ReasonList state={preview.validationState} reasons={preview.errorReasons} />
              <InvoiceDocument preview={preview} />
              <LedgerPostings preview={preview} />
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          {onEdit && preview && !preview.posted && (
            <Button variant="primary" size="sm" onClick={onEdit}>
              Edit this row
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// GST auto-fix preview
// ---------------------------------------------------------------------------

const stateLabel = (code?: string) => {
  const name = code ? INDIAN_GST_STATES_LIST.find((x) => x.code === code)?.name : undefined;
  return name ? `${name} (${code})` : code || '—';
};

const taxText = (t: { cgst: number; sgst: number; igst: number }) => {
  const parts: string[] = [];
  if (t.cgst || t.sgst) parts.push(`CGST ${formatMoney(t.cgst)} + SGST ${formatMoney(t.sgst)}`);
  if (t.igst) parts.push(`IGST ${formatMoney(t.igst)}`);
  return parts.join(' + ') || 'No tax';
};

export function GstFixPreviewDialog({
  open,
  onOpenChange,
  companyId,
  batchId,
  importType,
  filterRowIds,
  onApplied,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  companyId: string;
  batchId: string;
  importType: string;
  filterRowIds?: string[] | null;
  onApplied: (fixedCount: number) => void;
}) {
  const [changes, setChanges] = useState<any[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const isPurchase = importType === 'PURCHASE_REGISTER';
  const docs = isPurchase ? 'bills' : 'invoices';
  const otherParty = isPurchase ? 'vendor' : 'customer';

  useEffect(() => {
    if (!open) return;
    setChanges(null);
    setError(null);
    apiClient
      .previewImportGstFix(companyId, batchId)
      .then((res) => {
        const all = res.changes || [];
        const scoped = filterRowIds && filterRowIds.length > 0
          ? all.filter((c: any) => filterRowIds.includes(c.rowId))
          : all;
        setChanges(scoped);
        setSelected(new Set(scoped.map((c: any) => c.rowId)));
      })
      .catch((e) => setError(errText(e, 'Could not compute the tax corrections')));
  }, [open, companyId, batchId, filterRowIds]);

  // One group per situation, e.g. "vendor in Maharashtra, you in Rajasthan → IGST".
  const groups = useMemo(() => {
    const map = new Map<string, { key: string; pos: string; company: string; toIgst: boolean; rows: any[] }>();
    for (const c of changes || []) {
      const toIgst = c.after.igst > 0;
      const key = `${c.placeOfSupply}|${c.companyState}|${toIgst}`;
      if (!map.has(key)) map.set(key, { key, pos: c.placeOfSupply, company: c.companyState, toIgst, rows: [] });
      map.get(key)!.rows.push(c);
    }
    return Array.from(map.values());
  }, [changes]);

  const companyState = changes?.[0]?.companyState;
  const selectedRows = (changes || []).filter((c) => selected.has(c.rowId));
  const taxMoved = selectedRows.reduce((s, c) => s + c.after.igst + c.after.cgst + c.after.sgst, 0);

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };
  const toggleGroup = (rows: any[], on: boolean) => {
    const next = new Set(selected);
    rows.forEach((r) => (on ? next.add(r.rowId) : next.delete(r.rowId)));
    setSelected(next);
  };

  const apply = async () => {
    setApplying(true);
    setError(null);
    try {
      const res = await apiClient.autoFixImportGst(companyId, batchId, Array.from(selected));
      onApplied(res.fixedCount);
      onOpenChange(false);
    } catch (e) {
      setError(errText(e, 'Could not apply the corrections'));
    } finally {
      setApplying(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>Fix the type of GST on {changes ? `${changes.length} ` : ''}{docs}</DialogTitle>
          <DialogDescription>
            Only the <strong>type</strong> of GST changes. The tax amount and the {isPurchase ? 'bill' : 'invoice'} total stay exactly the same.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[62vh] overflow-y-auto space-y-4 pr-1 text-xs">
          {error && <div className="text-status-danger-text">{error}</div>}
          {!changes && !error && <div className="text-muted">Checking your {docs}…</div>}
          {changes && changes.length === 0 && <div className="text-muted">Every {isPurchase ? 'bill' : 'invoice'} already has the right type of GST. Nothing to fix.</div>}

          {changes && changes.length > 0 && (
            <>
              {/* The rule, in plain words */}
              <div className="rounded-xl bg-surface-sunken p-3 space-y-1.5 text-secondary">
                <div className="font-semibold text-primary">How GST works here</div>
                <div>
                  • {otherParty === 'vendor' ? 'Vendor' : 'Customer'} in the <strong>same state</strong> as your company → tax is split into <strong>CGST + SGST</strong> (half each).
                </div>
                <div>
                  • {otherParty === 'vendor' ? 'Vendor' : 'Customer'} in a <strong>different state</strong> → the whole tax is <strong>IGST</strong>.
                </div>
                <div>
                  Your company is set up in <strong>{stateLabel(companyState)}</strong>.
                </div>
              </div>

              {/* Check before applying */}
              <div className="rounded-xl border border-status-warning bg-status-warning-subtle p-3 text-status-warning-text">
                <strong>Check first:</strong> is your company really in {stateLabel(companyState)}? If not, don&apos;t apply this — correct the state in{' '}
                <a href="/settings/companies" className="underline font-semibold">
                  Settings → Companies
                </a>{' '}
                and these {docs} will be correct as they are.
              </div>

              {groups.map((g) => {
                const allOn = g.rows.every((r) => selected.has(r.rowId));
                return (
                  <div key={g.key} className="rounded-xl border border-default overflow-hidden">
                    <label className="flex items-start gap-3 bg-surface-sunken px-3 py-2.5 cursor-pointer">
                      <input type="checkbox" className="mt-0.5" checked={allOn} onChange={(e) => toggleGroup(g.rows, e.target.checked)} aria-label="Select this group" />
                      <span className="text-primary">
                        <strong>{g.rows.length} {docs}</strong> — {otherParty} in <strong>{stateLabel(g.pos)}</strong>, your company in{' '}
                        <strong>{stateLabel(g.company)}</strong>
                        {g.toIgst ? ' (different states)' : ' (same state)'}.
                        <span className="block text-secondary">
                          {g.toIgst
                            ? 'They show CGST + SGST, but a different-state purchase/sale must use IGST. The tax will be moved into IGST.'
                            : 'They show IGST, but a same-state purchase/sale must use CGST + SGST. The tax will be split half and half.'}
                        </span>
                      </span>
                    </label>
                    <table className="w-full">
                      <thead className="text-muted bg-surface">
                        <tr className="border-b border-subtle">
                          <th className="w-8" />
                          <th className="py-1.5 px-2 text-left font-semibold">{isPurchase ? 'Bill' : 'Invoice'}</th>
                          <th className="py-1.5 px-2 text-left font-semibold">Tax now</th>
                          <th className="py-1.5 px-2 text-left font-semibold">After the fix</th>
                          <th className="py-1.5 px-2 text-right font-semibold">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-subtle">
                        {g.rows.map((c) => (
                          <tr key={c.rowId} className={selected.has(c.rowId) ? '' : 'opacity-50'}>
                            <td className="py-2 px-2 text-center">
                              <input type="checkbox" aria-label={`Fix ${c.voucherNumber || `row ${c.rowIndex}`}`} checked={selected.has(c.rowId)} onChange={() => toggle(c.rowId)} />
                            </td>
                            <td className="py-2 px-2">
                              <div className="font-semibold text-primary">{c.voucherNumber || `Row ${c.rowIndex}`}</div>
                              <div className="text-muted">{c.partyName}</div>
                            </td>
                            <td className="py-2 px-2 text-status-danger-text">{taxText(c.before)}</td>
                            <td className="py-2 px-2 font-semibold text-status-success-text">{taxText(c.after)}</td>
                            <td className="py-2 px-2 text-right">
                              {formatMoney(c.after.total)}
                              <div className="text-[10px] text-muted">{c.before.total === c.after.total ? 'unchanged' : `was ${formatMoney(c.before.total)}`}</div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              })}
            </>
          )}
        </div>

        <DialogFooter className="items-center">
          {changes && changes.length > 0 && (
            <span className="mr-auto text-xs text-muted">
              {selected.size} of {changes.length} selected · {formatMoney(taxMoved)} of tax re-labelled · totals unchanged
            </span>
          )}
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" loading={applying} disabled={!changes || selected.size === 0} onClick={apply}>
            Fix {selected.size} {docs}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Total / Math fix confirmation preview
// ---------------------------------------------------------------------------

export function MathFixPreviewDialog({
  open,
  onOpenChange,
  companyId,
  batchId,
  row,
  onApplied,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  companyId: string;
  batchId: string;
  row: any | null;
  onApplied: () => void;
}) {
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!row) return null;
  const d = row.parsedData || {};
  const taxable = Number(d.taxableAmount || 0);
  const cgst = Number(d.cgstAmount || 0);
  const sgst = Number(d.sgstAmount || 0);
  const igst = Number(d.igstAmount || 0);
  const currentTotal = Number(d.totalAmount || 0);
  const newTotal = Math.round((taxable + cgst + sgst + igst) * 100) / 100;
  const diff = Math.round((newTotal - currentTotal) * 100) / 100;

  const apply = async () => {
    setApplying(true);
    setError(null);
    try {
      await apiClient.bulkFixRows(companyId, batchId, { rowIds: [row.id], targetField: 'recomputeTax' });
      onApplied();
      onOpenChange(false);
    } catch (e) {
      setError(errText(e, 'Could not recompute total'));
    } finally {
      setApplying(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Confirm Total Update · Row {row.rowIndex}</DialogTitle>
          <DialogDescription>
            Review the before and after amounts for {d.voucherNumber || 'this row'} ({d.partyName || 'Unknown Party'}).
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-xs">
          {error && <div className="text-xs text-status-danger-text">{error}</div>}
          <div className="rounded-xl border border-subtle bg-surface-sunken p-3 space-y-1.5">
            <div className="flex justify-between">
              <span className="text-secondary">Taxable Value</span>
              <span className="font-mono font-semibold text-primary">{formatMoney(taxable)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-secondary">Taxes (CGST + SGST + IGST)</span>
              <span className="font-mono font-semibold text-primary">{formatMoney(cgst + sgst + igst)}</span>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-status-danger/40 bg-status-danger-subtle/30 p-3">
              <div className="text-[10px] font-bold uppercase text-status-danger-text">Before (Current Total)</div>
              <div className="text-base font-black font-mono text-primary mt-1">{formatMoney(currentTotal)}</div>
            </div>
            <div className="rounded-xl border border-status-success/40 bg-status-success-subtle/30 p-3">
              <div className="text-[10px] font-bold uppercase text-status-success-text">After (Updated Total)</div>
              <div className="text-base font-black font-mono text-primary mt-1">{formatMoney(newTotal)}</div>
            </div>
          </div>
          <div className="text-[11px] text-muted text-right">
            Adjustment: {diff >= 0 ? `+${formatMoney(diff)}` : formatMoney(diff)}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" loading={applying} onClick={apply}>
            Confirm &amp; Update Total
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Row editor: an invoice / voucher form with live validation
// ---------------------------------------------------------------------------

type BankSplitDraft = {
  ledgerId: string;
  amount: string;
  gstRate?: string;
  gstMode?: 'INTRA' | 'INTER';
  tdsLedgerId?: string;
  tdsAmount?: string;
  note?: string;
};

type Draft = Record<string, any>;

function draftFromRow(row: any, importType: string): Draft {
  const p = row?.parsedData || {};
  const s = (v: any) => (v === undefined || v === null ? '' : String(v));
  const base: Draft = {
    voucherNumber: s(p.voucherNumber),
    date: s(p.date),
    narration: s(p.narration),
    ledgerId: s(row?.matchedLedgerId),
  };
  if (importType === 'BANK_STATEMENT') {
    const defaultMode = p.bankBookingMode || (p.bankDirection === 'CREDIT' ? 'RECEIPT' : 'PAYMENT');
    const splits: BankSplitDraft[] = Array.isArray(p.bankSplits)
      ? p.bankSplits.map((sp: any) => ({
          ledgerId: s(sp.ledgerId),
          amount: s(sp.amount),
          gstRate: s(sp.gstRate),
          gstMode: sp.gstMode === 'INTER' ? 'INTER' : 'INTRA',
          tdsLedgerId: s(sp.tdsLedgerId),
          tdsAmount: s(sp.tdsAmount),
          note: s(sp.note),
        }))
      : [];
    return {
      ...base,
      creditAmount: p.bankDirection === 'CREDIT' ? s(p.totalAmount) : '',
      debitAmount: p.bankDirection === 'DEBIT' ? s(p.totalAmount) : '',
      bankBookingMode: defaultMode,
      bankPartyLedgerId: s(p.bankPartyLedgerId),
      bankSplits: splits,
      bankGst: p.bankGst
        ? { cgst: s(p.bankGst.cgst), sgst: s(p.bankGst.sgst), igst: s(p.bankGst.igst) }
        : { cgst: '', sgst: '', igst: '' },
    };
  }
  return {
    ...base,
    partyName: s(p.partyName),
    partyGstin: s(p.partyGstin),
    placeOfSupply: s(p.placeOfSupply),
    hsnCode: s(p.hsnCode),
    taxRate: s(p.taxRate),
    taxableAmount: s(p.taxableAmount),
    cgstAmount: s(p.cgstAmount),
    sgstAmount: s(p.sgstAmount),
    igstAmount: s(p.igstAmount),
    totalAmount: s(p.totalAmount),
  };
}

const num = (v: string) => {
  const n = Number(String(v || '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const r2 = (n: number) => Math.round(n * 100) / 100;

export type BankBookingPreset = {
  mode: 'RECEIPT' | 'PAYMENT' | 'SALES' | 'CONTRA' | 'JOURNAL';
  withTds?: boolean;
  ledgerFocus?: 'INCOME' | 'EXPENSE' | 'SALES' | 'PARTY';
};

export function RowEditorDialog({
  open,
  onOpenChange,
  companyId,
  batchId,
  importType,
  row,
  bankPreset,
  onSaved,
  onSaveAndNext,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  companyId: string;
  batchId: string;
  importType: string;
  row: any | null;
  bankPreset?: BankBookingPreset | null;
  onSaved: () => void;
  onSaveAndNext?: () => Promise<void> | void;
}) {
  const isBank = importType === 'BANK_STATEMENT';
  const isPurchase = importType === 'PURCHASE_REGISTER';
  const [draft, setDraft] = useState<Draft>({});
  const [options, setOptions] = useState<{ companyState: string | null; ledgers: any[]; parties: any[] } | null>(null);
  const [preview, setPreview] = useState<any | null>(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAllLedgers, setShowAllLedgers] = useState(false);
  const [rememberRule, setRememberRule] = useState(true);
  const seq = useRef(0);

  useEffect(() => {
    if (!open || !row) return;
    const baseDraft = draftFromRow(row, importType);
    if (importType === 'BANK_STATEMENT' && bankPreset) {
      baseDraft.bankBookingMode = bankPreset.mode;
      if (bankPreset.withTds && (!Array.isArray(baseDraft.bankSplits) || baseDraft.bankSplits.length === 0)) {
        const bankAmt = baseDraft.creditAmount || baseDraft.debitAmount || '';
        baseDraft.bankSplits = [
          {
            ledgerId: baseDraft.ledgerId || '',
            amount: bankAmt,
            tdsLedgerId: '',
            tdsAmount: '',
            note: '',
          },
        ];
      }
    }
    setDraft(baseDraft);
    setPreview(null);
    setError(null);
    setShowAllLedgers(false);
    apiClient
      .getImportLedgerOptions(companyId, batchId)
      .then(setOptions)
      .catch(() => setOptions({ companyState: null, ledgers: [], parties: [] }));
  }, [open, row, importType, bankPreset, companyId, batchId]);

  // Auto-select or clear counter account when a specific booking category preset is chosen
  useEffect(() => {
    if (!open || importType !== 'BANK_STATEMENT' || !bankPreset || !options?.ledgers?.length) return;
    const list = options.ledgers;
    const focus = bankPreset.ledgerFocus;
    if (!focus && bankPreset.mode !== 'CONTRA') return;

    const matchesCategory = (l: any) => {
      const g = `${l.groupName || ''} ${l.name || ''}`.toLowerCase();
      if (bankPreset.mode === 'CONTRA') return /cash|bank/.test(g);
      if (focus === 'INCOME') return /income|revenue/.test(g) && !/sales/.test(l.groupName?.toLowerCase() || '');
      if (focus === 'EXPENSE') return /expense/.test(g);
      if (focus === 'SALES') return /sales/.test(g);
      if (focus === 'PARTY' && bankPreset.mode === 'RECEIPT') return /debtor/.test(g);
      if (focus === 'PARTY' && bankPreset.mode === 'PAYMENT') return /creditor/.test(g);
      return true;
    };

    setDraft((d) => {
      const current = list.find((l) => l.id === d.ledgerId);
      const isPartyLedger = current && /debtor|creditor/i.test(current.groupName || '');
      const preservedPartyId = d.bankPartyLedgerId || (isPartyLedger ? current.id : '');
      if (current && matchesCategory(current)) return d;
      if (focus === 'SALES') {
        const defaultSales = list.find((l) => /domestic sales|sales/i.test(l.name || ''));
        return { ...d, ledgerId: defaultSales?.id || '', bankPartyLedgerId: preservedPartyId };
      }
      // Clear mismatched pre-matched ledger (e.g. a Customer when user chose Book Income/Expense)
      // while preserving the Customer/Vendor in bankPartyLedgerId for 2-voucher linked booking.
      return { ...d, ledgerId: '', bankPartyLedgerId: preservedPartyId };
    });
  }, [open, importType, bankPreset, options]);

  // Auto-select default TDS ledger when preset requests withTds
  useEffect(() => {
    if (!open || importType !== 'BANK_STATEMENT' || !bankPreset?.withTds || !options?.ledgers?.length) return;
    const isCredit = row?.parsedData?.bankDirection === 'CREDIT';
    const defaultTds = options.ledgers.find((l) =>
      isCredit ? /tds receivable/i.test(l.name || '') : /tds payable/i.test(l.name || ''),
    );
    if (!defaultTds) return;
    setDraft((d) => {
      const splits: BankSplitDraft[] = Array.isArray(d.bankSplits) ? d.bankSplits : [];
      if (splits.length === 0 || splits[0].tdsLedgerId) return d;
      return {
        ...d,
        bankSplits: splits.map((sp, i) => (i === 0 ? { ...sp, tdsLedgerId: defaultTds.id } : sp)),
      };
    });
  }, [open, importType, bankPreset, options, row]);

  // Live validation of the unsaved draft (debounced; stale responses ignored).
  useEffect(() => {
    if (!open || !row || Object.keys(draft).length === 0) return;
    const my = ++seq.current;
    setChecking(true);
    const t = setTimeout(() => {
      apiClient
        .previewImportRow(companyId, batchId, row.id, draft)
        .then((p) => my === seq.current && setPreview(p))
        .catch((e) => my === seq.current && setError(errText(e, 'Could not check the row')))
        .finally(() => my === seq.current && setChecking(false));
    }, 400);
    return () => clearTimeout(t);
  }, [draft, open, row, companyId, batchId]);

  const set = (k: string, v: string) => {
    setError(null);
    setDraft((d) => ({ ...d, [k]: v }));
  };

  const interState = !!draft.placeOfSupply && !!options?.companyState && draft.placeOfSupply !== options.companyState;
  const taxTotal = r2(num(draft.cgstAmount) + num(draft.sgstAmount) + num(draft.igstAmount));
  const computedTotal = r2(num(draft.taxableAmount) + taxTotal);

  /** Fills CGST/SGST or IGST from taxable × rate, by place of supply. */
  const calculateTaxes = () => {
    const rate = num(draft.taxRate);
    const tax = r2((num(draft.taxableAmount) * rate) / 100);
    if (interState) {
      setDraft((d) => ({ ...d, igstAmount: String(tax), cgstAmount: '0', sgstAmount: '0', totalAmount: String(r2(num(d.taxableAmount) + tax)) }));
    } else {
      const half = Math.floor((tax / 2) * 100) / 100;
      setDraft((d) => ({ ...d, cgstAmount: String(half), sgstAmount: String(r2(tax - half)), igstAmount: '0', totalAmount: String(r2(num(d.taxableAmount) + tax)) }));
    }
  };

  const pickParty = (name: string) => {
    const p = options?.parties.find((x) => x.name.toLowerCase() === name.trim().toLowerCase());
    setDraft((d) => ({
      ...d,
      partyName: name,
      ...(p ? { ledgerId: p.ledgerId, partyGstin: d.partyGstin || p.gstin || '' } : {}),
    }));
  };

  const save = async (goNext = false) => {
    setSaving(true);
    setError(null);
    try {
      const payload = isBank ? { ...draft, rememberRule } : draft;
      await apiClient.updateImportRow(companyId, batchId, row.id, payload);
      if (goNext && onSaveAndNext) {
        await onSaveAndNext();
      } else {
        onSaved();
        onOpenChange(false);
      }
    } catch (e) {
      setError(errText(e, 'Could not save the row'));
    } finally {
      setSaving(false);
    }
  };

  const matchedPartyGstin = useMemo(() => {
    const name = (draft.partyName || '').trim().toLowerCase();
    if (!name) return null;
    return options?.parties.find((x) => x.name.toLowerCase() === name && x.gstin)?.gstin || null;
  }, [draft.partyName, options]);

  const fieldErrors = useMemo(() => {
    const reasons: string[] = Array.isArray(preview?.errorReasons)
      ? preview.errorReasons
      : Array.isArray(row?.errorReasons)
      ? row.errorReasons
      : [];
    const pick = (re: RegExp) => reasons.find((r) => re.test(r));
    return {
      voucherNumber: pick(/invoice\s*no|bill\s*no|voucher\s*no|duplicate/i),
      date: pick(/date|financial year|period|locked/i),
      partyName: pick(/party|vendor|customer/i),
      partyGstin: pick(/gstin/i),
      placeOfSupply: pick(/place of supply|state code/i),
      ledgerId: pick(/ledger|unmatched|master/i),
      tax: pick(/cgst|sgst|igst|inter-state|intra-state/i),
      totalAmount: pick(/total|sum|math|unbalanced|taxable/i),
    };
  }, [preview, row]);

  const ledgerChoices = useMemo(() => {
    const list = options?.ledgers || [];
    if (!isBank || showAllLedgers) return list;

    const mode = draft.bankBookingMode || bankPreset?.mode;
    const focus = bankPreset?.ledgerFocus;

    const matches = (l: any) => {
      const g = `${l.groupName || ''}`.toLowerCase();
      const n = `${l.name || ''}`.toLowerCase();
      if (mode === 'CONTRA') return /cash|bank/.test(g);
      if (focus === 'EXPENSE') return /expense|purchase/.test(g);
      if (focus === 'INCOME') return /income|revenue/.test(g);
      if (focus === 'SALES' || mode === 'SALES') return /sales|income/.test(g) || /sales/.test(n);
      if (focus === 'PARTY' && mode === 'RECEIPT') return /debtor/.test(g);
      if (focus === 'PARTY' && mode === 'PAYMENT') return /creditor/.test(g);
      return true;
    };

    const filtered = list.filter(matches);
    return filtered.length > 0 ? filtered : list;
  }, [options, isBank, showAllLedgers, draft.bankBookingMode, bankPreset]);

  const bankExplanation = useMemo(() => {
    if (!isBank) return null;
    const mode = draft.bankBookingMode || 'RECEIPT';
    const focus = bankPreset?.ledgerFocus;
    const hasSplits = Array.isArray(draft.bankSplits) && draft.bankSplits.length > 0;
    if (mode === 'SALES') {
      return {
        title: 'Direct Bank Sale (with GST)',
        desc: 'Debits Bank for the total deposit, Credits Sales for taxable value, and Credits Output CGST+SGST or IGST.',
      };
    }
    if (mode === 'CONTRA') {
      return {
        title: 'Contra Transfer (Cash / Bank)',
        desc: 'Moves funds between your Cash and Bank accounts with no Profit & Loss impact.',
      };
    }
    if (mode === 'JOURNAL') {
      return {
        title: 'Journal Entry from Bank Line',
        desc: 'Records a multi-leg adjustment, expense/income split, or TDS entry tied to this bank transaction.',
      };
    }
    if (mode === 'PAYMENT') {
      if (focus === 'EXPENSE') {
        return {
          title: 'Book Expense (Money Out)',
          desc: 'Debits your chosen Expense ledger (e.g. Rent, Travel, Utilities, Fees) and Credits your Bank account.',
        };
      }
      return {
        title: hasSplits ? 'Vendor / Expense Payment with TDS or Split' : 'Vendor Payment (Money Out)',
        desc: hasSplits
          ? 'Allocate this payout across one or more vendors/expenses. Enter Gross ₹ and TDS deducted; Net (Gross − TDS) must equal the Bank amount.'
          : 'Debits the Vendor ledger (or Expense) and Credits your Bank account.',
      };
    }
    if (focus === 'INCOME') {
      return {
        title: 'Book Direct Income (Money In)',
        desc: 'Debits your Bank account and Credits your chosen Income ledger (e.g. Interest, Commission, Discount Received).',
      };
    }
    return {
      title: hasSplits ? 'Customer Receipt with TDS or Multi-Customer Split' : 'Customer Receipt (Money In)',
      desc: hasSplits
        ? 'Allocate this receipt across one or more customers/incomes. Enter Gross ₹ and TDS deducted by customer; Net (Gross − TDS) must equal the Bank amount.'
        : 'Debits your Bank account and Credits the Customer ledger (or Income).',
    };
  }, [isBank, draft.bankBookingMode, draft.bankSplits, bankPreset]);
  const title = isBank ? 'Bank transaction' : isPurchase ? 'Purchase bill' : 'Sales invoice';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>
            Edit {title} · row {row?.rowIndex}
          </DialogTitle>
          <DialogDescription>Changes are checked as you type. Saving re-validates the whole batch (duplicates included).</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 max-h-[70vh] overflow-y-auto py-1">
          {/* Form */}
          <div className="lg:col-span-3 space-y-4 text-xs">
            <section className="grid grid-cols-2 gap-3">
              <FormField label={isBank ? 'Reference / cheque no' : isPurchase ? 'Bill no' : 'Invoice no'} required={!isBank} error={fieldErrors.voucherNumber}>
                <Input size="sm" value={draft.voucherNumber || ''} onChange={(e) => set('voucherNumber', e.target.value)} />
              </FormField>
              <FormField label="Date" required error={fieldErrors.date}>
                <Input size="sm" type="date" value={draft.date || ''} onChange={(e) => set('date', e.target.value)} />
              </FormField>
            </section>

            {!isBank && (
              <section className="grid grid-cols-2 gap-3">
                <FormField label={isPurchase ? 'Vendor' : 'Customer'} required className="col-span-2" error={fieldErrors.partyName}>
                  <Input size="sm" list="import-party-options" value={draft.partyName || ''} onChange={(e) => pickParty(e.target.value)} placeholder="Type to search existing parties" />
                  <datalist id="import-party-options">
                    {(options?.parties || []).map((p) => (
                      <option key={`${p.ledgerId}-${p.name}`} value={p.name} />
                    ))}
                  </datalist>
                </FormField>
                <FormField label="GSTIN" hint="Leave blank for unregistered" error={fieldErrors.partyGstin}>
                  <div className="space-y-1.5">
                    <Input size="sm" value={draft.partyGstin || ''} onChange={(e) => set('partyGstin', e.target.value.toUpperCase())} maxLength={15} />
                    {fieldErrors.partyGstin && matchedPartyGstin && matchedPartyGstin !== draft.partyGstin && (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => set('partyGstin', matchedPartyGstin)}
                      >
                        Use party&apos;s GSTIN ({matchedPartyGstin})
                      </Button>
                    )}
                  </div>
                </FormField>
                <FormField label="Place of supply" hint={options?.companyState ? (interState ? 'Inter-state → IGST' : 'Intra-state → CGST + SGST') : undefined} error={fieldErrors.placeOfSupply}>
                  <select
                    value={draft.placeOfSupply || ''}
                    onChange={(e) => set('placeOfSupply', e.target.value)}
                    className="h-8 w-full rounded-md border border-default bg-surface px-2 text-xs text-primary"
                  >
                    <option value="">From GSTIN / not set</option>
                    {INDIAN_GST_STATES_LIST.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.code} – {s.name}
                      </option>
                    ))}
                  </select>
                </FormField>
              </section>
            )}

            {!isBank && (
              <FormField label="Book to ledger" hint="Matched from the party; change it to book against another ledger" error={fieldErrors.ledgerId}>
                <select
                  value={draft.ledgerId || ''}
                  onChange={(e) => set('ledgerId', e.target.value)}
                  className="h-8 w-full rounded-md border border-default bg-surface px-2 text-xs text-primary"
                >
                  <option value="">Match by party name / GSTIN</option>
                  {ledgerChoices.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name} ({l.groupName})
                    </option>
                  ))}
                </select>
              </FormField>
            )}

            {isBank ? (
              <section className="space-y-3 rounded-xl border border-subtle p-3">
                {bankExplanation && (
                  <div className="rounded-lg border border-brand/25 bg-brand-subtle/25 px-3 py-2">
                    <div className="text-xs font-bold text-primary">{bankExplanation.title}</div>
                    <div className="text-[11px] text-secondary mt-0.5">{bankExplanation.desc}</div>
                  </div>
                )}
                <div className="grid grid-cols-3 gap-3">
                  <FormField label="Booking mode">
                    <select
                      value={draft.bankBookingMode || 'RECEIPT'}
                      onChange={(e) => set('bankBookingMode', e.target.value)}
                      className="h-8 w-full rounded-md border border-default bg-surface px-2 text-xs text-primary"
                    >
                      <option value="RECEIPT">Receipt (Customer / Income)</option>
                      <option value="PAYMENT">Payment (Vendor / Expense)</option>
                      <option value="SALES">Direct Bank Sale (GST)</option>
                      <option value="CONTRA">Contra (Cash / Bank)</option>
                      <option value="JOURNAL">Journal (Expense / Income / TDS)</option>
                    </select>
                  </FormField>
                  <FormField label="Deposit (money in)">
                    <Input size="sm" inputMode="decimal" value={draft.creditAmount || ''} onChange={(e) => setDraft((d) => ({ ...d, creditAmount: e.target.value, debitAmount: e.target.value ? '' : d.debitAmount }))} />
                  </FormField>
                  <FormField label="Withdrawal (money out)">
                    <Input size="sm" inputMode="decimal" value={draft.debitAmount || ''} onChange={(e) => setDraft((d) => ({ ...d, debitAmount: e.target.value, creditAmount: e.target.value ? '' : d.creditAmount }))} />
                  </FormField>
                </div>

                {/* Single vs Multi-Customer/Vendor/Expense Split */}
                {(() => {
                  const bankAmt = r2(num(draft.creditAmount) || num(draft.debitAmount));
                  const splits: BankSplitDraft[] = Array.isArray(draft.bankSplits) ? draft.bankSplits : [];
                  const isSplit = splits.length > 0;
                  const netAllocated = r2(splits.reduce((s, sp) => s + num(sp.amount) - num(sp.tdsAmount || ''), 0));
                  const remaining = r2(bankAmt - netAllocated);
                  const tdsLedgers = ledgerChoices.filter((l) => /tds/i.test(l.name || '') || /tax|duties|asset/i.test(l.groupName || ''));

                  const updateSplit = (idx: number, patch: Partial<BankSplitDraft>) => {
                    const next = splits.map((sp, i) => (i === idx ? { ...sp, ...patch } : sp));
                    setDraft((d) => ({ ...d, bankSplits: next }));
                  };

                  return (
                    <div className="space-y-2 border-t border-subtle pt-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold text-primary">
                          {isSplit ? `Split across ${splits.length} customer / vendor / ledger(s)` : 'Single account (or split across multiple customers/expenses)'}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {isSplit && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              onClick={() => setDraft((d) => ({ ...d, bankSplits: [] }))}
                            >
                              Use single account
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            onClick={() =>
                              setDraft((d) => ({
                                ...d,
                                bankSplits: [
                                  ...splits,
                                  {
                                    ledgerId: !isSplit && d.ledgerId ? d.ledgerId : '',
                                    amount: !isSplit ? String(bankAmt || '') : remaining > 0 ? String(remaining) : '',
                                    tdsLedgerId: '',
                                    tdsAmount: '',
                                    note: '',
                                  },
                                ],
                              }))
                            }
                          >
                            + Add Split Line
                          </Button>
                        </div>
                      </div>

                      {draft.bankBookingMode !== 'CONTRA' && (
                        <FormField
                          label="Link to Party (for 2-voucher Booking + Receipt/Payment)"
                          hint="Optional: when a Customer/Vendor is linked, posts both the Booking voucher and the Bank Receipt/Payment voucher"
                        >
                          <select
                            value={draft.bankPartyLedgerId || ''}
                            onChange={(e) => set('bankPartyLedgerId', e.target.value)}
                            className="h-7 w-full rounded-md border border-default bg-surface px-2 text-xs text-primary"
                          >
                            <option value="">-- Direct 1-voucher (no separate Party) --</option>
                            {(options?.ledgers || [])
                              .filter((l: any) => /debtor|creditor/i.test(l.groupName || ''))
                              .map((l: any) => (
                                <option key={l.id} value={l.id}>
                                  {l.name} ({l.groupName})
                                </option>
                              ))}
                          </select>
                        </FormField>
                      )}

                      {!isSplit ? (
                        <>
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-medium text-secondary">
                              {showAllLedgers
                                ? 'Showing all company ledgers'
                                : bankPreset?.ledgerFocus === 'INCOME'
                                ? 'Filtered to Income ledgers'
                                : bankPreset?.ledgerFocus === 'EXPENSE'
                                ? 'Filtered to Expense ledgers'
                                : bankPreset?.ledgerFocus === 'SALES' || draft.bankBookingMode === 'SALES'
                                ? 'Filtered to Sales ledgers'
                                : draft.bankBookingMode === 'CONTRA'
                                ? 'Filtered to Cash & Bank ledgers'
                                : bankPreset?.ledgerFocus === 'PARTY' && draft.bankBookingMode === 'RECEIPT'
                                ? 'Filtered to Customers (Sundry Debtors)'
                                : bankPreset?.ledgerFocus === 'PARTY' && draft.bankBookingMode === 'PAYMENT'
                                ? 'Filtered to Vendors (Sundry Creditors)'
                                : 'All mappable ledgers'}
                            </span>
                            <button
                              type="button"
                              onClick={() => setShowAllLedgers((v) => !v)}
                              className="text-[11px] font-semibold text-brand-text hover:underline"
                            >
                              {showAllLedgers ? 'Filter by category' : 'Show all ledgers'}
                            </button>
                          </div>
                          <FormField label="Counter account" hint="Select the account to post against" error={fieldErrors.ledgerId}>
                            <select
                              value={draft.ledgerId || ''}
                              onChange={(e) => set('ledgerId', e.target.value)}
                              className="h-8 w-full rounded-md border border-default bg-surface px-2 text-xs text-primary"
                            >
                              <option value="">Choose account…</option>
                              {ledgerChoices.map((l) => (
                                <option key={l.id} value={l.id}>
                                  {l.name} ({l.groupName})
                                </option>
                              ))}
                            </select>
                          </FormField>
                          {draft.bankBookingMode === 'SALES' && (
                            <div className="grid grid-cols-3 gap-2 pt-1">
                              <FormField label="Output CGST">
                                <Input size="sm" inputMode="decimal" value={draft.bankGst?.cgst || ''} onChange={(e) => setDraft((d) => ({ ...d, bankGst: { ...(d.bankGst || {}), cgst: e.target.value } }))} />
                              </FormField>
                              <FormField label="Output SGST">
                                <Input size="sm" inputMode="decimal" value={draft.bankGst?.sgst || ''} onChange={(e) => setDraft((d) => ({ ...d, bankGst: { ...(d.bankGst || {}), sgst: e.target.value } }))} />
                              </FormField>
                              <FormField label="Output IGST">
                                <Input size="sm" inputMode="decimal" value={draft.bankGst?.igst || ''} onChange={(e) => setDraft((d) => ({ ...d, bankGst: { ...(d.bankGst || {}), igst: e.target.value } }))} />
                              </FormField>
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between text-[11px] px-2 py-1 rounded bg-surface-sunken">
                            <span>Bank amount: <strong>{formatMoney(bankAmt)}</strong></span>
                            <span>Net allocated: <strong>{formatMoney(netAllocated)}</strong></span>
                            <span className={Math.abs(remaining) <= 0.01 ? 'text-status-success-text font-bold' : 'text-status-danger-text font-bold'}>
                              Remaining: {formatMoney(remaining)}
                            </span>
                          </div>
                          {splits.map((sp, idx) => (
                            <div key={idx} className="grid grid-cols-12 gap-1.5 items-end border border-subtle rounded-lg p-2 bg-surface">
                              <div className="col-span-4">
                                <label className="block text-[10px] text-muted mb-0.5">Sales / Income / Expense / Party</label>
                                <select
                                  value={sp.ledgerId}
                                  onChange={(e) => updateSplit(idx, { ledgerId: e.target.value })}
                                  className="h-7 w-full rounded border border-default bg-surface px-1.5 text-[11px] text-primary"
                                >
                                  <option value="">Choose account…</option>
                                  {(options?.ledgers || []).map((l) => (
                                    <option key={l.id} value={l.id}>
                                      {l.name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div className="col-span-2">
                                <label className="block text-[10px] text-muted mb-0.5">Gross ₹</label>
                                <Input size="sm" inputMode="decimal" value={sp.amount} onChange={(e) => updateSplit(idx, { amount: e.target.value })} />
                              </div>
                              <div className="col-span-2">
                                <label className="block text-[10px] text-muted mb-0.5">GST %</label>
                                <select
                                  value={sp.gstRate || ''}
                                  onChange={(e) => updateSplit(idx, { gstRate: e.target.value })}
                                  className="h-7 w-full rounded border border-default bg-surface px-1 text-[11px] text-primary"
                                >
                                  <option value="">0%</option>
                                  <option value="5">5%</option>
                                  <option value="12">12%</option>
                                  <option value="18">18%</option>
                                  <option value="28">28%</option>
                                </select>
                              </div>
                              <div className="col-span-2">
                                <label className="block text-[10px] text-muted mb-0.5">TDS Ledger</label>
                                <select
                                  value={sp.tdsLedgerId || ''}
                                  onChange={(e) => updateSplit(idx, { tdsLedgerId: e.target.value })}
                                  className="h-7 w-full rounded border border-default bg-surface px-1 text-[11px] text-primary"
                                >
                                  <option value="">No TDS</option>
                                  {tdsLedgers.map((l) => (
                                    <option key={l.id} value={l.id}>
                                      {l.name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div className="col-span-1">
                                <label className="block text-[10px] text-muted mb-0.5">TDS ₹</label>
                                <Input size="sm" inputMode="decimal" value={sp.tdsAmount || ''} onChange={(e) => updateSplit(idx, { tdsAmount: e.target.value })} />
                              </div>
                              <div className="col-span-1 flex justify-end">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="xs"
                                  onClick={() => setDraft((d) => ({ ...d, bankSplits: splits.filter((_, i) => i !== idx) }))}
                                >
                                  ✕
                                </Button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </section>
            ) : (
              <section className="space-y-3 rounded-xl border border-subtle p-3">
                <div className="grid grid-cols-3 gap-3">
                  <FormField label="HSN / SAC">
                    <Input size="sm" value={draft.hsnCode || ''} onChange={(e) => set('hsnCode', e.target.value)} />
                  </FormField>
                  <FormField label="Taxable value" required>
                    <Input size="sm" inputMode="decimal" value={draft.taxableAmount || ''} onChange={(e) => set('taxableAmount', e.target.value)} />
                  </FormField>
                  <FormField label="GST rate">
                    <select
                      value={draft.taxRate || ''}
                      onChange={(e) => set('taxRate', e.target.value)}
                      className="h-8 w-full rounded-md border border-default bg-surface px-2 text-xs text-primary"
                    >
                      <option value="">—</option>
                      {GST_RATES.map((r) => (
                        <option key={r} value={String(r)}>
                          {r}%
                        </option>
                      ))}
                    </select>
                  </FormField>
                </div>
                <div className="flex justify-end">
                  <Button variant="outline" size="xs" disabled={!draft.taxRate || !draft.taxableAmount} onClick={calculateTaxes}>
                    Calculate taxes from rate
                  </Button>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <FormField label="CGST" error={fieldErrors.tax}>
                    <Input size="sm" inputMode="decimal" value={draft.cgstAmount || ''} disabled={interState} onChange={(e) => set('cgstAmount', e.target.value)} />
                  </FormField>
                  <FormField label="SGST / UTGST" error={fieldErrors.tax}>
                    <Input size="sm" inputMode="decimal" value={draft.sgstAmount || ''} disabled={interState} onChange={(e) => set('sgstAmount', e.target.value)} />
                  </FormField>
                  <FormField label="IGST" error={fieldErrors.tax}>
                    <Input size="sm" inputMode="decimal" value={draft.igstAmount || ''} disabled={!interState && !!options?.companyState && !!draft.placeOfSupply} onChange={(e) => set('igstAmount', e.target.value)} />
                  </FormField>
                </div>
                <div className="grid grid-cols-2 gap-3 items-end">
                  <FormField label="Invoice total" required hint={`Taxable + taxes = ${formatMoney(computedTotal)}; up to ₹1 difference is posted as round-off`} error={fieldErrors.totalAmount}>
                    <Input size="sm" inputMode="decimal" value={draft.totalAmount || ''} onChange={(e) => set('totalAmount', e.target.value)} />
                  </FormField>
                  <Button variant="outline" size="xs" onClick={() => set('totalAmount', String(computedTotal))}>
                    Use taxable + taxes
                  </Button>
                </div>
              </section>
            )}

            <FormField label="Narration">
              <Input size="sm" value={draft.narration || ''} onChange={(e) => set('narration', e.target.value)} maxLength={500} />
            </FormField>

            {isBank && !(Array.isArray(draft.bankSplits) && draft.bankSplits.length > 0) && (
              <label className="flex items-center gap-2 text-xs text-secondary cursor-pointer select-none pt-1">
                <input
                  type="checkbox"
                  checked={rememberRule}
                  onChange={(e) => setRememberRule(e.target.checked)}
                  className="rounded border-border text-brand focus:ring-brand"
                />
                <span>Remember this ledger &amp; booking mode for future statements</span>
              </label>
            )}
          </div>

          {/* Live result */}
          <div className="lg:col-span-2 space-y-3">
            <div className="flex items-center gap-2 text-xs">
              {preview ? <StateBadge state={preview.validationState} /> : null}
              {checking && <span className="text-muted">Checking…</span>}
            </div>
            {error && <div className="text-xs text-status-danger-text">{error}</div>}
            {preview && <ReasonList state={preview.validationState} reasons={preview.errorReasons} />}
            {preview && <LedgerPostings preview={preview} />}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          {onSaveAndNext && (
            <Button variant="outline" size="sm" loading={saving} onClick={() => save(true)}>
              Save &amp; Next Issue →
            </Button>
          )}
          <Button variant="primary" size="sm" loading={saving} onClick={() => save(false)}>
            Save &amp; re-validate
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
