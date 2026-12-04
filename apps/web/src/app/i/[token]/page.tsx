'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { AlertTriangle, Printer } from 'lucide-react';
import { apiClient, type PublicInvoiceView } from '@/lib/api-client';
import {
  type InvoiceTemplateId,
  TallyClassicTemplate,
  ModernBrandTemplate,
  MinimalCompactTemplate,
} from '../../invoices/[id]/templates';

const TEMPLATES: InvoiceTemplateId[] = ['TALLY_CLASSIC', 'MODERN_BRAND', 'MINIMAL_COMPACT'];

/**
 * Public invoice link (/i/<token>), sent to customers. Shows one invoice as the
 * app renders it. With ?render=1 the server prints it to the PDF attached on
 * WhatsApp; the page marks itself data-invoice-ready once the data is in.
 */
export default function PublicInvoicePage() {
  return (
    <Suspense fallback={null}>
      <PublicInvoice />
    </Suspense>
  );
}

function PublicInvoice() {
  const params = useParams();
  const search = useSearchParams();
  const token = String(params?.token || '');
  const render = search.get('render') === '1';
  const requested = String(search.get('t') || '').toUpperCase() as InvoiceTemplateId;
  const template: InvoiceTemplateId = TEMPLATES.includes(requested) ? requested : 'TALLY_CLASSIC';

  const [data, setData] = useState<PublicInvoiceView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    apiClient
      .getPublicInvoice(token, render)
      .then(setData)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'This link could not be opened.'));
  }, [token, render]);

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-xl border border-subtle bg-surface p-6 text-center shadow-card">
          <AlertTriangle className="mx-auto mb-3 h-8 w-8 text-status-warning-text" aria-hidden />
          <h1 className="text-lg font-semibold text-primary">Invoice not available</h1>
          <p className="mt-2 text-sm text-secondary">{error}</p>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p className="text-sm text-muted">Loading invoice…</p>
      </div>
    );
  }

  const { invoice, company, settings } = data;
  const seller = company?.tradeName || company?.legalName || 'the sender';

  return (
    <div className={render ? 'bg-white' : 'min-h-screen bg-surface-sunken py-6 px-3 print:p-0 print:bg-white'}>
      {!render && (
        <div className="no-print print:hidden mx-auto mb-4 flex w-full max-w-[210mm] flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-semibold text-primary">
              Invoice {invoice.invoiceNumber} from {seller}
            </p>
            <p className="text-xs text-muted">
              This private link works until {new Date(data.expiresAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}.
              For questions, contact {seller} directly.
            </p>
          </div>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white shadow-sm hover:opacity-90"
          >
            <Printer className="h-4 w-4" aria-hidden /> Print or save as PDF
          </button>
        </div>
      )}

      <div
        id="printable-invoice"
        data-invoice-ready="true"
        className={
          render
            ? 'printable-document w-full bg-white text-black'
            : 'printable-document mx-auto w-full max-w-[210mm] min-h-[297mm] bg-white text-black shadow-[0_20px_60px_-15px_rgba(0,0,0,0.3)] rounded-[2px] px-[12mm] py-[10mm] box-border print:p-0 print:m-0 print:max-w-none print:min-h-0 print:shadow-none'
        }
      >
        {template === 'TALLY_CLASSIC' && <TallyClassicTemplate invoice={invoice} company={company} settings={settings} />}
        {template === 'MODERN_BRAND' && <ModernBrandTemplate invoice={invoice} company={company} settings={settings} />}
        {template === 'MINIMAL_COMPACT' && <MinimalCompactTemplate invoice={invoice} company={company} settings={settings} />}
      </div>
    </div>
  );
}
