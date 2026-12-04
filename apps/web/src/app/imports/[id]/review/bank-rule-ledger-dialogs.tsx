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
  Badge,
} from '@platform/ui';
import {
  INDIAN_GST_STATES_LIST,
  WORLD_CURRENCIES,
  PartyRegistrationType,
} from '@platform/shared-types';
import { apiClient } from '@/lib/api-client';
import {
  Plus,
  Sparkles,
  CheckCircle2,
  Building2,
  BookOpen,
  Download,
  UploadCloud,
  FileSpreadsheet,
  Table2,
} from 'lucide-react';

function pickDefaultGroupId(groups: any[], direction?: string): string {
  if (!groups.length) return '';
  const findBy = (re: RegExp) => groups.find((g) => re.test(String(g.name || '')));
  if (direction === 'CREDIT') {
    return (
      findBy(/indirect\s*income|sales|revenue/i)?.id ||
      findBy(/sundry\s*debtor|receivable/i)?.id ||
      groups[0].id
    );
  }
  return (
    findBy(/indirect\s*expense|expense/i)?.id ||
    findBy(/sundry\s*creditor|payable/i)?.id ||
    groups[0].id
  );
}

function getRowPattern(row: any): string {
  const d = row?.parsedData || {};
  return String(
    d.ruleMatch?.extractedKey || d.extractedKey || d.partyName || d.narration || '',
  ).trim();
}

