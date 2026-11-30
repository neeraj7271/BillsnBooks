'use client';

import React from 'react';
import { DateText, MoneyText } from '@platform/ui';
import { numberToIndianWords } from '@/lib/number-to-words';
import { INDIAN_GST_STATES } from '@platform/shared-types';
import { analyseVoucher, VOUCHER_TITLES, type AnalysedLine } from './voucher-analysis';
import '@/app/invoices/print.css';

interface VoucherDocumentProps {
  voucher: any;
  company?: any;
  settings?: Record<string, any>;
}

const cell = 'py-1.5 px-2 border-r border-default';
const head = 'py-1.5 px-2 text-[9px] font-bold text-secondary uppercase tracking-wider bg-surface-sunken print:bg-white border-r border-default';

export function VoucherDocument({ voucher, company, settings }: VoucherDocumentProps) {
  const a = analyseVoucher(voucher);
  const meta = VOUCHER_TITLES[voucher.voucherType] || { title: 'Voucher', subtitle: '' };
  const isReversed = voucher.status === 'REVERSED';
  const isReversalEntry = !!voucher.reversalOfId;

  const branch =
    company?.branches?.find((b: any) => b.id === voucher.branchId) || company?.branches?.[0] || voucher.branch;
  const companyName = company?.legalName || 'Company';
  const gstin = branch?.gstin?.trim() || null;
  const pan = company?.pan || (gstin ? gstin.substring(2, 12) : null);
  const stateCode = branch?.stateCode || (gstin ? gstin.substring(0, 2) : null);
  const stateName = branch?.state || (stateCode ? INDIAN_GST_STATES[stateCode]?.name : null);
  const address = [branch?.addressLine1, branch?.city, branch?.pincode].filter(Boolean).join(', ');
  const logoUrl = settings?.['branding.logo_url'] || company?.logoUrl || null;
  const signatureUrl = settings?.['branding.signature_url'] || null;
  const signer = settings?.['branding.dsc_signer_name'] || 'Authorised Signatory';
  const showSignature = settings?.['document.show_signature'] !== false;

  const total = a.voucherAmount;
  const words = numberToIndianWords(total);

  // Who is the counter-party on this document?
  const largest = (ls: AnalysedLine[]) => [...ls].sort((x, y) => y.amount - x.amount)[0];
  const partyLine =
    a.party[0] ||
    (a.isInvoiceLike ? largest(a.lines.filter((l) => l.entryType === a.partySide)) : undefined);
  const partyLabel =
    voucher.voucherType === 'PURCHASE' || voucher.voucherType === 'DEBIT_NOTE'
      ? 'Supplier (Bill from)'
      : voucher.voucherType === 'RECEIPT'
        ? 'Received from'
        : voucher.voucherType === 'PAYMENT'
          ? 'Paid to'
          : 'Buyer (Bill to)';

  const moneyLines = a.money;
  const otherSide = (side: 'DEBIT' | 'CREDIT') => a.lines.filter((l) => l.entryType === side);
  const counterLines = (moneyType: 'DEBIT' | 'CREDIT') =>
    a.lines.filter((l) => l.role !== 'MONEY' && l.entryType !== moneyType);

  const showTaxTable = a.isInvoiceLike && a.totalTax > 0.0049;
  const particulars: AnalysedLine[] = a.isInvoiceLike
    ? a.lines.filter((l) => l.role === 'OTHER' && l.entryType !== a.partySide)
    : [];

  const refParts: string[] = [];
  if (voucher.linkedInvoice) refParts.push(`Invoice ${voucher.linkedInvoice.invoiceNumber}`);
  if (voucher.reversalOf) refParts.push(`Reversal of ${voucher.reversalOf.voucherNumber}`);
  if (voucher.amendedFrom) refParts.push(`Amended from ${voucher.amendedFrom.voucherNumber}`);
  if (voucher.reversedBy) refParts.push(`Reversed by ${voucher.reversedBy.voucherNumber}`);
  if (voucher.amendedTo) refParts.push(`Replaced by ${voucher.amendedTo.voucherNumber}`);

  return (
    <div className="relative w-full bg-surface text-primary border-2 border-strong font-sans text-[11px] select-text print:bg-white print:text-black">
      {(isReversed || isReversalEntry) && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 flex items-center justify-center z-10 overflow-hidden"
        >
          <span className="-rotate-[28deg] border-4 border-status-danger text-status-danger-text/25 text-6xl font-black uppercase tracking-widest px-6 py-2 rounded-xl select-none">
            {isReversed ? (voucher.amendedTo ? 'Superseded' : 'Reversed') : 'Reversal'}
          </span>
        </div>
      )}

      {/* Title */}
      <div className="border-b-2 border-strong py-1.5 px-2 text-center bg-surface-sunken print:bg-white">
        <h1 className="text-sm font-black uppercase tracking-wider text-primary font-serif">{meta.title}</h1>
        <span className="text-[9px] text-secondary uppercase font-semibold block">{meta.subtitle}</span>
      </div>

      {/* Company | Voucher meta */}
      <div className="grid grid-cols-2 border-b-2 border-strong divide-x-2 divide-border-strong">
        <div className="p-2 flex items-center gap-3">
          {logoUrl && <img src={logoUrl} alt={companyName} className="h-16 w-16 object-contain shrink-0" />}
          <div className="min-w-0">
            <div className="text-xs font-black uppercase tracking-tight text-primary">{companyName}</div>
            {address && <div className="text-secondary leading-snug mt-0.5 text-[10.5px]">{address}</div>}
            <div className="mt-1 space-y-0.5 font-mono text-[10px]">
              <div>
                <span className="font-bold">GSTIN/UIN:</span>{' '}
                {gstin || <span className="italic font-sans text-secondary">Unregistered</span>}
              </div>
              {stateCode && (
                <div>
                  <span className="font-bold">State Name:</span> {stateName || '—'}, Code: {stateCode}
                </div>
              )}
              {pan && (
                <div>
                  <span className="font-bold">PAN:</span> {pan}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 text-[10px]">
          {[
            ['Voucher No.', <span key="n" className="font-mono font-black text-xs">{voucher.voucherNumber}</span>],
            ['Dated', <DateText key="d" date={voucher.voucherDate} />],
            ['Voucher Type', voucher.voucherType.replace('_', ' ')],
            ['Financial Year', voucher.financialYear?.name || '—'],
            ['Branch', branch?.name || branch?.branchName || '—'],
            ['Status', voucher.status],
            ...(refParts.length ? [['Reference', refParts.join(' · ')] as [string, React.ReactNode]] : []),
          ].map(([k, val], i) => (
            <React.Fragment key={i}>
              <div className="px-2 py-1 border-b border-default text-secondary font-semibold">{k}</div>
              <div className="px-2 py-1 border-b border-default font-bold text-primary break-words">{val}</div>
            </React.Fragment>
          ))}
        </div>
      </div>

      {/* Party / accounts block */}
      <div className="border-b-2 border-strong p-2">
        {voucher.voucherType === 'CONTRA' ? (
          <div className="grid grid-cols-2 gap-4">
            <div>
              <div className="text-[9px] font-bold text-secondary uppercase tracking-wider mb-0.5">Transferred from</div>
              {otherSide('CREDIT').map((l, i) => (
                <div key={i} className="font-bold text-primary">{l.ledger?.name}</div>
              ))}
            </div>
            <div>
              <div className="text-[9px] font-bold text-secondary uppercase tracking-wider mb-0.5">Transferred to</div>
              {otherSide('DEBIT').map((l, i) => (
                <div key={i} className="font-bold text-primary">{l.ledger?.name}</div>
              ))}
            </div>
          </div>
        ) : voucher.voucherType === 'JOURNAL' ? (
          <div className="text-secondary">
            Adjustment entry affecting <span className="font-bold text-primary">{a.lines.length}</span> ledger line
            {a.lines.length === 1 ? '' : 's'}.
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4">
            <div>
              <div className="text-[9px] font-bold text-secondary uppercase tracking-wider mb-0.5">{partyLabel}</div>
              <div className="font-bold text-primary text-[11px]">{partyLine?.ledger?.name || '—'}</div>
              {partyLine?.ledger?.code && (
                <div className="font-mono text-[10px] text-secondary">A/c code: {partyLine.ledger.code}</div>
              )}
            </div>
            {(voucher.voucherType === 'PAYMENT' || voucher.voucherType === 'RECEIPT') && (
              <div>
                <div className="text-[9px] font-bold text-secondary uppercase tracking-wider mb-0.5">
                  {voucher.voucherType === 'PAYMENT' ? 'Paid through' : 'Deposited in'}
                </div>
                {moneyLines.map((l, i) => (
                  <div key={i} className="font-bold text-primary">{l.ledger?.name}</div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Particulars (invoice-like) */}
      {a.isInvoiceLike && (
        <div className="border-b-2 border-strong">
          <table className="w-full text-[10.5px] text-left border-collapse">
            <thead>
              <tr className="border-b border-default">
                <th className={`${head} w-10 text-center`}>Sl.</th>
                <th className={head}>Description of Goods / Services (Ledger)</th>
                <th className={`${head} text-right w-36 !border-r-0`}>Amount (₹)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {particulars.map((l, i) => (
                <tr key={i}>
                  <td className={`${cell} text-center font-mono`}>{i + 1}</td>
                  <td className={cell}>
                    <span className="font-bold text-primary">{l.ledger?.name}</span>
                    {l.narration && <span className="block text-[9.5px] text-secondary">{l.narration}</span>}
                  </td>
                  <td className="py-1.5 px-2 text-right font-mono"><MoneyText amount={l.amount} /></td>
                </tr>
              ))}
              {a.tax.map((l, i) => (
                <tr key={`t${i}`}>
                  <td className={cell} />
                  <td className={`${cell} text-right font-semibold italic`}>{l.ledger?.name}</td>
                  <td className="py-1.5 px-2 text-right font-mono">
                    <MoneyText amount={l.amount} />
                  </td>
                </tr>
              ))}
              {Math.abs(a.roundOff) > 0.0049 && (
                <tr>
                  <td className={cell} />
                  <td className={`${cell} text-right italic`}>Round off</td>
                  <td className="py-1.5 px-2 text-right font-mono"><MoneyText amount={Math.abs(a.roundOff)} /></td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-strong font-black bg-surface-sunken print:bg-white">
                <td className={cell} />
                <td className={`${cell} uppercase tracking-wider text-[11px] text-right`}>Total</td>
                <td className="py-1.5 px-2 text-right font-mono text-xs"><MoneyText amount={total} /></td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {/* Accounting entries (every voucher) */}
      <div className="border-b border-default">
        <div className="py-1 px-2 bg-surface-sunken print:bg-white text-[9px] font-black uppercase text-primary border-b border-default">
          Accounting Entries
        </div>
        <table className="w-full text-[10.5px] text-left border-collapse">
          <thead>
            <tr className="border-b border-default">
              <th className={`${head} w-12 text-center`}>Dr/Cr</th>
              <th className={head}>Particulars</th>
              <th className={`${head} text-right w-32`}>Debit (₹)</th>
              <th className={`${head} text-right w-32 !border-r-0`}>Credit (₹)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle">
            {a.lines.map((l, i) => (
              <tr key={l.id || i}>
                <td className={`${cell} text-center font-bold`}>{l.entryType === 'DEBIT' ? 'Dr' : 'Cr'}</td>
                <td className={cell}>
                  <span className={`font-semibold text-primary ${l.entryType === 'CREDIT' ? 'pl-5' : ''}`}>
                    {l.ledger?.name || 'Account'}
                  </span>
                  {l.ledger?.groupName && (
                    <span className="text-[9px] text-secondary ml-1.5">({l.ledger.groupName})</span>
                  )}
                  {l.narration && <span className="block text-[9.5px] text-secondary">{l.narration}</span>}
                </td>
                <td className={`${cell} text-right font-mono`}>
                  {l.entryType === 'DEBIT' ? <MoneyText amount={l.amount} /> : ''}
                </td>
                <td className="py-1.5 px-2 text-right font-mono">
                  {l.entryType === 'CREDIT' ? <MoneyText amount={l.amount} /> : ''}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-strong font-black bg-surface-sunken print:bg-white">
              <td className={cell} />
              <td className={`${cell} uppercase tracking-wider text-right`}>Total</td>
              <td className={`${cell} text-right font-mono`}><MoneyText amount={a.totalDebit} /></td>
              <td className="py-1.5 px-2 text-right font-mono"><MoneyText amount={a.totalCredit} /></td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Tax analysis */}
      {showTaxTable && (
        <div className="border-b-2 border-strong page-break-avoid">
          <div className="py-1 px-2 bg-surface-sunken print:bg-white text-[9px] font-black uppercase text-primary border-b border-default">
            Tax Analysis {voucher.voucherType === 'PURCHASE' && '(Input Tax Credit)'}
          </div>
          <table className="w-full text-[10px] text-left border-collapse">
            <thead>
              <tr className="border-b border-default">
                <th className={`${head} text-right`}>Taxable Value</th>
                {a.taxTotals.CGST > 0 && <th className={`${head} text-right`}>Central Tax</th>}
                {a.taxTotals.SGST > 0 && <th className={`${head} text-right`}>State Tax</th>}
                {a.taxTotals.IGST > 0 && <th className={`${head} text-right`}>Integrated Tax</th>}
                {a.taxTotals.CESS > 0 && <th className={`${head} text-right`}>Cess</th>}
                <th className={`${head} text-right !border-r-0`}>Total Tax</th>
              </tr>
            </thead>
            <tbody className="font-mono">
              <tr>
                <td className={`${cell} text-right`}><MoneyText amount={a.taxable} /></td>
                {a.taxTotals.CGST > 0 && <td className={`${cell} text-right`}><MoneyText amount={a.taxTotals.CGST} /></td>}
                {a.taxTotals.SGST > 0 && <td className={`${cell} text-right`}><MoneyText amount={a.taxTotals.SGST} /></td>}
                {a.taxTotals.IGST > 0 && <td className={`${cell} text-right`}><MoneyText amount={a.taxTotals.IGST} /></td>}
                {a.taxTotals.CESS > 0 && <td className={`${cell} text-right`}><MoneyText amount={a.taxTotals.CESS} /></td>}
                <td className="py-1.5 px-2 text-right font-bold"><MoneyText amount={a.totalTax} /></td>
              </tr>
            </tbody>
          </table>
          <div className="py-1 px-2 border-t border-subtle text-[10px]">
            <span className="font-bold text-secondary">Tax Amount (in words): </span>
            <span className="font-serif font-bold">{numberToIndianWords(a.totalTax)}</span>
          </div>
        </div>
      )}

      {/* Amount in words */}
      <div className="border-b border-default py-1.5 px-2 flex justify-between items-center bg-surface-sunken print:bg-white">
        <div>
          <span className="text-[9px] text-secondary uppercase font-bold block">Amount (in words):</span>
          <span className="font-bold text-primary text-[10.5px] font-serif">{words}</span>
        </div>
        <span className="text-[9px] font-bold text-muted italic">E. & O.E</span>
      </div>

      {/* Narration */}
      <div className="border-b border-default py-1.5 px-2 min-h-[34px]">
        <span className="text-[9px] text-secondary uppercase font-bold block">Narration:</span>
        <span className="text-[10.5px] text-primary whitespace-pre-wrap">{voucher.narration || '—'}</span>
      </div>

      {/* Signatures */}
      <div className="grid grid-cols-4 divide-x divide-border-default text-center text-[9.5px] page-break-avoid">
        {(voucher.voucherType === 'PAYMENT' || voucher.voucherType === 'RECEIPT'
          ? ['Prepared by', 'Checked by', "Receiver's signature", `For ${companyName}`]
          : ['Prepared by', 'Checked by', 'Verified by', `For ${companyName}`]
        ).map((label, i, arr) => (
          <div key={label} className="px-2 pt-8 pb-1.5 flex flex-col justify-end min-h-[80px]">
            {i === arr.length - 1 && showSignature && signatureUrl && (
              <img src={signatureUrl} alt="signature" className="h-10 object-contain mx-auto mb-1" />
            )}
            <div className="border-t border-default pt-1 font-semibold text-secondary">
              {i === arr.length - 1 ? signer : label}
            </div>
            {i === arr.length - 1 && <div className="text-[8.5px] text-muted">{label}</div>}
          </div>
        ))}
      </div>

      <div className="border-t-2 border-strong py-1 px-2 flex justify-between text-[9px] text-muted">
        <span>
          Voucher {voucher.voucherNumber}
          {voucher.createdByName ? ` · Posted by ${voucher.createdByName}` : ''}
        </span>
        <span>This is a computer-generated voucher.</span>
      </div>
    </div>
  );
}
