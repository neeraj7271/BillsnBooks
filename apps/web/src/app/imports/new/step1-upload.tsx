import { logger } from '@/lib/logger';
import React, { useState, useRef, useEffect } from 'react';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter, Button } from '@platform/ui';
import { UploadCloud, FileSpreadsheet, Download, ChevronDown, X } from 'lucide-react';
import { apiClient } from '@/lib/api-client';

/** Must match the API limits (apps/api/src/modules/import/file-parser.service.ts). */
export const IMPORT_MAX_FILE_BYTES = 10 * 1024 * 1024;
export const IMPORT_ACCEPTED_EXTENSIONS = ['.xlsx', '.csv', '.tsv', '.txt'];

/** Returns an error message when the file cannot be imported, otherwise null. */
export function checkImportFile(file: File): string | null {
  const name = file.name.toLowerCase();
  if (name.endsWith('.xls')) {
    return 'Old Excel 97-2003 (.xls) files are not supported. Open the file in Excel and save it as .xlsx or CSV.';
  }
  if (!IMPORT_ACCEPTED_EXTENSIONS.some((ext) => name.endsWith(ext))) {
    return `"${file.name}" is not a supported file. Upload an .xlsx or .csv file.`;
  }
  if (file.size === 0) return `"${file.name}" is empty.`;
  if (file.size > IMPORT_MAX_FILE_BYTES) {
    return `"${file.name}" is ${(file.size / 1024 / 1024).toFixed(1)} MB; the limit is 10 MB. Split it into smaller files.`;
  }
  return null;
}

interface Step1UploadProps {
  activeCompanyId?: string;
  file: File | null;
  uploading: boolean;
  uploadError: string | null;
  importType: string;
  bankLedgerId: string;
  onImportTypeChange: (type: string) => void;
  onBankLedgerChange: (id: string) => void;
  onFileSelected: (file: File | null) => void;
  onUpload: () => void;
}

const IMPORT_TYPES = [
  { value: 'SALES_REGISTER', label: 'Sales Invoices' },
  { value: 'PURCHASE_REGISTER', label: 'Purchase Bills' },
  { value: 'BANK_STATEMENT', label: 'Bank Statement' },
  { value: 'PARTIES_MASTER', label: 'Parties Master' },
  { value: 'ITEMS_MASTER', label: 'Items Master' },
];

