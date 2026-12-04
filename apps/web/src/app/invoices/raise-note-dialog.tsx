'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  Button,
  Input,
  Select,
  FormField,
  DatePicker,
  MoneyText,
  Badge,
  toast,
} from '@platform/ui';
import { Plus, Trash2, AlertTriangle } from 'lucide-react';
import { NOTE_REASONS, type NoteSourceDto } from '@platform/shared-types';
import { apiClient } from '@/lib/api-client';
import { useCompany } from '@/lib/company-context';

interface NoteLine {
  description: string;
  hsnSacCode: string;
  quantity: number;
  uom: string;
  unitPrice: number;
  gstRatePercent: number;
}

interface RaiseNoteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultNoteType?: 'CREDIT_NOTE' | 'DEBIT_NOTE';
  defaultVoucherId?: string;
  onSuccess?: (created: any) => void;
}

export function RaiseNoteDialog({
  open,
  onOpenChange,
  defaultNoteType = 'CREDIT_NOTE',
  defaultVoucherId,
  onSuccess,
}: RaiseNoteDialogProps) {
  const { activeCompanyId } = useCompany();

  const [noteType, setNoteType] = useState<'CREDIT_NOTE' | 'DEBIT_NOTE'>(defaultNoteType);
  const [sources, setSources] = useState<NoteSourceDto[]>([]);
  const [loadingSources, setLoadingSources] = useState(false);
  const [selectedVoucherId, setSelectedVoucherId] = useState<string>(defaultVoucherId || '');
  const [noteDate, setNoteDate] = useState<string>(() => new Date().toISOString().split('T')[0]!);
  const [reason, setReason] = useState<string>(NOTE_REASONS[0]);
  const [customNoteNumber, setCustomNoteNumber] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [lines, setLines] = useState<NoteLine[]>([
    { description: '', hsnSacCode: '998311', quantity: 1, uom: 'NOS', unitPrice: 0, gstRatePercent: 18 },
  ]);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setNoteType(defaultNoteType);
    setSelectedVoucherId(defaultVoucherId || '');
    setNoteDate(new Date().toISOString().split('T')[0]!);
    setReason(NOTE_REASONS[0]);
    setCustomNoteNumber('');
    setNotes('');
    setLines([
      { description: '', hsnSacCode: '998311', quantity: 1, uom: 'NOS', unitPrice: 0, gstRatePercent: 18 },
    ]);
  }, [open, defaultNoteType, defaultVoucherId]);

  useEffect(() => {
    if (!open || !activeCompanyId) return;
    let cancelled = false;
    setLoadingSources(true);
    apiClient
      .listNoteSources(activeCompanyId, {
        noteType,
        voucherId: defaultVoucherId || undefined,
        limit: 100,
      })
      .then((res) => {
        if (cancelled) return;
        const list = res || [];
        setSources(list);
        if (defaultVoucherId && list.some((s) => s.voucherId === defaultVoucherId)) {
          setSelectedVoucherId(defaultVoucherId);
        } else if (!defaultVoucherId && list.length > 0 && !list.some((s) => s.voucherId === selectedVoucherId)) {
          setSelectedVoucherId(list[0]!.voucherId);
        } else if (list.length === 0) {
          setSelectedVoucherId('');
        }
      })
      .catch((err) => {
        if (!cancelled) {
          toast.error(err instanceof Error ? err.message : 'Failed to load adjustable documents');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSources(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, activeCompanyId, noteType, defaultVoucherId]);

  const selectedSource = useMemo(
    () => sources.find((s) => s.voucherId === selectedVoucherId) || null,
    [sources, selectedVoucherId],
  );

  // Always prefill lines from the selected invoice/bill when source changes
  useEffect(() => {
    if (!selectedSource) return;
    if (Array.isArray(selectedSource.items) && selectedSource.items.length > 0) {
      setLines(
        selectedSource.items.map((it) => ({
          description: it.description || '',
          hsnSacCode: it.hsnSacCode || selectedSource.hsnSacCode || '998311',
          quantity: Number(it.quantity || 1),
          uom: it.uom || 'NOS',
          unitPrice: Number(it.unitPrice || 0),
          gstRatePercent: Number(it.gstRatePercent ?? selectedSource.gstRatePercent ?? 18),
        })),
      );
      return;
    }
    setLines([
      {
        description: `${noteType === 'CREDIT_NOTE' ? 'Credit Note' : 'Debit Note'} against ${selectedSource.documentNumber}`,
        hsnSacCode: selectedSource.hsnSacCode || '998311',
        quantity: 1,
        uom: 'NOS',
        unitPrice: Number(selectedSource.remainingTaxable || 0),
        gstRatePercent: selectedSource.gstRatePercent ?? 18,
      },
    ]);
  }, [selectedSource, noteType]);

  const totals = useMemo(() => {
    let taxable = 0;
    let tax = 0;
    for (const l of lines) {
      const lineTaxable = (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0);
      const lineTax = (lineTaxable * (Number(l.gstRatePercent) || 0)) / 100;
      taxable += lineTaxable;
      tax += lineTax;
    }
    return { taxable, tax, total: taxable + tax };
  }, [lines]);

  const exceedsRemaining =
    selectedSource !== null && totals.taxable > Number(selectedSource.remainingTaxable) + 0.01;

  const handleUpdateLine = (idx: number, patch: Partial<NoteLine>) => {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSource) {
      toast.error('Please select an original posted invoice/bill to adjust.');
      return;
    }
    if (lines.length === 0 || lines.some((l) => !l.description.trim() || l.unitPrice <= 0 || l.quantity <= 0)) {
      toast.error('Every line must have a description, positive quantity, and unit price > 0.');
      return;
    }
    if (exceedsRemaining) {
      toast.error(
        `Taxable value (${totals.taxable.toFixed(2)}) exceeds remaining adjustable balance (${Number(selectedSource.remainingTaxable).toFixed(2)}).`,
      );
      return;
    }

    setSubmitting(true);
    try {
      const created = await apiClient.createNote(activeCompanyId, {
        noteType,
        originalVoucherId: selectedSource.voucherId,
        noteDate,
        reason,
        customNoteNumber: customNoteNumber.trim() || undefined,
        notes: notes.trim() || undefined,
        items: lines.map((l) => ({
          description: l.description.trim(),
          hsnSacCode: l.hsnSacCode.trim() || undefined,
          quantity: Number(l.quantity),
          uom: l.uom || 'NOS',
          unitPrice: Number(l.unitPrice),
          gstRatePercent: Number(l.gstRatePercent),
        })),
      });
      toast.success(
        `${noteType === 'CREDIT_NOTE' ? 'Credit Note' : 'Debit Note'} #${created.invoiceNumber} posted successfully.`,
      );
      onOpenChange(false);
      onSuccess?.(created);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to create note');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>
            {noteType === 'CREDIT_NOTE'
              ? 'Raise Credit Note (Sec 34 — Sales Return)'
              : 'Raise Debit Note (Purchase Return)'}
          </DialogTitle>
          <DialogDescription>
            Adjusts a posted {noteType === 'CREDIT_NOTE' ? 'Sales Invoice' : 'Purchase Bill'} and posts a linked double-entry reversal voucher.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FormField label="Note Type" required>
              <Select
                value={noteType}
                disabled={!!defaultVoucherId}
                onValueChange={(val) => setNoteType(val as 'CREDIT_NOTE' | 'DEBIT_NOTE')}
                options={[
                  { label: 'Credit Note (Sales Return)', value: 'CREDIT_NOTE' },
                  { label: 'Debit Note (Purchase Return)', value: 'DEBIT_NOTE' },
                ]}
              />
            </FormField>

            <FormField label="Note Date" required>
              <DatePicker value={noteDate} onChange={setNoteDate} />
            </FormField>

            <FormField label="Section 34 Reason" required>
              <Select
                value={reason}
                onValueChange={setReason}
                options={NOTE_REASONS.map((r) => ({
                  label: noteType === 'DEBIT_NOTE' && r === 'Sales Return' ? 'Purchase Return' : r,
                  value: r,
                }))}
              />
            </FormField>
          </div>

          <FormField
            label={noteType === 'CREDIT_NOTE' ? 'Original Sales Invoice' : 'Original Purchase Bill'}
            required
          >
            {loadingSources ? (
              <div className="text-xs text-muted py-2">Loading adjustable documents...</div>
            ) : sources.length === 0 ? (
              <div className="p-3 rounded-lg bg-surface-sunken text-xs text-secondary">
                No posted {noteType === 'CREDIT_NOTE' ? 'Sales Invoices' : 'Purchase Bills'} with remaining balance found.
              </div>
            ) : (
              <Select
                value={selectedVoucherId}
                disabled={!!defaultVoucherId}
                onValueChange={setSelectedVoucherId}
                options={sources.map((s) => ({
                  label: `${s.documentNumber} — ${s.partyName} (Avail: ₹${Number(s.remainingTotal).toFixed(2)})`,
                  value: s.voucherId,
                }))}
                placeholder="Select posted document..."
              />
            )}
          </FormField>

          {selectedSource && (
            <div className="p-3 rounded-xl bg-surface-sunken border border-subtle flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="space-y-0.5">
                <div className="font-semibold text-primary">
                  {selectedSource.partyName}{' '}
                  {selectedSource.partyGstin && (
                    <span className="font-mono text-[11px] text-muted">({selectedSource.partyGstin})</span>
                  )}
                </div>
                <div className="text-secondary">
                  Original: <span className="font-mono">{selectedSource.documentNumber}</span> • Date: {selectedSource.documentDate}
                </div>
              </div>
              <div className="flex items-center gap-3">
                <Badge variant="neutral" size="xs">
                  {selectedSource.supplyType}
                </Badge>
                <div className="text-right">
                  <div className="text-[11px] text-muted">Remaining Taxable</div>
                  <div className="font-mono font-bold text-primary">
                    <MoneyText amount={selectedSource.remainingTaxable} />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Line Items */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-primary">Adjustment Line Items</span>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() =>
                  setLines((prev) => [
                    ...prev,
                    {
                      description: '',
                      hsnSacCode: selectedSource?.hsnSacCode || '998311',
                      quantity: 1,
                      uom: 'NOS',
                      unitPrice: 0,
                      gstRatePercent: selectedSource?.gstRatePercent ?? 18,
                    },
                  ])
                }
                leftIcon={<Plus className="h-3 w-3" />}
              >
                Add Line
              </Button>
            </div>

            <div className="hidden sm:grid grid-cols-12 gap-2 px-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
              <div className="col-span-4">Description</div>
              <div className="col-span-2">HSN/SAC</div>
              <div className="col-span-1">Qty</div>
              <div className="col-span-2">Rate (₹)</div>
              <div className="col-span-1">GST %</div>
              <div className="col-span-1 text-right">Amount</div>
              <div className="col-span-1" />
            </div>

            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {lines.map((line, idx) => {
                const lineAmt = (Number(line.quantity) || 0) * (Number(line.unitPrice) || 0);
                return (
                <div
                  key={idx}
                  className="grid grid-cols-12 gap-2 items-center p-2 rounded-lg bg-surface-sunken border border-subtle"
                >
                  <div className="col-span-4">
                    <Input
                      size="sm"
                      placeholder="Description"
                      value={line.description}
                      onChange={(e) => handleUpdateLine(idx, { description: e.target.value })}
                    />
                  </div>
                  <div className="col-span-2">
                    <Input
                      size="sm"
                      placeholder="HSN/SAC"
                      value={line.hsnSacCode}
                      onChange={(e) => handleUpdateLine(idx, { hsnSacCode: e.target.value })}
                    />
                  </div>
                  <div className="col-span-1">
                    <Input
                      size="sm"
                      type="number"
                      min="0.01"
                      step="0.01"
                      placeholder="Qty"
                      value={line.quantity}
                      onChange={(e) => handleUpdateLine(idx, { quantity: parseFloat(e.target.value) || 0 })}
                    />
                  </div>
                  <div className="col-span-2">
                    <Input
                      size="sm"
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="Rate"
                      value={line.unitPrice}
                      onChange={(e) => handleUpdateLine(idx, { unitPrice: parseFloat(e.target.value) || 0 })}
                    />
                  </div>
                  <div className="col-span-1">
                    <Input
                      size="sm"
                      type="number"
                      min="0"
                      step="0.5"
                      placeholder="GST%"
                      value={line.gstRatePercent}
                      onChange={(e) => handleUpdateLine(idx, { gstRatePercent: parseFloat(e.target.value) || 0 })}
                    />
                  </div>
                  <div className="col-span-1 text-right font-mono text-xs font-semibold text-primary">
                    <MoneyText amount={lineAmt} />
                  </div>
                  <div className="col-span-1 flex justify-end">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      disabled={lines.length <= 1}
                      onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                      className="h-7 w-7 text-muted hover:text-status-danger-text"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Custom Note # (Optional)">
              <Input
                size="sm"
                placeholder="Auto-generated if blank"
                value={customNoteNumber}
                onChange={(e) => setCustomNoteNumber(e.target.value)}
              />
            </FormField>
            <FormField label="Notes / Remarks">
              <Input
                size="sm"
                placeholder="Optional internal or customer remarks"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </FormField>
          </div>

          {exceedsRemaining && (
            <div className="p-2.5 rounded-lg bg-status-danger-subtle text-status-danger-text text-xs flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                Taxable amount (<MoneyText amount={totals.taxable} />) exceeds remaining adjustable taxable value (
                <MoneyText amount={selectedSource?.remainingTaxable || 0} />).
              </span>
            </div>
          )}

          <DialogFooter className="flex items-center justify-between sm:justify-between border-t border-subtle pt-3">
            <div className="text-xs text-secondary flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                Taxable: <strong className="text-primary"><MoneyText amount={totals.taxable} /></strong>
              </span>
              {selectedSource?.supplyType === 'INTRA_STATE' ? (
                <>
                  <span>
                    CGST: <strong className="text-primary"><MoneyText amount={totals.tax / 2} /></strong>
                  </span>
                  <span>
                    SGST: <strong className="text-primary"><MoneyText amount={totals.tax / 2} /></strong>
                  </span>
                </>
              ) : (
                <span>
                  {selectedSource?.supplyType === 'INTER_STATE' ? 'IGST' : 'GST'}:{' '}
                  <strong className="text-primary"><MoneyText amount={totals.tax} /></strong>
                </span>
              )}
              <span>
                Total: <strong className="text-primary"><MoneyText amount={totals.total} /></strong>
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={submitting}
                disabled={!selectedSource || exceedsRemaining}
              >
                Post {noteType === 'CREDIT_NOTE' ? 'Credit Note' : 'Debit Note'}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
