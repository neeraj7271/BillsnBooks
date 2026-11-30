'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Download, FileText, Pencil, Printer, RotateCcw, Lock } from 'lucide-react';
import { Badge, Button, ConfirmDialog, LoadingState, toast } from '@platform/ui';
import { apiClient } from '@/lib/api-client';
import { useCompany } from '@/lib/company-context';
import { BackButton } from '@/components/back-button';
import { VoucherDocument } from '../voucher-document';
import { NewJvDialog } from '../new-jv-dialog';

export default function VoucherDetailsPage() {
  const params = useParams();
  const router = useRouter();
  const search = useSearchParams();
  const voucherId = params.id as string;
  const { activeCompanyId, setActiveCompanyId } = useCompany();

  const [voucher, setVoucher] = useState<any>(null);
  const [company, setCompany] = useState<any>(null);
  const [settings, setSettings] = useState<Record<string, any>>({});
  const [ledgers, setLedgers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [reverseOpen, setReverseOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      let data: any = null;
      let companyId = activeCompanyId;
      try {
        data = await apiClient.getVoucher(activeCompanyId, voucherId);
      } catch {
        // The voucher may belong to another company of this tenant.
        const companies = await apiClient.listCompanies();
        for (const c of companies || []) {
          if (c.id === activeCompanyId) continue;
          try {
            data = await apiClient.getVoucher(c.id, voucherId);
            if (data) {
              companyId = c.id;
              setActiveCompanyId(c.id);
              break;
            }
          } catch {}
        }
      }
      if (!data) throw new Error('Voucher not found.');
      setVoucher(data);

      const [companies, ledgerList, compSettings] = await Promise.all([
        apiClient.listCompanies().catch(() => []),
        apiClient.listLedgers(companyId).catch(() => []),
        apiClient.getCompanySettings(companyId).catch(() => ({})),
      ]);
      setCompany((companies || []).find((c: any) => c.id === companyId) || companies?.[0] || null);
      setLedgers(ledgerList || []);
      setSettings(compSettings || {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load voucher');
    } finally {
      setLoading(false);
    }
  }, [activeCompanyId, voucherId, setActiveCompanyId]);

  useEffect(() => {
    load();
  }, [load]);

  const handlePrint = useCallback(() => {
    const original = document.title;
    document.title = voucher?.voucherNumber || 'Voucher';
    window.print();
    setTimeout(() => {
      document.title = original;
    }, 1500);
  }, [voucher]);

  // "Download" from the register opens this page with ?print=1 and goes straight to the PDF dialog.
  useEffect(() => {
    if (voucher && search.get('print') === '1') {
      const t = setTimeout(handlePrint, 500);
      return () => clearTimeout(t);
    }
  }, [voucher, search, handlePrint]);

  const handleReverse = async () => {
    setBusy(true);
    try {
      await apiClient.reverseVoucher(voucher.companyId || activeCompanyId, voucher.id);
      toast.success(`Voucher #${voucher.voucherNumber} reversed with contra entries.`);
      setReverseOpen(false);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Reversal failed');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto space-y-6 pt-4">
        <LoadingState variant="form" rows={8} />
      </div>
    );
  }
  if (error || !voucher) {
    return <div className="p-8 text-center text-xs text-status-danger-text font-semibold">{error || 'Voucher not found'}</div>;
  }

  const companyId = voucher.companyId || activeCompanyId;
  const statusVariant = voucher.status === 'POSTED' ? 'success' : 'danger';

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-12 print:m-0 print:p-0 print:max-w-none print:w-full print:space-y-0">
      <div className="no-print print:hidden space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <BackButton variant="link" fallbackUrl="/vouchers" label="Back to vouchers" className="shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-xl font-black text-primary font-mono tracking-tight whitespace-nowrap">
                  {voucher.voucherNumber}
                </h1>
                <Badge variant={statusVariant} size="sm" dot>{voucher.status}</Badge>
                <Badge variant="neutral" size="sm">{voucher.voucherType.replace('_', ' ')}</Badge>
              </div>
              <p className="text-xs text-secondary">
                {voucher.amendedFrom && (
                  <>Amended from <Link className="underline" href={`/vouchers/${voucher.amendedFrom.id}`}>{voucher.amendedFrom.voucherNumber}</Link>. </>
                )}
                {voucher.amendedTo && (
                  <>Replaced by <Link className="underline" href={`/vouchers/${voucher.amendedTo.id}`}>{voucher.amendedTo.voucherNumber}</Link>. </>
                )}
                {voucher.reversalOf && (
                  <>Reversal of <Link className="underline" href={`/vouchers/${voucher.reversalOf.id}`}>{voucher.reversalOf.voucherNumber}</Link>. </>
                )}
                {voucher.reversedBy && !voucher.amendedTo && (
                  <>Reversed by <Link className="underline" href={`/vouchers/${voucher.reversedBy.id}`}>{voucher.reversedBy.voucherNumber}</Link>. </>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            {voucher.linkedInvoice && (
              <Button variant="outline" size="sm" asChild leftIcon={<FileText className="h-3.5 w-3.5" />}>
                <Link href={`/invoices/${voucher.linkedInvoice.id}`}>Open Invoice {voucher.linkedInvoice.invoiceNumber}</Link>
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              disabled={!voucher.canEdit}
              title={voucher.lockedReason || 'Edit this voucher'}
              onClick={() => setEditOpen(true)}
              leftIcon={voucher.canEdit ? <Pencil className="h-3.5 w-3.5 text-brand-text" /> : <Lock className="h-3.5 w-3.5" />}
            >
              Edit
            </Button>
            <Button variant="outline" size="sm" onClick={handlePrint} leftIcon={<Printer className="h-3.5 w-3.5" />}>
              Print
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={handlePrint}
              leftIcon={<Download className="h-3.5 w-3.5" />}
              className="bg-brand hover:bg-brand-hover text-inverse font-semibold"
            >
              Download PDF
            </Button>
            {voucher.canReverse && voucher.canEdit && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setReverseOpen(true)}
                leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
                className="text-status-danger-text border-status-danger hover:bg-status-danger-subtle"
              >
                Reverse
              </Button>
            )}
          </div>
        </div>

        {voucher.lockedReason && (
          <div className="p-3 rounded-xl bg-surface-sunken border border-subtle text-[11px] text-secondary flex items-start gap-2">
            <Lock className="h-3.5 w-3.5 mt-0.5 shrink-0" />
            <span>{voucher.lockedReason}</span>
          </div>
        )}
        {voucher.reconciledCount > 0 && voucher.canEdit && (
          <div className="p-3 rounded-xl bg-status-warning-subtle text-[11px] text-status-warning-text">
            This voucher is matched to {voucher.reconciledCount} bank statement line(s). Changing its bank or cash amount
            will release the match so it can be reconciled again.
          </div>
        )}
      </div>

      <div className="preview-stage-mat relative rounded-2xl bg-surface-sunken p-3 sm:p-6 md:p-10 shadow-inner flex flex-col items-center overflow-x-auto print:p-0 print:m-0 print:border-none print:bg-transparent print:shadow-none print:block">
        <div
          id="printable-voucher"
          className="printable-document w-full max-w-[210mm] min-h-[200mm] bg-white text-black shadow-[0_20px_60px_-15px_rgba(0,0,0,0.3),0_0_0_1px_rgba(0,0,0,0.08)] rounded-[2px] px-[12mm] py-[10mm] box-border print:p-0 print:m-0 print:max-w-none print:w-full print:min-h-0 print:shadow-none print:border-none print:rounded-none"
        >
          <VoucherDocument voucher={voucher} company={company} settings={settings} />
        </div>
      </div>

      <NewJvDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        editVoucher={voucher}
        branches={(company?.branches || []).map((b: any) => ({ id: b.id, name: b.name || b.branchName }))}
        financialYears={company?.financialYears || []}
        ledgers={ledgers}
        companyId={companyId}
        onSuccess={() => {}}
        onAmended={(res) => router.replace(`/vouchers/${res.id}`)}
      />

      <ConfirmDialog
        open={reverseOpen}
        onOpenChange={setReverseOpen}
        title={`Reverse Voucher #${voucher.voucherNumber}`}
        description="Statutory Double-Entry Reversal: Reversing this voucher will post exact mirror contra entries to restore account balances. Proceed with reversal?"
        confirmLabel="Reverse Voucher"
        tone="danger"
        loading={busy}
        onConfirm={handleReverse}
      />
    </div>
  );
}
