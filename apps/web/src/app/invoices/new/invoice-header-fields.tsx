'use client';

import React, { useState } from 'react';
import { FormField, Select, Input, Badge, DatePicker } from '@platform/ui';
import { INDIAN_GST_STATES_LIST, formatPartyTaxIdentity } from '@platform/shared-types';
import { Settings, Hash, Copy, Check } from 'lucide-react';

interface InvoiceHeaderFieldsProps {
  parties: any[];
  branches: any[];
  financialYears: any[];
  selectedPartyId: string;
  selectedBranchId: string;
  selectedFyId: string;
  invoiceDate: string;
  dueDate: string;
  posStateCode: string;
  isIntraState: boolean;
  documentType: string;
  taxClassification: string;
  isRcm: boolean;
  customInvoiceNumber?: string;
  autoInvoiceNumber?: string;
  fetchingNumber?: boolean;
  isPurchase?: boolean;
  onOpenSettings?: () => void;
  onPartyChange: (partyId: string) => void;
  onBranchChange: (branchId: string) => void;
  onFyChange: (fyId: string) => void;
  onInvoiceDateChange: (date: string) => void;
  onDueDateChange: (date: string) => void;
  onPosChange: (pos: string) => void;
  onDocumentTypeChange: (docType: string) => void;
  onTaxClassificationChange: (taxClass: string) => void;
  onRcmChange: (isRcm: boolean) => void;
}