export function Step1Upload({
  activeCompanyId,
  file,
  uploading,
  uploadError,
  importType,
  bankLedgerId,
  onImportTypeChange,
  onBankLedgerChange,
  onFileSelected,
  onUpload,
}: Step1UploadProps) {
  const [downloading, setDownloading] = useState(false);
  const [templateMenuOpen, setTemplateMenuOpen] = useState(false);
  const [templateError, setTemplateError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [bankLedgers, setBankLedgers] = useState<any[]>([]);
  const errorRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (uploadError) errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [uploadError]);

  // Close the template menu on outside click / Escape.
  useEffect(() => {
    if (!templateMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setTemplateMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setTemplateMenuOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [templateMenuOpen]);

  // Bank statements: offer the company's bank / cash accounts.
  useEffect(() => {
    if (importType !== 'BANK_STATEMENT' || !activeCompanyId) return;
    apiClient
      .listLedgers(activeCompanyId)
      .then((list) => {
        const banks = (list || []).filter((l: any) => l.isBankOrCash && l.isActive !== false);
        setBankLedgers(banks);
        if (!bankLedgerId && banks.length === 1) onBankLedgerChange(banks[0].id);
      })
      .catch(() => setBankLedgers([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [importType, activeCompanyId]);

  const handleDownloadTemplate = async (type: string) => {
    setTemplateMenuOpen(false);
    setTemplateError(null);
    try {
      setDownloading(true);
      await apiClient.downloadImportTemplate(type, activeCompanyId);
    } catch (e) {
      logger.error(e);
      setTemplateError(e instanceof Error ? `Template download failed: ${e.message}` : 'Template download failed.');
    } finally {
      setDownloading(false);
    }
  };

  const pick = (f: File | null | undefined) => {
    onFileSelected(f || null);
    // Allow choosing the same file again after fixing it.
    if (inputRef.current) inputRef.current.value = '';
  };

  const needsBank = importType === 'BANK_STATEMENT' && bankLedgers.length > 1 && !bankLedgerId;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <CardTitle>Step 1: Upload Bank, Sales, or Purchase Register</CardTitle>
            <CardDescription>
              Upload an Excel (.xlsx) or CSV file. Rows are checked for GST, duplicates and missing masters before anything is posted.
            </CardDescription>
          </div>

          <div className="relative" ref={menuRef}>
            <Button
              variant="outline"
              size="sm"
              loading={downloading}
              onClick={() => setTemplateMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={templateMenuOpen}
              leftIcon={<Download className="h-3.5 w-3.5" />}
              rightIcon={<ChevronDown className="h-3.5 w-3.5 ml-1" />}
            >
              Download Excel Template
            </Button>

            {templateMenuOpen && (
              <div role="menu" className="absolute right-0 mt-2 w-56 rounded-xl border border-subtle bg-surface-raised shadow-popover z-50 py-1.5 text-xs">
                <div className="px-3 py-1 font-semibold text-muted uppercase tracking-wider text-[10px]">Standard Templates (.xlsx)</div>
                {[
                  ['sales-invoices', 'Sales Invoices', 'GST B2B/B2C'],
                  ['purchase-bills', 'Purchase Bills', 'Vendor'],
                  ['bank-statement', 'Bank Statement', 'Universal'],
                ].map(([key, label, tag]) => (
                  <button
                    key={key}
                    type="button"
                    role="menuitem"
                    className="w-full text-left px-3 py-2 hover:bg-row-hover flex items-center justify-between"
                    onClick={() => handleDownloadTemplate(key)}
                  >
                    <span className="font-medium text-primary">{label}</span>
                    <span className="text-[10px] text-muted font-mono">{tag}</span>
                  </button>
                ))}
                <div className="border-t border-subtle my-1" />
                <div className="px-3 py-1 font-semibold text-muted uppercase tracking-wider text-[10px]">Master Records</div>
                {[
                  ['parties-master', 'Parties Master (Customers/Vendors)'],
                  ['items-master', 'Items Master (Products/Services)'],
                ].map(([key, label]) => (
                  <button key={key} type="button" role="menuitem" className="w-full text-left px-3 py-2 hover:bg-row-hover" onClick={() => handleDownloadTemplate(key)}>
                    <span className="font-medium text-primary">{label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {!activeCompanyId && (
          <div className="p-3 rounded-xl bg-status-warning-subtle border border-subtle text-xs text-status-warning-text font-medium">
            No active company selected — pick a company in the top bar before uploading.
          </div>
        )}

        {(uploadError || templateError) && (
          <div ref={errorRef} role="alert" className="p-3 rounded-xl bg-status-danger-subtle border border-status-danger text-xs text-status-danger-text font-medium">
            {uploadError || templateError}
          </div>
        )}

        <fieldset className="flex flex-wrap items-center gap-3">
          <legend className="sr-only">Register type</legend>
          <span className="text-xs font-semibold text-secondary">Register Type:</span>
          <div className="flex flex-wrap gap-4 text-xs">
            {IMPORT_TYPES.map((t) => (
              <label key={t.value} className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="radio"
                  name="importType"
                  value={t.value}
                  checked={importType === t.value}
                  onChange={(e) => onImportTypeChange(e.target.value)}
                  className="text-brand"
                />
                <span>{t.label}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {importType === 'BANK_STATEMENT' && (
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label htmlFor="import-bank-ledger" className="font-semibold text-secondary">
              Bank account:
            </label>
            {bankLedgers.length === 0 ? (
              <span className="text-status-warning-text">No bank or cash ledger found — create one under Banking first.</span>
            ) : (
              <select
                id="import-bank-ledger"
                value={bankLedgerId}
                onChange={(e) => onBankLedgerChange(e.target.value)}
                className="h-8 rounded-md border border-default bg-surface px-2 text-xs text-primary"
              >
                <option value="">Choose the account this statement belongs to…</option>
                {bankLedgers.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            pick(e.dataTransfer.files?.[0]);
          }}
          className={`border-2 border-dashed rounded-2xl p-8 text-center flex flex-col items-center justify-center space-y-3 transition-colors ${
            dragging ? 'border-brand bg-brand-subtle' : 'border-default bg-surface-sunken'
          }`}
        >
          <div className="h-12 w-12 rounded-full bg-brand-subtle text-brand-text flex items-center justify-center">
            <UploadCloud className="h-6 w-6" />
          </div>
          <div>
            <p className="text-sm font-semibold text-primary flex items-center justify-center gap-2">
              {file ? (
                <>
                  {file.name}
                  <span className="text-xs font-normal text-muted">({Math.max(1, Math.round(file.size / 1024))} KB)</span>
                  <button type="button" aria-label="Remove file" onClick={() => pick(null)} className="text-muted hover:text-primary">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </>
              ) : (
                'Drop an Excel or CSV file here, or browse'
              )}
            </p>
            <p className="text-xs text-muted mt-1">Supports .xlsx and .csv (comma, semicolon or tab separated) · up to 10 MB / 20,000 rows</p>
          </div>

          <label className="cursor-pointer">
            <input
              ref={inputRef}
              type="file"
              accept=".csv,.tsv,.txt,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
              onChange={(e) => pick(e.target.files?.[0])}
              className="sr-only"
            />
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-default bg-surface px-4 py-2 text-xs font-semibold text-secondary hover:bg-row-hover shadow-xs">
              <FileSpreadsheet className="h-3.5 w-3.5 text-brand-text" />
              Browse Files
            </span>
          </label>
        </div>
      </CardContent>

      <CardFooter className="justify-end gap-3">
        {!activeCompanyId && <span className="text-xs text-muted">Select an active company to continue</span>}
        {needsBank && <span className="text-xs text-muted">Choose the bank account first</span>}
        <Button variant="primary" size="md" disabled={!file || !activeCompanyId || needsBank || uploading} loading={uploading} onClick={onUpload}>
          Proceed to Header Mapping
        </Button>
      </CardFooter>
    </Card>
  );
}