export function CreateMissingLedgerDialog({
  open,
  onOpenChange,
  companyId,
  batchId,
  row,
  scope,
  onDone,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  companyId: string;
  batchId: string;
  row: any | null;
  scope: string;
  onDone: (msg: string) => void;
}) {
  const direction = row?.parsedData?.bankDirection as 'DEBIT' | 'CREDIT' | undefined;

  const [mode, setMode] = useState<'PARTY' | 'LEDGER'>('PARTY');
  const [groups, setGroups] = useState<any[]>([]);

  // Full Party form fields (mirrors PartyDialog)
  const [partyForm, setPartyForm] = useState({
    name: '',
    tradeName: '',
    partyType: 'CUSTOMER' as 'CUSTOMER' | 'VENDOR' | 'BOTH',
    registrationType: PartyRegistrationType.REGULAR,
    gstin: '',
    pan: '',
    currency: 'INR',
    email: '',
    phone: '',
    billingAddressLine1: '',
    billingCity: '',
    billingState: 'Maharashtra',
    billingStateCode: '27',
    billingPincode: '',
    creditLimit: '',
    paymentTermsDays: '',
  });

  // General Ledger form fields
  const [ledgerForm, setLedgerForm] = useState({
    name: '',
    groupId: '',
    code: '',
    openingBalance: '',
    gstTaxType: '',
    gstRate: '',
    tallyLedgerName: '',
  });

  const [bookingMode, setBookingMode] = useState('');
  const [createRule, setCreateRule] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isGstinForbidden =
    partyForm.registrationType === PartyRegistrationType.UNREGISTERED ||
    partyForm.registrationType === PartyRegistrationType.OVERSEAS;

  useEffect(() => {
    if (!open || !companyId) return;
    setError(null);
    const initialName = getRowPattern(row);
    setMode('PARTY');
    setPartyForm({
      name: initialName,
      tradeName: '',
      partyType: direction === 'CREDIT' ? 'CUSTOMER' : 'VENDOR',
      registrationType: PartyRegistrationType.REGULAR,
      gstin: '',
      pan: '',
      currency: 'INR',
      email: '',
      phone: '',
      billingAddressLine1: '',
      billingCity: '',
      billingState: 'Maharashtra',
      billingStateCode: '27',
      billingPincode: '',
      creditLimit: '',
      paymentTermsDays: '',
    });
    setLedgerForm({
      name: initialName,
      groupId: '',
      code: '',
      openingBalance: '',
      gstTaxType: '',
      gstRate: '',
      tallyLedgerName: '',
    });
    setBookingMode(row?.parsedData?.bankBookingMode || '');
    setCreateRule(true);

    apiClient
      .listLedgerGroups(companyId)
      .then((gs) => {
        const list = Array.isArray(gs) ? gs : [];
        setGroups(list);
        setLedgerForm((prev) => ({ ...prev, groupId: pickDefaultGroupId(list, direction) }));
      })
      .catch(() => setGroups([]));
  }, [open, companyId, row, direction]);

  const handleGstinChange = (val: string) => {
    const clean = val.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15);
    let updatedStateCode = partyForm.billingStateCode;
    let updatedStateName = partyForm.billingState;
    let updatedPan = partyForm.pan;
    if (clean.length >= 2) {
      const code = clean.substring(0, 2);
      const st = INDIAN_GST_STATES_LIST.find((s) => s.code === code);
      if (st) {
        updatedStateCode = st.code;
        updatedStateName = st.name;
      }
    }
    if (clean.length >= 12) updatedPan = clean.substring(2, 12);
    setPartyForm((prev) => ({
      ...prev,
      gstin: clean,
      pan: updatedPan,
      billingStateCode: updatedStateCode,
      billingState: updatedStateName,
    }));
  };

  const handleStateChange = (stateCode: string) => {
    const match = INDIAN_GST_STATES_LIST.find((s) => s.code === stateCode);
    setPartyForm((prev) => ({
      ...prev,
      billingStateCode: stateCode,
      billingState: match?.name || stateCode,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      let targetLedgerId: string | null = null;
      let targetLedgerName = '';

      if (mode === 'PARTY') {
        if (!partyForm.name.trim()) {
          setError('Party Name is required.');
          setSaving(false);
          return;
        }
        const createdParty = await apiClient.createParty(companyId, {
          ...partyForm,
          name: partyForm.name.trim(),
          creditLimit: partyForm.creditLimit ? partyForm.creditLimit : '0',
          paymentTermsDays: partyForm.paymentTermsDays ? Number(partyForm.paymentTermsDays) : 0,
          gstin: isGstinForbidden ? undefined : partyForm.gstin.trim() || undefined,
        });
        targetLedgerId = createdParty?.ledgerId || null;
        targetLedgerName = createdParty?.name || partyForm.name.trim();
        if (!targetLedgerId) {
          throw new Error('Party was created but no linked ledger ID was returned.');
        }
      } else {
        if (!ledgerForm.name.trim() || !ledgerForm.groupId) {
          setError('Enter a ledger name and select a ledger group.');
          setSaving(false);
          return;
        }
        const createdLedger = await apiClient.createLedger(companyId, {
          name: ledgerForm.name.trim(),
          groupId: ledgerForm.groupId,
          ...(ledgerForm.code.trim() ? { code: ledgerForm.code.trim() } : {}),
          ...(ledgerForm.openingBalance ? { openingBalance: Number(ledgerForm.openingBalance) } : {}),
          ...(ledgerForm.gstTaxType ? { gstTaxType: ledgerForm.gstTaxType } : {}),
          ...(ledgerForm.gstRate ? { gstRate: Number(ledgerForm.gstRate) } : {}),
          ...(ledgerForm.tallyLedgerName.trim()
            ? { tallyLedgerName: ledgerForm.tallyLedgerName.trim() }
            : {}),
        });
        targetLedgerId = createdLedger.id;
        targetLedgerName = createdLedger.name;
      }

      if (createRule && row && targetLedgerId) {
        const pattern = getRowPattern(row) || targetLedgerName;
        await apiClient.createMappingRule(companyId, {
          scope,
          fieldType: 'ledger',
          matchType: 'exact_norm',
          sourceText: pattern,
          conditions: scope === 'BANK_STATEMENT' && direction ? { direction } : {},
          actions: {
            targetLedgerId,
            targetLedgerName,
            ...(bookingMode ? { bookingMode } : {}),
          },
        });
      }

      if (row && targetLedgerId) {
        await apiClient.updateImportRow(companyId, batchId, row.id, {
          ledgerId: targetLedgerId,
          ...(bookingMode ? { bankBookingMode: bookingMode } : {}),
          rememberRule: createRule,
        });
      } else {
        await apiClient.revalidateImportBatch(companyId, batchId);
      }

      onDone(
        `Created ${mode === 'PARTY' ? 'party & linked ledger' : 'ledger'} "${targetLedgerName}"${
          createRule ? ' and saved auto-mapping rule' : ''
        }.`,
      );
      onOpenChange(false);
    } catch (err: any) {
      setError(err?.message || 'Failed to create ledger');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[88vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Plus className="h-4 w-4 text-brand-text" />
            {scope === 'BANK_STATEMENT' ? 'Create Missing Party (Customer / Vendor)' : 'Create Missing Party / Ledger'}
          </DialogTitle>
          <DialogDescription>
            {scope === 'BANK_STATEMENT'
              ? 'Create a Party master (Customer, Vendor, or Both) with GSTIN, PAN, address & linked ledger.'
              : 'Create a full Party master (with GSTIN, PAN, address & linked ledger) or a General Ledger (Expense, Income, Asset).'}
          </DialogDescription>
        </DialogHeader>

        {/* Mode Tabs (non-bank scopes only; Bank Statement uses Party Customer/Vendor/Both) */}
        {scope !== 'BANK_STATEMENT' && (
          <div className="flex items-center gap-2 border-b border-subtle pb-3">
            <button
              type="button"
              onClick={() => setMode('PARTY')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                mode === 'PARTY'
                  ? 'bg-brand text-white'
                  : 'bg-surface-sunken text-secondary hover:text-primary'
              }`}
            >
              <Building2 className="h-3.5 w-3.5" />
              Party (Customer / Vendor + Linked Ledger)
            </button>
            <button
              type="button"
              onClick={() => setMode('LEDGER')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                mode === 'LEDGER'
                  ? 'bg-brand text-white'
                  : 'bg-surface-sunken text-secondary hover:text-primary'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              General Ledger (Expense / Income / Asset)
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 overflow-y-auto flex-1 pr-1 text-xs">
          {error && (
            <div className="rounded-lg border border-status-danger/30 bg-status-danger-subtle px-3 py-2 text-status-danger-text">
              {error}
            </div>
          )}

          {mode === 'PARTY' ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-secondary mb-1">Party / Legal Name *</label>
                  <Input
                    size="sm"
                    value={partyForm.name}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setPartyForm((p) => ({ ...p, name: e.target.value }))
                    }
                    placeholder="e.g. Tata Consultancy Services Ltd"
                  />
                </div>
                <div>
                  <label className="block font-medium text-secondary mb-1">Trade Name (Optional)</label>
                  <Input
                    size="sm"
                    value={partyForm.tradeName}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setPartyForm((p) => ({ ...p, tradeName: e.target.value }))
                    }
                    placeholder="Brand / DBA name"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-secondary mb-1">Party Type *</label>
                  <select
                    value={partyForm.partyType}
                    onChange={(e) =>
                      setPartyForm((p) => ({ ...p, partyType: e.target.value as any }))
                    }
                    className="w-full h-9 rounded-lg border border-default bg-surface px-2.5 text-xs text-primary"
                  >
                    <option value="CUSTOMER">Customer (Sundry Debtors)</option>
                    <option value="VENDOR">Vendor (Sundry Creditors)</option>
                    <option value="BOTH">Both (Customer &amp; Vendor)</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-secondary mb-1">Registration Type</label>
                  <select
                    value={partyForm.registrationType}
                    onChange={(e) => {
                      const val = e.target.value as PartyRegistrationType;
                      const noGstin =
                        val === PartyRegistrationType.UNREGISTERED ||
                        val === PartyRegistrationType.OVERSEAS;
                      setPartyForm((p) => ({
                        ...p,
                        registrationType: val,
                        gstin: noGstin ? '' : p.gstin,
                      }));
                    }}
                    className="w-full h-9 rounded-lg border border-default bg-surface px-2.5 text-xs text-primary"
                  >
                    <option value={PartyRegistrationType.REGULAR}>Regular GST</option>
                    <option value={PartyRegistrationType.COMPOSITION}>Composition Dealer</option>
                    <option value={PartyRegistrationType.UNREGISTERED}>Unregistered / B2C</option>
                    <option value={PartyRegistrationType.OVERSEAS}>Overseas / Export-Import</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-secondary mb-1">Currency</label>
                  <select
                    value={partyForm.currency}
                    onChange={(e) => setPartyForm((p) => ({ ...p, currency: e.target.value }))}
                    className="w-full h-9 rounded-lg border border-default bg-surface px-2.5 text-xs text-primary"
                  >
                    {WORLD_CURRENCIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code} — {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-secondary mb-1">
                    GSTIN {isGstinForbidden ? '(Disabled for Unregistered/Overseas)' : ''}
                  </label>
                  <Input
                    size="sm"
                    disabled={isGstinForbidden}
                    value={partyForm.gstin}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => handleGstinChange(e.target.value)}
                    placeholder="27AAAAA0000A1Z5"
                    maxLength={15}
                  />
                </div>
                <div>
                  <label className="block font-medium text-secondary mb-1">PAN (Auto-filled from GSTIN)</label>
                  <Input
                    size="sm"
                    value={partyForm.pan}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setPartyForm((p) => ({ ...p, pan: e.target.value.toUpperCase().slice(0, 10) }))
                    }
                    placeholder="AAAAA0000A"
                    maxLength={10}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-secondary mb-1">Email</label>
                  <Input
                    size="sm"
                    type="email"
                    value={partyForm.email}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setPartyForm((p) => ({ ...p, email: e.target.value }))
                    }
                    placeholder="accounts@company.com"
                  />
                </div>
                <div>
                  <label className="block font-medium text-secondary mb-1">Phone</label>
                  <Input
                    size="sm"
                    value={partyForm.phone}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setPartyForm((p) => ({ ...p, phone: e.target.value }))
                    }
                    placeholder="+91 9876543210"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-secondary mb-1">Billing Address</label>
                <Input
                  size="sm"
                  value={partyForm.billingAddressLine1}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setPartyForm((p) => ({ ...p, billingAddressLine1: e.target.value }))
                  }
                  placeholder="Street, building, floor"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-secondary mb-1">City</label>
                  <Input
                    size="sm"
                    value={partyForm.billingCity}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setPartyForm((p) => ({ ...p, billingCity: e.target.value }))
                    }
                    placeholder="Mumbai"
                  />
                </div>
                <div>
                  <label className="block font-medium text-secondary mb-1">State</label>
                  <select
                    value={partyForm.billingStateCode}
                    onChange={(e) => handleStateChange(e.target.value)}
                    className="w-full h-9 rounded-lg border border-default bg-surface px-2.5 text-xs text-primary"
                  >
                    {INDIAN_GST_STATES_LIST.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.code} — {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-secondary mb-1">Pincode</label>
                  <Input
                    size="sm"
                    value={partyForm.billingPincode}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setPartyForm((p) => ({ ...p, billingPincode: e.target.value.slice(0, 6) }))
                    }
                    placeholder="400001"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-secondary mb-1">Credit Limit (₹)</label>
                  <Input
                    size="sm"
                    type="number"
                    value={partyForm.creditLimit}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setPartyForm((p) => ({ ...p, creditLimit: e.target.value }))
                    }
                    placeholder="0"
                  />
                </div>
                <div>
                  <label className="block font-medium text-secondary mb-1">Payment Terms (Days)</label>
                  <Input
                    size="sm"
                    type="number"
                    value={partyForm.paymentTermsDays}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setPartyForm((p) => ({ ...p, paymentTermsDays: e.target.value }))
                    }
                    placeholder="30"
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-secondary mb-1">Ledger Name *</label>
                  <Input
                    size="sm"
                    value={ledgerForm.name}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setLedgerForm((l) => ({ ...l, name: e.target.value }))
                    }
                    placeholder="e.g. Cloud Hosting Expenses"
                  />
                </div>
                <div>
                  <label className="block font-medium text-secondary mb-1">Ledger Group *</label>
                  <select
                    value={ledgerForm.groupId}
                    onChange={(e) => setLedgerForm((l) => ({ ...l, groupId: e.target.value }))}
                    className="w-full h-9 rounded-lg border border-default bg-surface px-2.5 text-xs text-primary"
                  >
                    <option value="">Choose group…</option>
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-secondary mb-1">Ledger Code (Optional)</label>
                  <Input
                    size="sm"
                    value={ledgerForm.code}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setLedgerForm((l) => ({ ...l, code: e.target.value }))
                    }
                    placeholder="e.g. EXP-401"
                  />
                </div>
                <div>
                  <label className="block font-medium text-secondary mb-1">Opening Balance (₹)</label>
                  <Input
                    size="sm"
                    type="number"
                    step="0.01"
                    value={ledgerForm.openingBalance}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setLedgerForm((l) => ({ ...l, openingBalance: e.target.value }))
                    }
                    placeholder="0.00"
                  />
                </div>
                <div>
                  <label className="block font-medium text-secondary mb-1">Tally Ledger Name</label>
                  <Input
                    size="sm"
                    value={ledgerForm.tallyLedgerName}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setLedgerForm((l) => ({ ...l, tallyLedgerName: e.target.value }))
                    }
                    placeholder="Optional Tally alias"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-secondary mb-1">GST Tax Type (Optional)</label>
                  <select
                    value={ledgerForm.gstTaxType}
                    onChange={(e) => setLedgerForm((l) => ({ ...l, gstTaxType: e.target.value }))}
                    className="w-full h-9 rounded-lg border border-default bg-surface px-2.5 text-xs text-primary"
                  >
                    <option value="">None / Not Applicable</option>
                    <option value="CGST">CGST</option>
                    <option value="SGST">SGST</option>
                    <option value="IGST">IGST</option>
                    <option value="CESS">CESS</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-secondary mb-1">GST Rate % (Optional)</label>
                  <Input
                    size="sm"
                    type="number"
                    step="0.01"
                    value={ledgerForm.gstRate}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setLedgerForm((l) => ({ ...l, gstRate: e.target.value }))
                    }
                    placeholder="18"
                  />
                </div>
              </div>
            </div>
          )}

          {scope === 'BANK_STATEMENT' && (
            <div className="pt-1 border-t border-subtle">
              <label className="block font-medium text-secondary mb-1">Default Booking Mode</label>
              <select
                value={bookingMode}
                onChange={(e) => setBookingMode(e.target.value)}
                className="w-full h-9 rounded-lg border border-default bg-surface px-2.5 text-xs text-primary"
              >
                <option value="">Auto ({direction === 'CREDIT' ? 'Receipt' : 'Payment'})</option>
                <option value="PAYMENT">Payment (Vendor)</option>
                <option value="EXPENSE">Book Expense</option>
                <option value="RECEIPT">Receipt (Customer)</option>
                <option value="INCOME">Book Income</option>
                <option value="SALES">Book Sales</option>
                <option value="CONTRA">Contra (Bank / Cash)</option>
              </select>
            </div>
          )}

          <label className="flex items-center gap-2 text-secondary cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={createRule}
              onChange={(e) => setCreateRule(e.target.checked)}
              className="rounded border-default text-brand"
            />
            <span>Create rule so future transactions with this description auto-select this ledger</span>
          </label>

          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={saving}>
              {mode === 'PARTY' ? 'Create Party & Map Ledger' : 'Create & Map Ledger'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface BulkLedgerItem {
  key: string;
  selected: boolean;
  createAs: 'CUSTOMER' | 'VENDOR' | 'BOTH' | 'LEDGER';
  name: string;
  tradeName: string;
  registrationType: PartyRegistrationType;
  gstin: string;
  pan: string;
  currency: string;
  email: string;
  phone: string;
  billingAddressLine1: string;
  billingCity: string;
  stateCode: string;
  billingPincode: string;
  creditLimit: string;
  paymentTermsDays: string;
  groupId: string;
  code: string;
  openingBalance: string;
  tallyLedgerName: string;
  gstTaxType: string;
  gstRate: string;
  bookingMode: string;
  direction?: 'DEBIT' | 'CREDIT';
  sampleNarration: string;
  rowCount: number;
}

export function BulkCreateLedgersDialog({
  open,
  onOpenChange,
  companyId,
  batchId,
  rows,
  scope,
  onDone,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  companyId: string;
  batchId: string;
  rows: any[];
  scope: string;
  onDone: (msg: string) => void;
}) {
  const [tab, setTab] = useState<'TABLE' | 'EXCEL'>('TABLE');
  const [groups, setGroups] = useState<any[]>([]);
  const [items, setItems] = useState<BulkLedgerItem[]>([]);
  const [createRules, setCreateRules] = useState(true);
  const [saving, setSaving] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadInfo, setUploadInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !companyId) return;
    setError(null);
    setUploadInfo(null);
    setTab('TABLE');
    apiClient
      .listLedgerGroups(companyId)
      .then((gs) => {
        const list = Array.isArray(gs) ? gs : [];
        setGroups(list);
        const byKey = new Map<string, BulkLedgerItem>();
        for (const r of rows) {
          const isFuzzyOnly = r?.parsedData?.ruleMatch?.source === 'fuzzy_master';
          if (r.generatedVoucherId || (r.matchedLedgerId && !isFuzzyOnly)) continue;
          const pattern = getRowPattern(r);
          if (!pattern) continue;
          const normKey = pattern.toLowerCase();
          const dir = r?.parsedData?.bankDirection as 'DEBIT' | 'CREDIT' | undefined;
          const existing = byKey.get(normKey);
          if (existing) {
            existing.rowCount++;
          } else {
            const gstin = String(r?.parsedData?.partyGstin || '');
            byKey.set(normKey, {
              key: normKey,
              selected: true,
              createAs: dir === 'CREDIT' ? 'CUSTOMER' : 'VENDOR',
              name: pattern,
              tradeName: '',
              registrationType: gstin ? PartyRegistrationType.REGULAR : PartyRegistrationType.UNREGISTERED,
              gstin,
              pan: gstin.length >= 12 ? gstin.slice(2, 12) : '',
              currency: 'INR',
              email: '',
              phone: '',
              billingAddressLine1: '',
              billingCity: '',
              stateCode: String(r?.parsedData?.placeOfSupply || '27'),
              billingPincode: '',
              creditLimit: '',
              paymentTermsDays: '',
              groupId: pickDefaultGroupId(list, dir),
              code: '',
              openingBalance: '',
              tallyLedgerName: '',
              gstTaxType: '',
              gstRate: '',
              bookingMode: String(r?.parsedData?.bankBookingMode || ''),
              direction: dir,
              sampleNarration: String(r?.parsedData?.narration || pattern),
              rowCount: 1,
            });
          }
        }
        setItems(Array.from(byKey.values()));
      })
      .catch(() => setGroups([]));
  }, [open, companyId, rows]);

  const updateItem = (idx: number, patch: Partial<BulkLedgerItem>) => {
    setItems((prev) => prev.map((x, i) => (i === idx ? { ...x, ...patch } : x)));
  };

  const handleDownloadTemplate = async () => {
    setDownloading(true);
    setError(null);
    try {
      await apiClient.downloadMissingLedgersTemplate(companyId, batchId);
    } catch (err: any) {
      setError(err?.message || 'Failed to download Excel template');
    } finally {
      setDownloading(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    setUploadInfo(null);
    try {
      const res = await apiClient.parseBulkLedgersFile(companyId, batchId, file);
      const parsedItems = (res?.items || []) as BulkLedgerItem[];
      if (!parsedItems.length) {
        setError('No valid rows found in the uploaded file. Check the Name* column.');
      } else {
        setItems(parsedItems);
        setUploadInfo(`Loaded ${parsedItems.length} row(s) from "${file.name}". Review below and click Create & Map.`);
        setTab('TABLE');
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to parse uploaded file');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleBulkCreate = async () => {
    const selected = items.filter((i) => i.selected && i.name.trim());
    if (!selected.length) {
      setError('Select at least one item with a valid name.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const rulesToCreate: any[] = [];
      let createdCount = 0;
      for (const item of selected) {
        let targetLedgerId: string | null = null;
        let targetLedgerName = item.name.trim();

        if (item.createAs === 'LEDGER') {
          if (!item.groupId) continue;
          const created = await apiClient.createLedger(companyId, {
            name: targetLedgerName,
            groupId: item.groupId,
            ...(item.code.trim() ? { code: item.code.trim() } : {}),
            ...(item.openingBalance ? { openingBalance: Number(item.openingBalance) } : {}),
            ...(item.tallyLedgerName.trim() ? { tallyLedgerName: item.tallyLedgerName.trim() } : {}),
            ...(item.gstTaxType ? { gstTaxType: item.gstTaxType } : {}),
            ...(item.gstRate ? { gstRate: Number(item.gstRate) } : {}),
          });
          targetLedgerId = created.id;
          targetLedgerName = created.name;
        } else {
          const cleanGstin = item.gstin.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15);
          const isNoGstin =
            item.registrationType === PartyRegistrationType.UNREGISTERED ||
            item.registrationType === PartyRegistrationType.OVERSEAS;
          const stateObj = INDIAN_GST_STATES_LIST.find((s) => s.code === item.stateCode);
          const createdParty = await apiClient.createParty(companyId, {
            name: targetLedgerName,
            ...(item.tradeName.trim() ? { tradeName: item.tradeName.trim() } : {}),
            partyType: item.createAs,
            registrationType: item.registrationType,
            ...(!isNoGstin && cleanGstin ? { gstin: cleanGstin } : {}),
            ...(item.pan.trim() ? { pan: item.pan.trim().toUpperCase() } : cleanGstin.length >= 12 ? { pan: cleanGstin.slice(2, 12) } : {}),
            currency: item.currency || 'INR',
            ...(item.email.trim() ? { email: item.email.trim() } : {}),
            ...(item.phone.trim() ? { phone: item.phone.trim() } : {}),
            ...(item.billingAddressLine1.trim() ? { billingAddressLine1: item.billingAddressLine1.trim() } : {}),
            ...(item.billingCity.trim() ? { billingCity: item.billingCity.trim() } : {}),
            billingStateCode: item.stateCode || '27',
            billingState: stateObj?.name || 'Maharashtra',
            ...(item.billingPincode.trim() ? { billingPincode: item.billingPincode.trim() } : {}),
            creditLimit: item.creditLimit ? item.creditLimit : '0',
            paymentTermsDays: item.paymentTermsDays ? Number(item.paymentTermsDays) : 0,
          });
          targetLedgerId = createdParty?.ledgerId || null;
          targetLedgerName = createdParty?.name || targetLedgerName;
        }

        if (targetLedgerId) {
          createdCount++;
          if (createRules) {
            rulesToCreate.push({
              scope,
              fieldType: 'ledger',
              matchType: 'exact_norm',
              sourceText: item.name.trim(),
              conditions:
                scope === 'BANK_STATEMENT' && item.direction ? { direction: item.direction } : {},
              actions: {
                targetLedgerId,
                targetLedgerName,
                ...(item.bookingMode ? { bookingMode: item.bookingMode } : {}),
              },
            });
          }
        }
      }
      if (rulesToCreate.length > 0) {
        await apiClient.createMappingRulesBulk(companyId, rulesToCreate);
      }
      await apiClient.revalidateImportBatch(companyId, batchId);
      onDone(
        `Created ${createdCount} party/ledger(s)${
          rulesToCreate.length ? ` and ${rulesToCreate.length} auto-mapping rule(s)` : ''
        }, and re-validated batch.`,
      );
      onOpenChange(false);
    } catch (err: any) {
      setError(err?.message || 'Bulk creation failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] max-w-6xl max-h-[88vh] flex flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle>
            {scope === 'BANK_STATEMENT'
              ? 'Bulk Create Missing Parties (Customer / Vendor)'
              : 'Bulk Create Missing Parties & Ledgers'}
          </DialogTitle>
          <DialogDescription>
            {scope === 'BANK_STATEMENT'
              ? 'Fill out full Customer / Vendor / Both details in the scrollable table, or download the pre-filled Excel template and upload it back.'
              : 'Fill out full Party or General Ledger details in the scrollable table, or download the pre-filled Excel template and upload it back.'}
          </DialogDescription>
        </DialogHeader>

        {/* Tabs */}
        <div className="flex items-center justify-between gap-2 border-b border-subtle pb-2.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTab('TABLE')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                tab === 'TABLE'
                  ? 'bg-brand text-white'
                  : 'bg-surface-sunken text-secondary hover:text-primary'
              }`}
            >
              <Table2 className="h-3.5 w-3.5" />
              Scrollable Table ({items.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('EXCEL')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                tab === 'EXCEL'
                  ? 'bg-brand text-white'
                  : 'bg-surface-sunken text-secondary hover:text-primary'
              }`}
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Excel / CSV Upload
            </button>
          </div>

          <Button
            type="button"
            variant="outline"
            size="xs"
            loading={downloading}
            onClick={handleDownloadTemplate}
          >
            <Download className="h-3.5 w-3.5 mr-1" />
            Download Excel Template
          </Button>
        </div>

        {error && (
          <div className="rounded-lg border border-status-danger/30 bg-status-danger-subtle px-3 py-2 text-xs text-status-danger-text">
            {error}
          </div>
        )}
        {uploadInfo && (
          <div className="rounded-lg border border-status-success/30 bg-status-success-subtle px-3 py-2 text-xs text-status-success-text">
            {uploadInfo}
          </div>
        )}

        {tab === 'EXCEL' ? (
          <div className="flex-1 overflow-y-auto py-4 space-y-4 text-xs">
            <div className="rounded-xl border border-subtle bg-surface-sunken/50 p-4 space-y-2">
              <div className="font-semibold text-primary">Step 1: Download Pre-filled Excel Template</div>
              <p className="text-secondary">
                The template already includes all unmatched names from this statement along with a Reference Guide sheet for valid Ledger Groups, Registration Types, State Codes, and Booking Modes.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                loading={downloading}
                onClick={handleDownloadTemplate}
              >
                <Download className="h-4 w-4 mr-1.5" />
                Download Pre-filled .xlsx Template
              </Button>
            </div>

            <div className="rounded-xl border-2 border-dashed border-default bg-surface p-8 text-center space-y-3">
              <UploadCloud className="h-8 w-8 text-brand-text mx-auto" />
              <div className="font-semibold text-primary">Step 2: Upload Filled Excel / CSV File</div>
              <p className="text-secondary max-w-md mx-auto">
                Upload your completed <code>.xlsx</code>, <code>.xls</code>, or <code>.csv</code> file. All rows will load into the Scrollable Table for final review before creating.
              </p>
              <label className="inline-flex items-center justify-center rounded-lg bg-brand px-4 py-2 text-xs font-medium text-white cursor-pointer hover:opacity-90">
                <span>{uploading ? 'Parsing file…' : 'Choose Excel / CSV File'}</span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  disabled={uploading}
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>
            </div>
          </div>
        ) : (
          <div className="min-w-0 w-full overflow-auto flex-1 border border-subtle rounded-lg">
            <table className="w-max min-w-full text-left text-xs border-collapse">
              <thead className="bg-surface-sunken border-b border-default text-muted sticky top-0 z-20">
                <tr>
                  <th className="py-2 px-2.5 w-8 sticky left-0 bg-surface-sunken z-30"></th>
                  <th className="py-2 px-2.5 min-w-[210px] sticky left-8 bg-surface-sunken z-30 border-r border-subtle">
                    Party Name *
                  </th>
                  <th className="py-2 px-2.5 min-w-[165px]">Party Type</th>
                  {scope === 'BANK_STATEMENT' && (
                    <th className="py-2 px-2.5 min-w-[130px]">Booking Mode</th>
                  )}
                  <th className="py-2 px-2.5 min-w-[150px]">Trade Name</th>
                  <th className="py-2 px-2.5 min-w-[140px]">Registration</th>
                  <th className="py-2 px-2.5 min-w-[160px]">GSTIN</th>
                  <th className="py-2 px-2.5 min-w-[120px]">PAN</th>
                  <th className="py-2 px-2.5 min-w-[90px]">Currency</th>
                  <th className="py-2 px-2.5 min-w-[170px]">Email</th>
                  <th className="py-2 px-2.5 min-w-[130px]">Phone</th>
                  <th className="py-2 px-2.5 min-w-[200px]">Billing Address</th>
                  <th className="py-2 px-2.5 min-w-[120px]">City</th>
                  <th className="py-2 px-2.5 min-w-[155px]">State</th>
                  <th className="py-2 px-2.5 min-w-[100px]">Pincode</th>
                  <th className="py-2 px-2.5 min-w-[110px]">Credit Limit</th>
                  <th className="py-2 px-2.5 min-w-[110px]">Terms (Days)</th>
                  {scope !== 'BANK_STATEMENT' && (
                    <>
                      <th className="py-2 px-2.5 min-w-[180px]">Ledger Group (General)</th>
                      <th className="py-2 px-2.5 min-w-[110px]">Ledger Code</th>
                      <th className="py-2 px-2.5 min-w-[120px]">Opening Bal</th>
                      <th className="py-2 px-2.5 min-w-[150px]">Tally Name</th>
                      <th className="py-2 px-2.5 min-w-[110px]">GST Type</th>
                      <th className="py-2 px-2.5 min-w-[90px]">GST %</th>
                    </>
                  )}
                  <th className="py-2 px-2.5 text-right">Rows</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle">
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={scope === 'BANK_STATEMENT' ? 18 : 24} className="py-8 text-center text-muted">
                      No unmatched party names found in this batch. You can still upload an Excel file in the Excel / CSV Upload tab.
                    </td>
                  </tr>
                ) : (
                  items.map((item, idx) => {
                    const isLedger = item.createAs === 'LEDGER';
                    const isNoGstin =
                      item.registrationType === PartyRegistrationType.UNREGISTERED ||
                      item.registrationType === PartyRegistrationType.OVERSEAS;
                    return (
                      <tr key={item.key} className="hover:bg-surface-sunken/30">
                        <td className="py-2 px-2.5 sticky left-0 bg-surface z-10">
                          <input
                            type="checkbox"
                            checked={item.selected}
                            onChange={(e) => updateItem(idx, { selected: e.target.checked })}
                          />
                        </td>
                        <td className="py-2 px-2.5 sticky left-8 bg-surface z-10 border-r border-subtle">
                          <Input
                            size="sm"
                            value={item.name}
                            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                              updateItem(idx, { name: e.target.value })
                            }
                          />
                          <span className="block text-[10px] text-muted truncate max-w-[195px] mt-0.5">
                            {item.sampleNarration}
                          </span>
                        </td>
                        <td className="py-2 px-2.5">
                          <select
                            value={item.createAs}
                            onChange={(e) => updateItem(idx, { createAs: e.target.value as any })}
                            className="w-full h-8 rounded-md border border-default bg-surface px-2 text-xs text-primary"
                          >
                            <option value="CUSTOMER">Customer (Party)</option>
                            <option value="VENDOR">Vendor (Party)</option>
                            <option value="BOTH">Both (Party)</option>
                            {scope !== 'BANK_STATEMENT' && (
                              <option value="LEDGER">General Ledger</option>
                            )}
                          </select>
                        </td>
                        {scope === 'BANK_STATEMENT' && (
                          <td className="py-2 px-2.5">
                            <select
                              value={item.bookingMode}
                              onChange={(e) => updateItem(idx, { bookingMode: e.target.value })}
                              className="w-full h-8 rounded-md border border-default bg-surface px-2 text-xs text-primary"
                            >
                              <option value="">Auto</option>
                              <option value="PAYMENT">Payment</option>
                              <option value="EXPENSE">Expense</option>
                              <option value="RECEIPT">Receipt</option>
                              <option value="INCOME">Income</option>
                              <option value="SALES">Sales</option>
                              <option value="CONTRA">Contra</option>
                            </select>
                          </td>
                        )}
                        <td className="py-2 px-2.5">
                          {!isLedger ? (
                            <Input
                              size="sm"
                              value={item.tradeName}
                              placeholder="Trade name"
                              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                updateItem(idx, { tradeName: e.target.value })
                              }
                            />
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className="py-2 px-2.5">
                          {!isLedger ? (
                            <select
                              value={item.registrationType}
                              onChange={(e) => {
                                const val = e.target.value as PartyRegistrationType;
                                const noG =
                                  val === PartyRegistrationType.UNREGISTERED ||
                                  val === PartyRegistrationType.OVERSEAS;
                                updateItem(idx, {
                                  registrationType: val,
                                  gstin: noG ? '' : item.gstin,
                                });
                              }}
                              className="w-full h-8 rounded-md border border-default bg-surface px-2 text-xs text-primary"
                            >
                              <option value={PartyRegistrationType.REGULAR}>Regular</option>
                              <option value={PartyRegistrationType.COMPOSITION}>Composition</option>
                              <option value={PartyRegistrationType.UNREGISTERED}>Unregistered</option>
                              <option value={PartyRegistrationType.OVERSEAS}>Overseas</option>
                            </select>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className="py-2 px-2.5">
                          {!isLedger ? (
                            <Input
                              size="sm"
                              disabled={isNoGstin}
                              placeholder="GSTIN"
                              maxLength={15}
                              value={item.gstin}
                              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                                const clean = e.target.value
                                  .toUpperCase()
                                  .replace(/[^A-Z0-9]/g, '')
                                  .slice(0, 15);
                                const stCode =
                                  clean.length >= 2 &&
                                  INDIAN_GST_STATES_LIST.some((s) => s.code === clean.slice(0, 2))
                                    ? clean.slice(0, 2)
                                    : item.stateCode;
                                const pan = clean.length >= 12 ? clean.slice(2, 12) : item.pan;
                                updateItem(idx, { gstin: clean, stateCode: stCode, pan });
                              }}
                            />
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className="py-2 px-2.5">
                          {!isLedger ? (
                            <Input
                              size="sm"
                              placeholder="PAN"
                              maxLength={10}
                              value={item.pan}
                              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                updateItem(idx, { pan: e.target.value.toUpperCase().slice(0, 10) })
                              }
                            />
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className="py-2 px-2.5">
                          {!isLedger ? (
                            <select
                              value={item.currency}
                              onChange={(e) => updateItem(idx, { currency: e.target.value })}
                              className="w-full h-8 rounded-md border border-default bg-surface px-2 text-xs text-primary"
                            >
                              {WORLD_CURRENCIES.map((c) => (
                                <option key={c.code} value={c.code}>
                                  {c.code}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className="py-2 px-2.5">
                          {!isLedger ? (
                            <Input
                              size="sm"
                              type="email"
                              placeholder="Email"
                              value={item.email}
                              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                updateItem(idx, { email: e.target.value })
                              }
                            />
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className="py-2 px-2.5">
                          {!isLedger ? (
                            <Input
                              size="sm"
                              placeholder="Phone"
                              value={item.phone}
                              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                updateItem(idx, { phone: e.target.value })
                              }
                            />
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className="py-2 px-2.5">
                          {!isLedger ? (
                            <Input
                              size="sm"
                              placeholder="Billing address"
                              value={item.billingAddressLine1}
                              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                updateItem(idx, { billingAddressLine1: e.target.value })
                              }
                            />
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className="py-2 px-2.5">
                          {!isLedger ? (
                            <Input
                              size="sm"
                              placeholder="City"
                              value={item.billingCity}
                              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                updateItem(idx, { billingCity: e.target.value })
                              }
                            />
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className="py-2 px-2.5">
                          {!isLedger ? (
                            <select
                              value={item.stateCode}
                              onChange={(e) => updateItem(idx, { stateCode: e.target.value })}
                              className="w-full h-8 rounded-md border border-default bg-surface px-2 text-xs text-primary"
                            >
                              {INDIAN_GST_STATES_LIST.map((s) => (
                                <option key={s.code} value={s.code}>
                                  {s.code} — {s.name}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className="py-2 px-2.5">
                          {!isLedger ? (
                            <Input
                              size="sm"
                              placeholder="Pincode"
                              maxLength={6}
                              value={item.billingPincode}
                              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                updateItem(idx, { billingPincode: e.target.value.slice(0, 6) })
                              }
                            />
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className="py-2 px-2.5">
                          {!isLedger ? (
                            <Input
                              size="sm"
                              type="number"
                              placeholder="0"
                              value={item.creditLimit}
                              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                updateItem(idx, { creditLimit: e.target.value })
                              }
                            />
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className="py-2 px-2.5">
                          {!isLedger ? (
                            <Input
                              size="sm"
                              type="number"
                              placeholder="30"
                              value={item.paymentTermsDays}
                              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                updateItem(idx, { paymentTermsDays: e.target.value })
                              }
                            />
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        {scope !== 'BANK_STATEMENT' && (
                          <>
                            <td className="py-2 px-2.5">
                              {isLedger ? (
                                <select
                                  value={item.groupId}
                                  onChange={(e) => updateItem(idx, { groupId: e.target.value })}
                                  className="w-full h-8 rounded-md border border-default bg-surface px-2 text-xs text-primary"
                                >
                                  {groups.map((g) => (
                                    <option key={g.id} value={g.id}>
                                      {g.name}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span className="text-muted">Auto (Party)</span>
                              )}
                            </td>
                            <td className="py-2 px-2.5">
                              {isLedger ? (
                                <Input
                                  size="sm"
                                  placeholder="Code"
                                  value={item.code}
                                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                    updateItem(idx, { code: e.target.value })
                                  }
                                />
                              ) : (
                                <span className="text-muted">—</span>
                              )}
                            </td>
                            <td className="py-2 px-2.5">
                              {isLedger ? (
                                <Input
                                  size="sm"
                                  type="number"
                                  step="0.01"
                                  placeholder="0.00"
                                  value={item.openingBalance}
                                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                    updateItem(idx, { openingBalance: e.target.value })
                                  }
                                />
                              ) : (
                                <span className="text-muted">—</span>
                              )}
                            </td>
                            <td className="py-2 px-2.5">
                              {isLedger ? (
                                <Input
                                  size="sm"
                                  placeholder="Tally name"
                                  value={item.tallyLedgerName}
                                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                    updateItem(idx, { tallyLedgerName: e.target.value })
                                  }
                                />
                              ) : (
                                <span className="text-muted">—</span>
                              )}
                            </td>
                            <td className="py-2 px-2.5">
                              {isLedger ? (
                                <select
                                  value={item.gstTaxType}
                                  onChange={(e) => updateItem(idx, { gstTaxType: e.target.value })}
                                  className="w-full h-8 rounded-md border border-default bg-surface px-2 text-xs text-primary"
                                >
                                  <option value="">None</option>
                                  <option value="CGST">CGST</option>
                                  <option value="SGST">SGST</option>
                                  <option value="IGST">IGST</option>
                                  <option value="CESS">CESS</option>
                                </select>
                              ) : (
                                <span className="text-muted">—</span>
                              )}
                            </td>
                            <td className="py-2 px-2.5">
                              {isLedger ? (
                                <Input
                                  size="sm"
                                  type="number"
                                  step="0.01"
                                  placeholder="18"
                                  value={item.gstRate}
                                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                    updateItem(idx, { gstRate: e.target.value })
                                  }
                                />
                              ) : (
                                <span className="text-muted">—</span>
                              )}
                            </td>
                          </>
                        )}
                        <td className="py-2 px-2.5 text-right font-mono text-secondary">
                          {item.rowCount}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        <label className="flex items-center gap-2 text-xs text-secondary cursor-pointer pt-2">
          <input
            type="checkbox"
            checked={createRules}
            onChange={(e) => setCreateRules(e.target.checked)}
            className="rounded border-default text-brand"
          />
          <span>Also create mapping rules for future statements</span>
        </label>

        <DialogFooter>
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            loading={saving}
            disabled={items.filter((i) => i.selected && i.name.trim()).length === 0}
            onClick={handleBulkCreate}
          >
            Create {items.filter((i) => i.selected && i.name.trim()).length} Item(s) &amp; Map
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CreateRuleDialog({
  open,
  onOpenChange,
  companyId,
  batchId,
  row,
  scope,
  ledgers,
  onDone,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  companyId: string;
  batchId: string;
  row: any | null;
  scope: string;
  ledgers: any[];
  onDone: (msg: string) => void;
}) {
  const [matchType, setMatchType] = useState<'exact_norm' | 'contains' | 'regex'>('contains');
  const [sourceText, setSourceText] = useState('');
  const [direction, setDirection] = useState<'' | 'DEBIT' | 'CREDIT'>('');
  const [targetLedgerId, setTargetLedgerId] = useState('');
  const [bookingMode, setBookingMode] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !row) return;
    setError(null);
    setMatchType('contains');
    setSourceText(getRowPattern(row));
    setDirection((row?.parsedData?.bankDirection as any) || '');
    setTargetLedgerId(row?.matchedLedgerId || '');
    setBookingMode(row?.parsedData?.bankBookingMode || '');
  }, [open, row]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourceText.trim() || !targetLedgerId) {
      setError('Enter a description pattern and select a target ledger.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const target = ledgers.find((l) => l.id === targetLedgerId);
      await apiClient.createMappingRule(companyId, {
        scope,
        fieldType: 'ledger',
        matchType,
        sourceText: sourceText.trim(),
        conditions: scope === 'BANK_STATEMENT' && direction ? { direction } : {},
        actions: {
          targetLedgerId,
          targetLedgerName: target?.name || null,
          ...(bookingMode ? { bookingMode } : {}),
        },
      });
      await apiClient.revalidateImportBatch(companyId, batchId);
      onDone(`Rule saved for "${sourceText.trim()}" → "${target?.name || 'Ledger'}". Batch re-validated.`);
      onOpenChange(false);
    } catch (err: any) {
      setError(err?.message || 'Failed to save rule');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-brand-text" />
            Create Ledger Rule
          </DialogTitle>
          <DialogDescription>
            When future transactions match this description, the ledger and booking mode will auto-select.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSave} className="space-y-3 text-xs">
          {error && (
            <div className="rounded-lg border border-status-danger/30 bg-status-danger-subtle px-3 py-2 text-status-danger-text">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-secondary mb-1">Match Type</label>
              <select
                value={matchType}
                onChange={(e) => setMatchType(e.target.value as any)}
                className="w-full h-9 rounded-lg border border-default bg-surface px-2.5 text-xs text-primary"
              >
                <option value="contains">Contains Keyword</option>
                <option value="exact_norm">Exact (Cleaned Narration)</option>
                <option value="regex">Regex Pattern</option>
              </select>
            </div>

            {scope === 'BANK_STATEMENT' && (
              <div>
                <label className="block font-medium text-secondary mb-1">Direction</label>
                <select
                  value={direction}
                  onChange={(e) => setDirection(e.target.value as any)}
                  className="w-full h-9 rounded-lg border border-default bg-surface px-2.5 text-xs text-primary"
                >
                  <option value="">Any (Debit or Credit)</option>
                  <option value="DEBIT">Withdrawal (Debit)</option>
                  <option value="CREDIT">Deposit (Credit)</option>
                </select>
              </div>
            )}
          </div>

          <div>
            <label className="block font-medium text-secondary mb-1">For Description / Pattern *</label>
            <Input
              size="sm"
              value={sourceText}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSourceText(e.target.value)}
              placeholder="e.g. TATA CONSULTANCY SERVICES LTD"
            />
          </div>

          <div>
            <label className="block font-medium text-secondary mb-1">Auto-select Expected Ledger *</label>
            <select
              value={targetLedgerId}
              onChange={(e) => setTargetLedgerId(e.target.value)}
              className="w-full h-9 rounded-lg border border-default bg-surface px-2.5 text-xs text-primary"
            >
              <option value="">Select ledger…</option>
              {ledgers.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>

          {scope === 'BANK_STATEMENT' && (
            <div>
              <label className="block font-medium text-secondary mb-1">Booking Mode (Optional)</label>
              <select
                value={bookingMode}
                onChange={(e) => setBookingMode(e.target.value)}
                className="w-full h-9 rounded-lg border border-default bg-surface px-2.5 text-xs text-primary"
              >
                <option value="">Auto</option>
                <option value="PAYMENT">Payment (Vendor)</option>
                <option value="EXPENSE">Book Expense</option>
                <option value="RECEIPT">Receipt (Customer)</option>
                <option value="INCOME">Book Income</option>
                <option value="SALES">Book Sales</option>
                <option value="CONTRA">Contra (Bank / Cash)</option>
              </select>
            </div>
          )}

          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={saving}>
              Save Rule &amp; Apply
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function BulkCreateRulesDialog({
  open,
  onOpenChange,
  companyId,
  batchId,
  rows,
  scope,
  ledgers,
  onDone,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  companyId: string;
  batchId: string;
  rows: any[];
  scope: string;
  ledgers: any[];
  onDone: (msg: string) => void;
}) {
  const [items, setItems] = useState<
    Array<{
      key: string;
      selected: boolean;
      sourceText: string;
      matchType: 'exact_norm' | 'contains';
      direction: '' | 'DEBIT' | 'CREDIT';
      targetLedgerId: string;
      bookingMode: string;
    }>
  >([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    const seen = new Set<string>();
    const next: typeof items = [];
    for (const r of rows) {
      const pattern = getRowPattern(r);
      if (!pattern) continue;
      const dir = (r?.parsedData?.bankDirection as '' | 'DEBIT' | 'CREDIT') || '';
      const k = `${pattern.toLowerCase()}|${dir}`;
      if (seen.has(k)) continue;
      seen.add(k);
      next.push({
        key: k,
        selected: !!r.matchedLedgerId,
        sourceText: pattern,
        matchType: 'contains',
        direction: dir,
        targetLedgerId: r.matchedLedgerId || '',
        bookingMode: r?.parsedData?.bankBookingMode || '',
      });
    }
    setItems(next);
  }, [open, rows]);

  const validSelected = useMemo(
    () => items.filter((i) => i.selected && i.sourceText.trim() && i.targetLedgerId),
    [items],
  );

  const handleSave = async () => {
    if (!validSelected.length) {
      setError('Select at least one rule with a pattern and target ledger.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = validSelected.map((i) => {
        const target = ledgers.find((l) => l.id === i.targetLedgerId);
        return {
          scope,
          fieldType: 'ledger',
          matchType: i.matchType,
          sourceText: i.sourceText.trim(),
          conditions: scope === 'BANK_STATEMENT' && i.direction ? { direction: i.direction } : {},
          actions: {
            targetLedgerId: i.targetLedgerId,
            targetLedgerName: target?.name || null,
            ...(i.bookingMode ? { bookingMode: i.bookingMode } : {}),
          },
        };
      });
      await apiClient.createMappingRulesBulk(companyId, payload);
      await apiClient.revalidateImportBatch(companyId, batchId);
      onDone(`Created ${payload.length} mapping rule(s) and re-validated batch.`);
      onOpenChange(false);
    } catch (err: any) {
      setError(err?.message || 'Bulk rule creation failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[85vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-brand-text" />
            Bulk Create Ledger Rules
          </DialogTitle>
          <DialogDescription>
            Create reusable rules for multiple descriptions at once so future statements auto-map automatically.
          </DialogDescription>
        </DialogHeader>

        {error && (
          <div className="rounded-lg border border-status-danger/30 bg-status-danger-subtle px-3 py-2 text-xs text-status-danger-text">
            {error}
          </div>
        )}

        <div className="overflow-y-auto flex-1 border border-subtle rounded-lg">
          <table className="w-full text-left text-xs">
            <thead className="bg-surface-sunken border-b border-default text-muted sticky top-0">
              <tr>
                <th className="py-2 px-3 w-8"></th>
                <th className="py-2 px-3">Description Pattern</th>
                <th className="py-2 px-3">Match</th>
                <th className="py-2 px-3">Expected Ledger</th>
                {scope === 'BANK_STATEMENT' && <th className="py-2 px-3">Mode</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-subtle">
              {items.map((item, idx) => (
                <tr key={item.key}>
                  <td className="py-2 px-3">
                    <input
                      type="checkbox"
                      checked={item.selected}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, selected: e.target.checked } : x)),
                        )
                      }
                    />
                  </td>
                  <td className="py-2 px-3">
                    <Input
                      size="sm"
                      value={item.sourceText}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setItems((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, sourceText: e.target.value } : x)),
                        )
                      }
                    />
                    {item.direction && (
                      <Badge variant="neutral" className="mt-1 text-[9px]">
                        {item.direction}
                      </Badge>
                    )}
                  </td>
                  <td className="py-2 px-3">
                    <select
                      value={item.matchType}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, matchType: e.target.value as any } : x)),
                        )
                      }
                      className="h-8 rounded-md border border-default bg-surface px-2 text-xs text-primary"
                    >
                      <option value="contains">Contains</option>
                      <option value="exact_norm">Exact</option>
                    </select>
                  </td>
                  <td className="py-2 px-3">
                    <select
                      value={item.targetLedgerId}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((x, i) =>
                            i === idx
                              ? { ...x, targetLedgerId: e.target.value, selected: !!e.target.value }
                              : x,
                          ),
                        )
                      }
                      className="w-full h-8 rounded-md border border-default bg-surface px-2 text-xs text-primary max-w-[230px]"
                    >
                      <option value="">Select ledger…</option>
                      {ledgers.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  {scope === 'BANK_STATEMENT' && (
                    <td className="py-2 px-3">
                      <select
                        value={item.bookingMode}
                        onChange={(e) =>
                          setItems((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, bookingMode: e.target.value } : x)),
                          )
                        }
                        className="h-8 rounded-md border border-default bg-surface px-2 text-xs text-primary"
                      >
                        <option value="">Auto</option>
                        <option value="PAYMENT">Payment</option>
                        <option value="EXPENSE">Expense</option>
                        <option value="RECEIPT">Receipt</option>
                        <option value="INCOME">Income</option>
                        <option value="SALES">Sales</option>
                        <option value="CONTRA">Contra</option>
                      </select>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            loading={saving}
            disabled={validSelected.length === 0}
            onClick={handleSave}
          >
            Create {validSelected.length} Rule(s) &amp; Apply
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
