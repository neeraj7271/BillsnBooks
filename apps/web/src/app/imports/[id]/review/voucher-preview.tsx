import React from 'react';
import { Badge, formatMoney } from '@platform/ui';
import { INDIAN_GST_STATES_LIST } from '@platform/shared-types';

const stateName = (code?: string | null) =>
  (code && INDIAN_GST_STATES_LIST.find((s) => s.code === code)?.name) || code || '—';

const DOC_TITLE: Record<string, string> = {
  SALES_REGISTER: 'Tax Invoice',
  PURCHASE_REGISTER: 'Purchase Bill',
};

export function StateBadge({ state }: { state?: string }) {
  const variant = state === 'GREEN' ? 'success' : state === 'YELLOW' ? 'warning' : state === 'BLUE' ? 'info' : 'danger';
  const label = state === 'GREEN' ? 'Ready to post' : state === 'YELLOW' ? 'Needs a ledger' : state === 'BLUE' ? 'High value – confirm' : 'Blocked';
  return (
    <Badge variant={variant as any} size="xs" dot>
      {label}
    </Badge>
  );
}

/** The document a staged row will become, laid out like the printed invoice / voucher. */
export function InvoiceDocument({ preview }: { preview: any }) {
  const d = preview?.document || {};
  const c = preview?.company || {};
  const isBank = preview?.importType === 'BANK_STATEMENT';
  const isPurchase = preview?.importType === 'PURCHASE_REGISTER';
  const taxes = [
    ['CGST', d.cgstAmount],
    ['SGST', d.sgstAmount],
    ['IGST', d.igstAmount],
  ].filter(([, v]) => Number(v) > 0) as [string, number][];

  if (isBank) {
    const moneyIn = d.bankDirection === 'CREDIT';
    return (
      <div className="rounded-xl border border-default bg-surface p-5 text-xs space-y-3">
        <div className="flex justify-between">
          <div>
            <div className="text-sm font-bold text-primary">{c.name}</div>
            <div className="text-muted">{moneyIn ? 'Receipt Voucher' : 'Payment Voucher'}</div>
          </div>
          <div className="text-right">
            <div>Ref: <span className="font-mono">{d.voucherNumber || '—'}</span></div>
            <div>Date: {d.date || '—'}</div>
          </div>
        </div>
        <div className="border-t border-subtle pt-3 grid grid-cols-2 gap-2">
          <div>
            <div className="text-muted">{moneyIn ? 'Received from' : 'Paid to'}</div>
            <div className="font-semibold text-primary">{d.matchedLedgerName || 'Account not chosen'}</div>
          </div>
          <div className="text-right">
            <div className="text-muted">Amount</div>
            <div className="text-lg font-bold text-primary">{formatMoney(d.totalAmount || 0)}</div>
          </div>
        </div>
        {d.narration && <div className="text-secondary">Narration: {d.narration}</div>}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-default bg-surface p-5 text-xs space-y-4">
      <div className="flex justify-between gap-4">
        <div>
          <div className="text-sm font-bold text-primary">{isPurchase ? d.partyName || '—' : c.name}</div>
          <div className="text-muted">
            {isPurchase ? `GSTIN ${d.partyGstin || 'Unregistered'}` : `GSTIN ${c.gstin || '—'} · ${stateName(c.stateCode)}`}
          </div>
        </div>
        <div className="text-right">
          <div className="text-sm font-bold uppercase tracking-wide text-primary">{DOC_TITLE[preview?.importType] || 'Invoice'}</div>
          <div>
            No: <span className="font-mono">{d.voucherNumber || '—'}</span>
          </div>
          <div>Date: {d.date || '—'}</div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 border-t border-subtle pt-3">
        <div>
          <div className="text-muted">{isPurchase ? 'Billed to' : 'Bill to'}</div>
          <div className="font-semibold text-primary">{isPurchase ? c.name : d.partyName || '—'}</div>
          <div className="text-muted">
            {isPurchase ? `GSTIN ${c.gstin || '—'}` : `GSTIN ${d.partyGstin || 'Unregistered'}`}
          </div>
          <div className="text-muted">
            Ledger: <span className="text-secondary">{d.matchedLedgerName || 'not matched'}</span>
          </div>
        </div>
        <div className="text-right">
          <div className="text-muted">Place of supply</div>
          <div className="font-semibold text-primary">
            {stateName(d.placeOfSupply)} {d.placeOfSupply ? `(${d.placeOfSupply})` : ''}
          </div>
          <div className="text-muted">
            {d.placeOfSupply && c.stateCode ? (d.placeOfSupply === c.stateCode ? 'Intra-state' : 'Inter-state') : ''}
          </div>
        </div>
      </div>

      <table className="w-full border-t border-subtle">
        <thead className="text-muted">
          <tr>
            <th className="py-2 text-left font-semibold">Description</th>
            <th className="py-2 text-left font-semibold">HSN/SAC</th>
            <th className="py-2 text-right font-semibold">Taxable</th>
            <th className="py-2 text-right font-semibold">GST</th>
            <th className="py-2 text-right font-semibold">Amount</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-t border-subtle">
            <td className="py-2 text-primary">{d.narration || (isPurchase ? 'Purchases' : 'Sales')}</td>
            <td className="py-2 font-mono">{d.hsnCode || '—'}</td>
            <td className="py-2 text-right">{formatMoney(d.taxableAmount || 0)}</td>
            <td className="py-2 text-right">{d.taxRate !== undefined ? `${d.taxRate}%` : '—'}</td>
            <td className="py-2 text-right">{formatMoney((d.totalAmount || 0) - (d.roundOff || 0))}</td>
          </tr>
        </tbody>
      </table>

      <div className="ml-auto w-64 space-y-1 border-t border-subtle pt-2">
        <Row label="Taxable value" value={d.taxableAmount} />
        {taxes.map(([k, v]) => (
          <Row key={k} label={k} value={v} />
        ))}
        {Number(d.roundOff || 0) !== 0 && <Row label="Round off" value={d.roundOff} />}
        <div className="flex justify-between border-t border-subtle pt-1 text-sm font-bold text-primary">
          <span>Total</span>
          <span>{formatMoney(d.totalAmount || 0)}</span>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex justify-between text-secondary">
      <span>{label}</span>
      <span>{formatMoney(Number(value) || 0)}</span>
    </div>
  );
}

/** The journal entries posting will create (or why it cannot). */
export function LedgerPostings({ preview }: { preview: any }) {
  if (!preview) return null;
  const vouchers: any[] =
    Array.isArray(preview.vouchers) && preview.vouchers.length > 0
      ? preview.vouchers
      : preview.voucher
      ? [preview.voucher]
      : [];

  if (vouchers.length === 0) {
    return (
      <div className="rounded-xl border border-status-danger bg-status-danger-subtle p-3 text-xs text-status-danger-text">
        Cannot build the voucher yet: {preview.voucherError}
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {vouchers.map((v, vIdx) => {
        const entries: any[] = v.entries || [];
        const dr = entries.filter((e) => e.side === 'DEBIT').reduce((s, e) => s + e.amount, 0);
        const cr = entries.filter((e) => e.side === 'CREDIT').reduce((s, e) => s + e.amount, 0);
        const label =
          vouchers.length > 1
            ? `Voucher ${vIdx + 1} of ${vouchers.length} (${vIdx === 0 ? 'Booking' : 'Bank Settlement'})`
            : 'Ledger postings';
        return (
          <div key={vIdx} className="rounded-xl border border-default bg-surface text-xs overflow-hidden">
            <div className="px-3 py-2 bg-surface-sunken flex justify-between text-muted">
              <span className="font-semibold text-secondary">
                {label} · {String(v.voucherType).replace(/_/g, ' ')}
              </span>
              <span>FY {v.financialYear}</span>
            </div>
            <table className="w-full">
              <thead className="text-muted">
                <tr>
                  <th className="px-3 py-1.5 text-left font-semibold">Ledger</th>
                  <th className="px-3 py-1.5 text-right font-semibold">Debit</th>
                  <th className="px-3 py-1.5 text-right font-semibold">Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle">
                {entries.map((e, i) => (
                  <tr key={i}>
                    <td className="px-3 py-1.5 text-primary">
                      {e.side === 'CREDIT' && <span className="text-muted">To </span>}
                      {e.ledgerName}
                    </td>
                    <td className="px-3 py-1.5 text-right">{e.side === 'DEBIT' ? formatMoney(e.amount) : ''}</td>
                    <td className="px-3 py-1.5 text-right">{e.side === 'CREDIT' ? formatMoney(e.amount) : ''}</td>
                  </tr>
                ))}
                <tr className="font-semibold text-primary bg-surface-sunken">
                  <td className="px-3 py-1.5">Total</td>
                  <td className="px-3 py-1.5 text-right">{formatMoney(dr)}</td>
                  <td className="px-3 py-1.5 text-right">{formatMoney(cr)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}

export function ReasonList({ state, reasons }: { state?: string; reasons?: string[] }) {
  if (!reasons || reasons.length === 0) return null;
  return (
    <ul className={`space-y-0.5 text-xs ${state === 'RED' ? 'text-status-danger-text' : 'text-status-warning-text'}`}>
      {reasons.map((r, i) => (
        <li key={i}>• {r}</li>
      ))}
    </ul>
  );
}
