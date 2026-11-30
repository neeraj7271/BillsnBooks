import { logger } from '@/lib/logger';
import React, { useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  Button,
  Badge,
} from '@platform/ui';
import { Users, Package, AlertTriangle, CheckCircle, ArrowRight } from 'lucide-react';
import { apiClient } from '@/lib/api-client';

interface MissingMastersModalProps {
  open: boolean;
  companyId?: string;
  batchId: string;
  scanData: {
    hasMissingMasters: boolean;
    missingParties: any[];
    missingItems: any[];
    unmappedUnits: any[];
  } | null;
  onOpenChange: (open: boolean) => void;
  onResolved: (result: any) => void;
}

export function MissingMastersModal({
  open,
  companyId,
  batchId,
  scanData,
  onOpenChange,
  onResolved,
}: MissingMastersModalProps) {
  const [resolving, setResolving] = useState(false);
  const [activeTab, setActiveTab] = useState<'PARTIES' | 'ITEMS'>('PARTIES');
  const [error, setError] = useState<string | null>(null);
  // Everything is selected by default; untick what should not be created.
  const [skipParties, setSkipParties] = useState<Set<number>>(new Set());
  const [skipItems, setSkipItems] = useState<Set<number>>(new Set());

  // Selections refer to positions in the scan, so reset them whenever a new scan arrives.
  useEffect(() => {
    setSkipParties(new Set());
    setSkipItems(new Set());
    setError(null);
  }, [scanData]);

  if (!scanData) return null;
  if (!scanData.hasMissingMasters) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>No missing masters</DialogTitle>
            <DialogDescription>
              Every party in this file already exists. Rows still marked YELLOW match more than one ledger or need an account chosen —
              use “Map to a ledger” above the table or edit the row.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="primary" size="sm" onClick={() => onOpenChange(false)}>
              OK
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  const toggle = (set: Set<number>, setter: (s: Set<number>) => void, idx: number) => {
    const next = new Set(set);
    if (next.has(idx)) next.delete(idx);
    else next.add(idx);
    setter(next);
  };
  const selectedParties = scanData.missingParties.filter((_, i) => !skipParties.has(i));
  const selectedItems = scanData.missingItems.filter((_, i) => !skipItems.has(i));

  const handleQuickCreateAll = async () => {
    try {
      setResolving(true);
      setError(null);
      const payload = {
        parties: selectedParties.map((p) => ({
          name: p.name,
          partyType: p.partyType,
          gstin: p.gstin,
          pan: p.pan,
          stateCode: p.stateCode,
          registrationType: p.registrationType,
        })),
        items: selectedItems.map((i) => ({
          name: i.name,
          itemType: i.itemType,
          hsnSac: i.hsnSac,
          uqc: i.uqc || 'NOS',
          taxRate: i.taxRate ?? 18,
          price: i.price,
        })),
      };

      const result = await apiClient.resolveImportMasters(companyId, batchId, payload);
      onResolved(result);
      onOpenChange(false);
    } catch (err) {
      logger.error('Failed to resolve missing masters', err);
      setError(err instanceof Error ? err.message : 'Could not create the masters.');
    } finally {
      setResolving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <div className="h-8 w-8 rounded-full bg-status-warning-subtle text-status-warning-text flex items-center justify-center">
              <AlertTriangle className="h-4 w-4" />
            </div>
            <div>
              <DialogTitle>Missing Master Records Detected</DialogTitle>
              <DialogDescription>
                We found new customers, vendors, or items in your file that do not yet exist in your database.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {error && (
            <div role="alert" className="p-3 rounded-xl bg-status-danger-subtle border border-status-danger text-xs text-status-danger-text">
              {error}
            </div>
          )}
          {/* Summary Badges */}
          <div className="flex items-center gap-2 p-3 bg-surface-sunken rounded-xl text-xs">
            <span className="font-semibold text-secondary">To be created:</span>
            <Badge variant="warning">{scanData.missingParties.length} New Parties</Badge>
            <Badge variant="brand">{scanData.missingItems.length} New Products/Services</Badge>
            {scanData.unmappedUnits.length > 0 && (
              <Badge variant="neutral">{scanData.unmappedUnits.length} Units Mapped</Badge>
            )}
          </div>

          {/* Navigation Tabs */}
          <div className="flex border-b border-default text-xs">
            <button
              type="button"
              className={`pb-2 px-3 font-semibold border-b-2 flex items-center gap-1.5 ${
                activeTab === 'PARTIES'
                  ? 'border-brand text-brand-text'
                  : 'border-transparent text-muted hover:text-primary'
              }`}
              onClick={() => setActiveTab('PARTIES')}
            >
              <Users className="h-3.5 w-3.5" />
              Parties ({scanData.missingParties.length})
            </button>
            <button
              type="button"
              className={`pb-2 px-3 font-semibold border-b-2 flex items-center gap-1.5 ${
                activeTab === 'ITEMS'
                  ? 'border-brand text-brand-text'
                  : 'border-transparent text-muted hover:text-primary'
              }`}
              onClick={() => setActiveTab('ITEMS')}
            >
              <Package className="h-3.5 w-3.5" />
              Products / Items ({scanData.missingItems.length})
            </button>
          </div>

          {/* Tab 1: Parties */}
          {activeTab === 'PARTIES' && (
            <div className="max-h-60 overflow-y-auto rounded-xl bg-surface border border-subtle shadow-card divide-y divide-subtle text-xs">
              {scanData.missingParties.map((p, idx) => (
                <label key={idx} className="p-3 flex items-center justify-between hover:bg-row-hover cursor-pointer">
                  <div className="flex items-start gap-2">
                    <input type="checkbox" className="mt-0.5" checked={!skipParties.has(idx)} onChange={() => toggle(skipParties, setSkipParties, idx)} aria-label={`Create ${p.name}`} />
                    <div>
                    <p className="font-semibold text-primary">{p.name}</p>
                    <p className="text-[11px] text-muted">
                      GSTIN: {p.gstin || 'Unregistered'} • State: {p.stateCode || '—'}
                    </p>
                    </div>
                  </div>
                  <Badge variant="neutral">{p.partyType}</Badge>
                </label>
              ))}
            </div>
          )}

          {/* Tab 2: Items */}
          {activeTab === 'ITEMS' && (
            <div className="max-h-60 overflow-y-auto rounded-xl bg-surface border border-subtle shadow-card divide-y divide-subtle text-xs">
              {scanData.missingItems.map((item, idx) => (
                <label key={idx} className="p-3 flex items-center justify-between hover:bg-row-hover cursor-pointer">
                  <div className="flex items-start gap-2">
                    <input type="checkbox" className="mt-0.5" checked={!skipItems.has(idx)} onChange={() => toggle(skipItems, setSkipItems, idx)} aria-label={`Create ${item.name}`} />
                    <div>
                    <p className="font-semibold text-primary">{item.name}</p>
                    <p className="text-[11px] text-muted">
                      HSN: {item.hsnSac || 'Standard'} • UOM: {item.uqc} • Tax Rate: {item.taxRate}%
                    </p>
                    </div>
                  </div>
                  <Badge variant="neutral">{item.itemType}</Badge>
                </label>
              ))}
            </div>
          )}
        </div>

        <DialogFooter className="justify-between items-center">
          <p className="text-[11px] text-muted">
            Each new party gets its own ledger under Sundry Debtors / Creditors. Existing names are skipped.
          </p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Skip & Review
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={resolving}
              onClick={handleQuickCreateAll}
              disabled={selectedParties.length + selectedItems.length === 0}
              leftIcon={<CheckCircle className="h-3.5 w-3.5" />}
              rightIcon={<ArrowRight className="h-3.5 w-3.5" />}
            >
              Create {selectedParties.length + selectedItems.length} selected
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