export function InvoiceHeaderFields({
  parties,
  branches,
  financialYears,
  selectedPartyId,
  selectedBranchId,
  selectedFyId,
  invoiceDate,
  dueDate,
  posStateCode,
  isIntraState,
  documentType,
  taxClassification,
  isRcm,
  customInvoiceNumber,
  autoInvoiceNumber,
  fetchingNumber,
  isPurchase,
  onOpenSettings,
  onPartyChange,
  onBranchChange,
  onFyChange,
  onInvoiceDateChange,
  onDueDateChange,
  onPosChange,
  onDocumentTypeChange,
  onTaxClassificationChange,
  onRcmChange,
}: InvoiceHeaderFieldsProps) {
  const selectedParty = parties.find((p) => p.id === selectedPartyId);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const handleCopy = (text: string, fieldName: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text);
      setCopiedField(fieldName);
      setTimeout(() => setCopiedField(null), 2000);
    }
  };

  const identity = selectedParty
    ? formatPartyTaxIdentity(selectedParty.registrationType, selectedParty.gstin)
    : null;

  return (
    <div className="space-y-6">
      {/* 1. Document Card */}
      <div className="p-5 rounded-xl bg-surface-sunken space-y-4">
        <div className="flex items-center justify-between pb-1 border-b border-subtle">
          <h3 className="text-sm font-bold text-primary">Document</h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <FormField label="Document Type" required>
            <Select
              value={documentType}
              onValueChange={onDocumentTypeChange}
              options={
                isPurchase
                  ? [
                      { label: 'Purchase Bill (Tax Invoice)', value: 'PURCHASE_INVOICE' },
                      { label: 'Purchase Order (PO)', value: 'PURCHASE_ORDER' },
                    ]
                  : [
                      { label: 'Tax Invoice', value: 'TAX_INVOICE' },
                      { label: 'Proforma Invoice', value: 'PROFORMA_INVOICE' },
                      { label: 'Delivery Challan', value: 'DELIVERY_CHALLAN' },
                    ]
              }
            />
          </FormField>

          <FormField label="Billing Branch" required>
            <Select
              value={selectedBranchId}
              onValueChange={onBranchChange}
              options={branches.map((b) => ({
                label: `${b.name} (${b.stateCode})`,
                value: b.id,
              }))}
              placeholder="Select branch..."
            />
          </FormField>

          <FormField label="Financial Year" required>
            <Select
              value={selectedFyId}
              onValueChange={onFyChange}
              options={financialYears.map((fy) => ({
                label: fy.name,
                value: fy.id,
              }))}
              placeholder="Select financial year..."
            />
          </FormField>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <label className="text-xs font-semibold text-primary">
                  Invoice Number
                </label>
                {customInvoiceNumber ? (
                  <Badge variant="brand" size="xs">Custom</Badge>
                ) : (
                  <Badge variant="success" size="xs">Auto</Badge>
                )}
              </div>
              {onOpenSettings && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="text-[11px] text-brand-text hover:opacity-80 font-medium inline-flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <Settings className="w-3 h-3" />
                  <span>Series</span>
                </button>
              )}
            </div>
            <div
              onClick={onOpenSettings}
              className="h-9 px-3 rounded-xl border border-default bg-surface flex items-center justify-between text-xs cursor-pointer hover:border-focus transition-colors shadow-2xs group"
              title={
                customInvoiceNumber
                  ? `Custom number specified: ${customInvoiceNumber}`
                  : `Will be saved as: ${autoInvoiceNumber || 'Allocating...'}`
              }
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <Hash className="w-3.5 h-3.5 text-muted group-hover:text-brand-text transition-colors shrink-0" />
                {customInvoiceNumber ? (
                  <span className="font-mono font-bold text-xs text-brand-text tracking-wider truncate">
                    {customInvoiceNumber}
                  </span>
                ) : fetchingNumber && !autoInvoiceNumber ? (
                  <span className="text-muted italic font-sans text-xs">
                    Allocating...
                  </span>
                ) : (
                  <span className="font-mono font-bold text-xs text-primary tracking-wider truncate">
                    {autoInvoiceNumber || 'INV-00001'}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Statutory Reverse Charge Mechanism (RCM) Bar */}
        <div className="pt-3 border-t border-subtle flex flex-wrap items-center justify-between gap-3 text-xs">
          <label className="flex items-center gap-2.5 cursor-pointer select-none">
            <input
              type="checkbox"
              id="rcm-checkbox"
              checked={isRcm}
              onChange={(e) => onRcmChange(e.target.checked)}
              className="h-4 w-4 rounded border-default text-brand focus:ring-focus-ring cursor-pointer"
            />
            <span className="font-semibold text-primary">
              Reverse Charge Mechanism (RCM)
            </span>
            <span className="text-[11px] text-secondary hidden sm:inline">
              — Recipient discharges GST under Section 9(3)/9(4)
            </span>
          </label>
          {isRcm && (
            <Badge variant="warning" size="xs">
              RCM Active
            </Badge>
          )}
        </div>
      </div>

      {/* 2. Party & Dates Card */}
      <div className="p-5 rounded-xl bg-surface border border-subtle space-y-4 shadow-card">
        <div className="flex items-center justify-between pb-1 border-b border-subtle">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-bold text-primary">Party</h3>
            {identity && (
              <Badge variant={identity.badgeVariant} size="xs">
                {identity.badgeLabel}
              </Badge>
            )}
          </div>
        </div>

        <div className="space-y-4">
          <FormField label={isPurchase ? 'Vendor / Supplier' : 'Customer (Billed To)'} required>
            <Select
              value={selectedPartyId}
              onValueChange={onPartyChange}
              options={parties.map((p) => ({
                label: `${p.name} ${p.tradeName ? `(${p.tradeName})` : ''}`,
                value: p.id,
              }))}
              placeholder={isPurchase ? 'Select a vendor...' : 'Select a customer...'}
            />
          </FormField>

          {/* Clean 2-Line Party Summary Chip Row */}
          {selectedParty && identity && (
            <div className="p-3.5 rounded-xl bg-surface-sunken text-xs space-y-2">
              {/* Line 1: Party Name + Registration Badge */}
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-primary text-xs">
                  {selectedParty.name} {selectedParty.tradeName ? `(${selectedParty.tradeName})` : ''}
                </span>
                <Badge variant={identity.badgeVariant} size="xs">
                  {identity.badgeLabel}
                </Badge>
              </div>

              {/* Line 2: GSTIN, PAN, State as monospace chips with copy affordance */}
              <div className="flex items-center gap-2 flex-wrap text-secondary">
                {selectedParty.gstin && (
                  <button
                    type="button"
                    onClick={() => handleCopy(selectedParty.gstin, 'gstin')}
                    className="inline-flex items-center gap-1.5 font-mono text-[11px] px-2.5 py-1 rounded-lg bg-surface border border-default hover:bg-surface-sunken transition-colors cursor-pointer select-none"
                    title="Click to copy GSTIN"
                  >
                    <span className="text-muted font-sans font-semibold text-[10px]">GSTIN</span>
                    <span className="font-bold text-primary">{selectedParty.gstin}</span>
                    {copiedField === 'gstin' ? (
                      <Check className="h-3 w-3 text-status-success-text" />
                    ) : (
                      <Copy className="h-3 w-3 text-muted hover:text-primary" />
                    )}
                  </button>
                )}

                {selectedParty.pan && (
                  <button
                    type="button"
                    onClick={() => handleCopy(selectedParty.pan, 'pan')}
                    className="inline-flex items-center gap-1.5 font-mono text-[11px] px-2.5 py-1 rounded-lg bg-surface border border-default hover:bg-surface-sunken transition-colors cursor-pointer select-none"
                    title="Click to copy PAN"
                  >
                    <span className="text-muted font-sans font-semibold text-[10px]">PAN</span>
                    <span className="font-bold text-primary">{selectedParty.pan}</span>
                    {copiedField === 'pan' ? (
                      <Check className="h-3 w-3 text-status-success-text" />
                    ) : (
                      <Copy className="h-3 w-3 text-muted hover:text-primary" />
                    )}
                  </button>
                )}

                <span className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-lg bg-surface border border-default">
                  <span className="text-muted font-sans font-semibold text-[10px]">POS STATE</span>
                  <span className="font-medium text-primary">
                    {selectedParty.billingState || 'India'}
                    {selectedParty.billingCity ? `, ${selectedParty.billingCity}` : ''}
                  </span>
                </span>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <FormField label="Invoice Date" required id="inv-date">
              <DatePicker
                id="inv-date"
                value={invoiceDate}
                onChange={onInvoiceDateChange}
                required
              />
            </FormField>

            <FormField label="Payment Due Date" required id="inv-due-date">
              <DatePicker
                id="inv-due-date"
                value={dueDate}
                onChange={onDueDateChange}
                required
              />
            </FormField>

            <div className="space-y-1.5">
              <div className="flex justify-between items-center">
                <label className="text-xs font-semibold text-primary">
                  Place of Supply (POS) <span className="text-status-danger-text">*</span>
                </label>
                <Badge variant={isIntraState ? 'brand' : 'info'} size="xs">
                  {isIntraState ? 'Intra-State' : 'Inter-State'}
                </Badge>
              </div>
              <Select
                value={posStateCode}
                onValueChange={onPosChange}
                options={INDIAN_GST_STATES_LIST.map((s) => ({
                  label: s.label,
                  value: s.code,
                }))}
                placeholder="Select Place of Supply..."
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
