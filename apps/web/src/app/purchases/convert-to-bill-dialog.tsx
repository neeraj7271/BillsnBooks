'use client';

import React, { useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  Button,
  Input,
  Badge,
  MoneyText,
  DateText,
  toast,
} from '@platform/ui';
import { AlertTriangle, CheckCircle2, RotateCcw } from 'lucide-react';
import { apiClient } from '@/lib/api-client';

interface ConvertToBillDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companyId: string;
  invoiceId: string | null;
  onSuccess: () => void;
}

export function ConvertToBillDialog({
  open,
  onOpenChange,
  companyId,
  invoiceId,
  onSuccess,
}: ConvertToBillDialogProps) {
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<any | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [billNumber, setBillNumber] = useState('');
  const [voucherNumber, setVoucherNumber] = useState('');
  const [billDate, setBillDate] = useState('');
  const [manualBillEdit, setManualBillEdit] = useState(false);
  const [manualVoucherEdit, setManualVoucherEdit] = useState(false);

  const [checking, setChecking] = useState(false);
  const [checkVerified, setCheckVerified] = useState(false);
  const [billDupError, setBillDupError] = useState<string | null>(null);
  const [voucherDupError, setVoucherDupError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const onOpenChangeRef = React.useRef(onOpenChange);
  const onSuccessRef = React.useRef(onSuccess);
  onOpenChangeRef.current = onOpenChange;
  onSuccessRef.current = onSuccess;

  useEffect(() => {
    if (!open || !invoiceId || !companyId) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setBillDupError(null);
    setVoucherDupError(null);
    setCheckVerified(false);
    setManualBillEdit(false);
    setManualVoucherEdit(false);

    apiClient
      .previewInvoiceConversion(companyId, invoiceId)
      .then((res) => {
        if (cancelled) return;
        setPreview(res);
        setBillNumber(res?.suggestedBillNumber || '');
        setVoucherNumber(res?.suggestedVoucherNumber || '');
        setBillDate(
          res?.invoice?.invoiceDate
            ? String(res.invoice.invoiceDate).slice(0, 10)
            : new Date().toISOString().slice(0, 10),
        );
      })
      .catch((err: any) => {
        if (cancelled) return;
        const msg = err?.message || 'Unable to load Purchase Order details';
        setLoadError(msg);
        if (msg.toLowerCase().includes('already converted')) {
          toast.error(msg);
          onOpenChangeRef.current(false);
          onSuccessRef.current();
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, invoiceId, companyId]);

  useEffect(() => {
    if (!open || !preview || (!manualBillEdit && !manualVoucherEdit)) {
      setBillDupError(null);
      setVoucherDupError(null);
      setCheckVerified(false);
      return;
    }

    const trimmedBill = billNumber.trim();
    const trimmedVoucher = voucherNumber.trim();
    if (!trimmedBill && !trimmedVoucher) {
      setCheckVerified(false);
      return;
    }

    let cancelled = false;
    setChecking(true);
    setCheckVerified(false);
    const timer = setTimeout(async () => {
      try {
        const res = await apiClient.checkInvoiceNumbers(companyId, {
          billNumber: manualBillEdit && trimmedBill ? trimmedBill : undefined,
          voucherNumber: manualVoucherEdit && trimmedVoucher ? trimmedVoucher : undefined,
          financialYearId: preview?.invoice?.financialYearId,
        });
        if (cancelled) return;
        setBillDupError(
          manualBillEdit && trimmedBill && !res.billNumberAvailable
            ? `Bill number "${trimmedBill}" already exists.`
            : null,
        );
        setVoucherDupError(
          manualVoucherEdit && trimmedVoucher && !res.voucherNumberAvailable
            ? `Voucher number "${trimmedVoucher}" already exists.`
            : null,
        );
        setCheckVerified(true);
      } catch {
        if (!cancelled) setCheckVerified(false);
      } finally {
        if (!cancelled) setChecking(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, preview, companyId, billNumber, voucherNumber, manualBillEdit, manualVoucherEdit]);

  const handleResetAuto = () => {
    if (!preview) return;
    setBillNumber(preview.suggestedBillNumber || '');
    setVoucherNumber(preview.suggestedVoucherNumber || '');
    setManualBillEdit(false);
    setManualVoucherEdit(false);
    setBillDupError(null);
    setVoucherDupError(null);
  };

  const handleConfirm = async () => {
    if (!invoiceId || !preview) return;
    if (!billNumber.trim()) {
      setBillDupError('Purchase Bill number is required.');
      return;
    }
    if (!voucherNumber.trim()) {
      setVoucherDupError('Voucher number is required.');
      return;
    }
    if (billDupError || voucherDupError) return;

    setSubmitting(true);
    try {
      const converted = await apiClient.convertToTaxInvoice(companyId, invoiceId, {
        ...(manualBillEdit ? { billNumber: billNumber.trim() } : {}),
        ...(manualVoucherEdit ? { voucherNumber: voucherNumber.trim() } : {}),
        billDate: billDate || undefined,
      });
      toast.success(
        `Converted to Purchase Bill #${converted.invoiceNumber} and posted to ledger.`,
      );
      onOpenChange(false);
      onSuccess();
    } catch (err: any) {
      const msg = err?.message || 'Failed to convert Purchase Order';
      toast.error(msg);
      if (msg.toLowerCase().includes('already converted')) {
        onOpenChange(false);
        onSuccess();
      } else if (msg.toLowerCase().includes('bill number')) {
        setBillDupError(msg);
      } else if (msg.toLowerCase().includes('voucher number')) {
        setVoucherDupError(msg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const inv = preview?.invoice;
  const items = Array.isArray(inv?.items) ? inv.items : [];
  const totalTaxAmount = inv
    ? Number(inv.cgstAmount || 0) +
      Number(inv.sgstAmount || 0) +
      Number(inv.igstAmount || 0) +
      Number(inv.cessAmount || 0)
    : 0;
  const hasConflict = Boolean(billDupError || voucherDupError);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Convert Purchase Order to Purchase Bill</DialogTitle>
          <DialogDescription>
            Review the Purchase Order details and confirm the Purchase Bill and Accounting Voucher numbers before posting to the ledger.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="py-10 text-center text-sm text-muted">Loading Purchase Order details...</div>
        ) : loadError ? (
          <div className="p-4 rounded-lg border border-status-danger-border bg-status-danger-subtle text-sm text-status-danger-text">
            {loadError}
          </div>
        ) : inv ? (
          <div className="space-y-4">
            {/* PO Summary */}
            <div className="rounded-lg border border-border bg-surface-subtle p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <div className="text-muted">Source PO #</div>
                <div className="font-semibold text-primary mt-0.5">{inv.invoiceNumber}</div>
              </div>
              <div>
                <div className="text-muted">Vendor / Supplier</div>
                <div className="font-semibold text-primary mt-0.5 truncate">
                  {inv.party?.name || '—'}
                </div>
                {inv.party?.gstin && <div className="text-muted">{inv.party.gstin}</div>}
              </div>
              <div>
                <div className="text-muted">PO Date</div>
                <div className="font-medium text-primary mt-0.5">
                  <DateText date={inv.invoiceDate} />
                </div>
              </div>
              <div className="text-right">
                <div className="text-muted">Total Amount</div>
                <div className="font-bold text-primary text-sm mt-0.5">
                  <MoneyText amount={inv.totalAmount} />
                </div>
              </div>
            </div>

            {/* Line Items Preview */}
            {items.length > 0 && (
              <div className="rounded-lg border border-border overflow-hidden">
                <div className="px-3 py-2 bg-surface-subtle border-b border-border text-xs font-semibold text-muted flex justify-between">
                  <span>Line Items ({items.length})</span>
                  <span>
                    Taxable: <MoneyText amount={inv.subtotalAmount} /> · Tax:{' '}
                    <MoneyText amount={totalTaxAmount} />
                  </span>
                </div>
                <div className="max-h-36 overflow-y-auto divide-y divide-border text-xs">
                  {items.map((it: any, idx: number) => (
                    <div key={it.id || idx} className="px-3 py-2 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <span className="font-medium text-primary truncate block">
                          {it.description || it.item?.name || `Item #${idx + 1}`}
                        </span>
                        <span className="text-muted">
                          Qty {it.quantity} × <MoneyText amount={it.unitPrice ?? it.rate ?? 0} /> (GST{' '}
                          {Number(it.gstRatePercent ?? it.gstRate ?? 0)}%)
                        </span>
                      </div>
                      <span className="font-semibold text-primary shrink-0">
                        <MoneyText amount={it.totalAmount} />
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Numbering & Date Controls */}
            <div className="space-y-3 pt-1">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-muted">
                  Assigned Numbers &amp; Date
                </span>
                {(manualBillEdit || manualVoucherEdit) && (
                  <Button type="button" size="sm" variant="ghost" onClick={handleResetAuto}>
                    <RotateCcw className="h-3.5 w-3.5 mr-1" />
                    Reset to Auto
                  </Button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-secondary">Purchase Bill #</label>
                    <Badge variant={manualBillEdit ? 'warning' : 'info'}>
                      {manualBillEdit ? 'Manual' : 'Auto'}
                    </Badge>
                  </div>
                  <Input
                    value={billNumber}
                    onChange={(e) => {
                      setBillNumber(e.target.value);
                      setManualBillEdit(e.target.value.trim() !== (preview?.suggestedBillNumber || ''));
                    }}
                    placeholder={preview?.suggestedBillNumber || 'PB-00001'}
                  />
                  {billDupError && (
                    <p className="text-[11px] text-status-danger-text flex items-center gap-1">
                      <AlertTriangle className="h-3 w-3 shrink-0" />
                      <span>{billDupError}</span>
                    </p>
                  )}
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-secondary">Voucher #</label>
                    <Badge variant={manualVoucherEdit ? 'warning' : 'info'}>
                      {manualVoucherEdit ? 'Manual' : 'Auto'}
                    </Badge>
                  </div>
                  <Input
                    value={voucherNumber}
                    onChange={(e) => {
                      setVoucherNumber(e.target.value);
                      setManualVoucherEdit(
                        e.target.value.trim() !== (preview?.suggestedVoucherNumber || ''),
                      );
                    }}
                    placeholder={preview?.suggestedVoucherNumber || 'PUR/0001'}
                  />
                  {voucherDupError && (
                    <p className="text-[11px] text-status-danger-text flex items-center gap-1">
                      <AlertTriangle className="h-3 w-3 shrink-0" />
                      <span>{voucherDupError}</span>
                    </p>
                  )}
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-secondary block">Bill / Posting Date</label>
                  <Input
                    type="date"
                    value={billDate}
                    onChange={(e) => setBillDate(e.target.value)}
                  />
                </div>
              </div>

              {(manualBillEdit || manualVoucherEdit) && checkVerified && !hasConflict && !checking && (
                <p className="text-[11px] text-status-success-text flex items-center gap-1">
                  <CheckCircle2 className="h-3 w-3" />
                  <span>Custom number is available.</span>
                </p>
              )}
            </div>
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
            Cancel
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={loading || Boolean(loadError) || submitting || checking || hasConflict}
          >
            {submitting ? 'Converting & Posting...' : 'Confirm & Convert to Purchase Bill'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
