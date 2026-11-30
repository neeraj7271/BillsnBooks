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
  onApplied,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  companyId: string;
  batchId: string;
  importType: string;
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
        setChanges(res.changes || []);
        setSelected(new Set((res.changes || []).map((c: any) => c.rowId)));
      })
      .catch((e) => setError(errText(e, 'Could not compute the tax corrections')));
  }, [open, companyId, batchId]);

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
// Row editor: an invoice / voucher form with live validation
// ---------------------------------------------------------------------------

type Draft = Record<string, string>;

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
    return {
      ...base,
      creditAmount: p.bankDirection === 'CREDIT' ? s(p.totalAmount) : '',
      debitAmount: p.bankDirection === 'DEBIT' ? s(p.totalAmount) : '',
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

export function RowEditorDialog({
  open,
  onOpenChange,
  companyId,
  batchId,
  importType,
  row,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  companyId: string;
  batchId: string;
  importType: string;
  row: any | null;
  onSaved: () => void;
}) {
  const isBank = importType === 'BANK_STATEMENT';
  const isPurchase = importType === 'PURCHASE_REGISTER';
  const [draft, setDraft] = useState<Draft>({});
  const [options, setOptions] = useState<{ companyState: string | null; ledgers: any[]; parties: any[] } | null>(null);
  const [preview, setPreview] = useState<any | null>(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    if (!open || !row) return;
    setDraft(draftFromRow(row, importType));
    setPreview(null);
    setError(null);
    apiClient
      .getImportLedgerOptions(companyId, batchId)
      .then(setOptions)
      .catch(() => setOptions({ companyState: null, ledgers: [], parties: [] }));
  }, [open, row, importType, companyId, batchId]);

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

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await apiClient.updateImportRow(companyId, batchId, row.id, draft);
      onSaved();
      onOpenChange(false);
    } catch (e) {
      setError(errText(e, 'Could not save the row'));
    } finally {
      setSaving(false);
    }
  };

  const ledgerChoices = useMemo(() => options?.ledgers || [], [options]);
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
              <FormField label={isBank ? 'Reference / cheque no' : isPurchase ? 'Bill no' : 'Invoice no'} required={!isBank}>
                <Input size="sm" value={draft.voucherNumber || ''} onChange={(e) => set('voucherNumber', e.target.value)} />
              </FormField>
              <FormField label="Date" required>
                <Input size="sm" type="date" value={draft.date || ''} onChange={(e) => set('date', e.target.value)} />
              </FormField>
            </section>

            {!isBank && (
              <section className="grid grid-cols-2 gap-3">
                <FormField label={isPurchase ? 'Vendor' : 'Customer'} required className="col-span-2">
                  <Input size="sm" list="import-party-options" value={draft.partyName || ''} onChange={(e) => pickParty(e.target.value)} placeholder="Type to search existing parties" />
                  <datalist id="import-party-options">
                    {(options?.parties || []).map((p) => (
                      <option key={`${p.ledgerId}-${p.name}`} value={p.name} />
                    ))}
                  </datalist>
                </FormField>
                <FormField label="GSTIN" hint="Leave blank for unregistered">
                  <Input size="sm" value={draft.partyGstin || ''} onChange={(e) => set('partyGstin', e.target.value.toUpperCase())} maxLength={15} />
                </FormField>
                <FormField label="Place of supply" hint={options?.companyState ? (interState ? 'Inter-state → IGST' : 'Intra-state → CGST + SGST') : undefined}>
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

            <FormField label={isBank ? 'Counter account' : 'Book to ledger'} hint={isBank ? 'Party, expense or income account for this line' : 'Matched from the party; change it to book against another ledger'}>
              <select
                value={draft.ledgerId || ''}
                onChange={(e) => set('ledgerId', e.target.value)}
                className="h-8 w-full rounded-md border border-default bg-surface px-2 text-xs text-primary"
              >
                <option value="">{isBank ? 'Choose account…' : 'Match by party name / GSTIN'}</option>
                {ledgerChoices.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.groupName})
                  </option>
                ))}
              </select>
            </FormField>

            {isBank ? (
              <section className="grid grid-cols-2 gap-3">
                <FormField label="Deposit (money in)">
                  <Input size="sm" inputMode="decimal" value={draft.creditAmount || ''} onChange={(e) => setDraft((d) => ({ ...d, creditAmount: e.target.value, debitAmount: e.target.value ? '' : d.debitAmount }))} />
                </FormField>
                <FormField label="Withdrawal (money out)">
                  <Input size="sm" inputMode="decimal" value={draft.debitAmount || ''} onChange={(e) => setDraft((d) => ({ ...d, debitAmount: e.target.value, creditAmount: e.target.value ? '' : d.creditAmount }))} />
                </FormField>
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
                  <FormField label="CGST">
                    <Input size="sm" inputMode="decimal" value={draft.cgstAmount || ''} disabled={interState} onChange={(e) => set('cgstAmount', e.target.value)} />
                  </FormField>
                  <FormField label="SGST / UTGST">
                    <Input size="sm" inputMode="decimal" value={draft.sgstAmount || ''} disabled={interState} onChange={(e) => set('sgstAmount', e.target.value)} />
                  </FormField>
                  <FormField label="IGST">
                    <Input size="sm" inputMode="decimal" value={draft.igstAmount || ''} disabled={!interState && !!options?.companyState && !!draft.placeOfSupply} onChange={(e) => set('igstAmount', e.target.value)} />
                  </FormField>
                </div>
                <div className="grid grid-cols-2 gap-3 items-end">
                  <FormField label="Invoice total" required hint={`Taxable + taxes = ${formatMoney(computedTotal)}; up to ₹1 difference is posted as round-off`}>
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
          <Button variant="primary" size="sm" loading={saving} onClick={save}>
            Save &amp; re-validate
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
