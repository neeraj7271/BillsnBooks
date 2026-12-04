'use client';
import { logger } from '@/lib/logger';

import React, { useEffect, useState, useMemo } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  Button,
  Badge,
  Input,
  MoneyText,
  LoadingState,
  Tooltip,
} from '@platform/ui';
import {
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Users,
  Edit3,
  Save,
  X,
  HelpCircle,
  ExternalLink,
  Eye,
  Trash2,
  Search,
  ChevronLeft,
  ChevronRight,
  Calculator,
  Ban,
  ChevronDown,
} from 'lucide-react';
import { BackButton } from '@/components/back-button';
import { apiClient } from '@/lib/api-client';
import { useCompany } from '@/lib/company-context';
import { MissingMastersModal } from '@/app/imports/new/missing-masters-modal';
import { confirmDialog, toast } from '@platform/ui';
import { BankBookingPreset, GstFixPreviewDialog, InvoicePreviewDialog, MathFixPreviewDialog, RowEditorDialog } from './import-dialogs';
import {
  CreateMissingLedgerDialog,
  BulkCreateLedgersDialog,
  CreateRuleDialog,
  BulkCreateRulesDialog,
} from './bank-rule-ledger-dialogs';

export default function BatchReviewCockpitPage() {
  const params = useParams();
  const router = useRouter();
  const batchId = params.id as string;
  const { activeCompanyId } = useCompany();

  const [batch, setBatch] = useState<any | null>(null);
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [activeTab, setActiveTab] = useState<'ALL' | 'GREEN' | 'YELLOW' | 'RED' | 'BLUE'>('ALL');
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [scanData, setScanData] = useState<any | null>(null);
  const [missingMastersOpen, setMissingMastersOpen] = useState(false);
  const [postResult, setPostResult] = useState<{ postedCount: number; failedCount?: number } | null>(null);

  const [previewRow, setPreviewRow] = useState<any | null>(null);
  const [editRow, setEditRow] = useState<any | null>(null);
  const [editPreset, setEditPreset] = useState<BankBookingPreset | null>(null);
  const [openBookRowId, setOpenBookRowId] = useState<string | null>(null);
  const [gstFixOpen, setGstFixOpen] = useState(false);
  const [gstFixRowIds, setGstFixRowIds] = useState<string[] | null>(null);
  const [mathFixRow, setMathFixRow] = useState<any | null>(null);
  const [ledgers, setLedgers] = useState<any[]>([]);
  const [quickMapLedgerId, setQuickMapLedgerId] = useState('');
  const [postFailures, setPostFailures] = useState<{ rowIndex: number; error: string }[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [issueFilter, setIssueFilter] = useState<'ALL' | 'MASTER' | 'GST' | 'MATH' | 'DUPLICATE' | 'DATE'>('ALL');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectedBulkLedgerId, setSelectedBulkLedgerId] = useState('');
  const [createLedgerRow, setCreateLedgerRow] = useState<any | null>(null);
  const [bulkLedgersOpen, setBulkLedgersOpen] = useState(false);
  const [createRuleRow, setCreateRuleRow] = useState<any | null>(null);
  const [bulkRulesOpen, setBulkRulesOpen] = useState(false);

  useEffect(() => {
    if (!activeCompanyId) return;
    apiClient
      .listLedgers(activeCompanyId)
      .then((list) => setLedgers((list || []).filter((l: any) => l.isActive !== false)))
      .catch(() => setLedgers([]));
  }, [activeCompanyId]);

  const fetchAllRows = async () => {
    const first = await apiClient.getImportRows(activeCompanyId, batchId, undefined, 1, 500);
    const collected = [...(first?.rows || [])];
    const total = first?.total ?? collected.length;
    let nextPage = 2;
    while (collected.length < total && nextPage <= 40) {
      const res = await apiClient.getImportRows(activeCompanyId, batchId, undefined, nextPage, 500);
      if (!res?.rows?.length) break;
      collected.push(...res.rows);
      nextPage += 1;
    }
    return collected;
  };

  const loadBatchDetails = async () => {
    setLoading(true);
    try {
      // Re-check rows against current masters first (parties may have been added since the last check).
      try {
        await apiClient.revalidateImportBatch(activeCompanyId, batchId);
      } catch {
        // Not fatal: show the last saved results.
      }
      const [batchRes, allRows] = await Promise.all([
        apiClient.getImportBatch(activeCompanyId, batchId),
        fetchAllRows(),
      ]);
      setBatch(batchRes);
      setRows(allRows);

      try {
        const scan = await apiClient.scanImportMasters(activeCompanyId, batchId);
        setScanData(scan);
      } catch {
        // Ignore master scan error on non-GST batches
      }
    } catch (err: unknown) {
      logger.error(err);
      setMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to load batch details',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadBatchDetails();
  }, [batchId, activeCompanyId]);

  // Derive all summary counts directly from loaded rows so cards, tabs, and post button always reconcile
  const counts = useMemo(() => {
    const total = rows.length;
    const green = rows.filter((r) => r.validationState === 'GREEN').length;
    const yellow = rows.filter((r) => r.validationState === 'YELLOW').length;
    const red = rows.filter((r) => r.validationState === 'RED').length;
    const blue = rows.filter((r) => r.validationState === 'BLUE').length;
    return { total, green, yellow, red, blue };
  }, [rows]);

  const missingMastersCount =
    (scanData?.missingParties?.length || 0) + (scanData?.missingItems?.length || 0);

  const isPosted = batch?.status === 'POSTED' || batch?.status === 'COMPLETED';
  const isBank = batch?.importType === 'BANK_STATEMENT';
  const postable = counts.green + counts.blue;
  const unresolvedIds = rows
    .filter((r) => !r.generatedVoucherId && (r.validationState === 'RED' || r.validationState === 'YELLOW'))
    .map((r) => r.id);
  // Party ledgers for sales/purchase rows; any ledger except banks for bank-statement counter-entries.
  const mappableLedgers = ledgers.filter((l: any) => {
    const g = String(l.group?.name || '').toLowerCase();
    if (isBank) return !l.isBankOrCash;
    return g.includes('debtor') || g.includes('creditor') || l.isBankOrCash;
  });
  const bankLedgers = ledgers.filter((l: any) => l.isBankOrCash);

  const handleExcludeUnresolved = async () => {
    if (unresolvedIds.length === 0) return;
    if (!window.confirm(`Exclude ${unresolvedIds.length} unresolved row(s) from this import? They will not be posted.`)) return;
    setProcessing(true);
    setMessage(null);
    try {
      await apiClient.excludeImportRows(activeCompanyId, batchId, unresolvedIds);
      await loadBatchDetails();
      toast.success(`Excluded ${unresolvedIds.length} row(s). The remaining rows can be approved and posted.`);
    } catch (err: unknown) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Could not exclude rows' });
    } finally {
      setProcessing(false);
    }
  };

  const handleChooseBank = async (bankLedgerId: string) => {
    if (!bankLedgerId) return;
    setProcessing(true);
    setMessage(null);
    try {
      await apiClient.applyMapping(activeCompanyId, batchId, { ...(batch?.columnMapping || {}), bankLedgerId });
      await loadBatchDetails();
      toast.success('Bank account set and rows re-validated.');
    } catch (err: unknown) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Could not set the bank account' });
    } finally {
      setProcessing(false);
    }
  };

  const handleAutoFixGst = () => {
    setGstFixRowIds(null);
    setGstFixOpen(true);
  };

  const handleGstFixApplied = async (fixedCount: number) => {
    await loadBatchDetails();
    toast.success(`Changed the type of GST on ${fixedCount} row(s). Amounts and totals are unchanged.`);
  };

  /** Re-scan before opening, so the resolver always reflects the current rows. */
  const openMasterResolver = async () => {
    setMessage(null);
    try {
      const scan = await apiClient.scanImportMasters(activeCompanyId, batchId);
      setScanData(scan);
      setMissingMastersOpen(true);
    } catch (err: unknown) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Could not scan for missing masters' });
    }
  };

  const handleMastersResolved = async (result: any) => {
    await loadBatchDetails();
    const created = result?.created || {};
    const skipped: string[] = created.skipped || [];
    setMessage({
      type: 'success',
      text: `Created ${created.createdParties || 0} part(ies) and ${created.createdItems || 0} item(s)${
        skipped.length ? `; skipped ${skipped.length} that already exist` : ''
      }. Rows were re-validated.`,
    });
  };

  const handleDeleteImport = async () => {
    const ok = await confirmDialog({
      title: 'Delete this import?',
      description: `"${batch?.fileName}" and its ${rows.length} staged row(s) will be removed. Nothing has been posted from it. You can upload the file again afterwards.`,
      confirmLabel: 'Delete import',
      variant: 'danger',
    });
    if (!ok) return;
    setProcessing(true);
    try {
      await apiClient.deleteImportBatch(activeCompanyId, batchId);
      router.push('/imports');
    } catch (err: unknown) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Could not delete the import' });
      setProcessing(false);
    }
  };

  const handleBulkMap = async (ledgerId: string) => {
    setProcessing(true);
    setMessage(null);
    try {
      const yellowIds = rows.filter((r) => r.validationState === 'YELLOW' && !r.generatedVoucherId).map((r) => r.id);
      if (!ledgerId || yellowIds.length === 0) return;
      await apiClient.bulkFixRows(activeCompanyId, batchId, {
        rowIds: yellowIds,
        targetField: 'matchedLedgerId',
        fixValue: ledgerId,
      });
      await loadBatchDetails();
      setQuickMapLedgerId('');
      toast.success(`Mapped ${yellowIds.length} unmatched row(s) to the selected ledger.`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Bulk fix failed';
      setMessage({
        type: 'error',
        text: `Bulk fix failed: ${msg}`,
      });
    } finally {
      setProcessing(false);
    }
  };

  const handleSingleGstFix = (row: any) => {
    setGstFixRowIds([row.id]);
    setGstFixOpen(true);
  };

  const handleSingleMathFix = (row: any) => {
    setMathFixRow(row);
  };

  const handleSingleMapLedger = async (row: any, ledgerId: string) => {
    if (!ledgerId) return;
    setProcessing(true);
    setMessage(null);
    try {
      await apiClient.bulkFixRows(activeCompanyId, batchId, {
        rowIds: [row.id],
        targetField: 'matchedLedgerId',
        fixValue: ledgerId,
      });
      await loadBatchDetails();
      toast.success(`Mapped row ${row.rowIndex} to the selected account.`);
    } catch (err: unknown) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Could not map ledger' });
    } finally {
      setProcessing(false);
    }
  };

  const handleExcludeIds = async (rowIds: string[], label: string) => {
    if (rowIds.length === 0) return;
    if (!window.confirm(`Exclude ${label} from this import? Excluded rows will not be posted.`)) return;
    setProcessing(true);
    setMessage(null);
    try {
      await apiClient.excludeImportRows(activeCompanyId, batchId, rowIds);
      setSelectedIds(new Set());
      await loadBatchDetails();
      toast.success(`Excluded ${label}.`);
    } catch (err: unknown) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Could not exclude rows' });
    } finally {
      setProcessing(false);
    }
  };

  const handleBulkMapSelected = async (ledgerId: string) => {
    const ids = Array.from(selectedIds);
    if (!ledgerId || ids.length === 0) return;
    setProcessing(true);
    setMessage(null);
    try {
      await apiClient.bulkFixRows(activeCompanyId, batchId, {
        rowIds: ids,
        targetField: 'matchedLedgerId',
        fixValue: ledgerId,
      });
      setSelectedIds(new Set());
      setSelectedBulkLedgerId('');
      await loadBatchDetails();
      toast.success(`Mapped ${ids.length} selected row(s) to the chosen ledger.`);
    } catch (err: unknown) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Bulk map failed' });
    } finally {
      setProcessing(false);
    }
  };

  const handleBulkGstSelected = () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setGstFixRowIds(ids);
    setGstFixOpen(true);
  };

  const isGstTypeError = (reasons: string[]) =>
    /\b(cgst|sgst|igst|inter-state|intra-state)\b/i.test(reasons.join(' '));
  const isMathError = (reasons: string[]) =>
    /\b(total|math|unbalanced|arithmetic)\b|taxable\s*\+/i.test(reasons.join(' '));
  const hasGstTypeErrors = useMemo(
    () => rows.some((r) => !r.generatedVoucherId && r.validationState === 'RED' && isGstTypeError(Array.isArray(r.errorReasons) ? r.errorReasons : [])),
    [rows],
  );

  const matchesIssueFilter = (row: any) => {
    if (issueFilter === 'ALL') return true;
    const text = (Array.isArray(row.errorReasons) ? row.errorReasons : []).join(' ').toLowerCase();
    if (issueFilter === 'MASTER') return row.validationState === 'YELLOW' || /\b(ledger|party|master|unmatched)\b/.test(text);
    if (issueFilter === 'GST') return /\b(gst|cgst|sgst|igst|pos|state|gstin)\b/.test(text);
    if (issueFilter === 'MATH') return isMathError(Array.isArray(row.errorReasons) ? row.errorReasons : []);
    if (issueFilter === 'DUPLICATE') return /\bduplicate\b/.test(text);
    if (issueFilter === 'DATE') return /\b(date|period|financial year|locked)\b/.test(text);
    return true;
  };

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((r) => {
      if (activeTab !== 'ALL' && r.validationState !== activeTab) return false;
      if (!matchesIssueFilter(r)) return false;
      if (!q) return true;
      const d = r.parsedData || {};
      const hay = [
        r.rowIndex,
        d.voucherNumber,
        d.partyName,
        d.partyGstin,
        d.hsnCode,
        r.matchedLedger?.name || r.matchedLedgerName,
        ...(Array.isArray(r.errorReasons) ? r.errorReasons : []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [rows, activeTab, issueFilter, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredRows.slice(start, start + pageSize);
  }, [filteredRows, safePage, pageSize]);

  useEffect(() => {
    setPage(1);
  }, [activeTab, issueFilter, searchQuery, pageSize]);

  const handleApproveAndPost = async () => {
    setProcessing(true);
    setMessage(null);
    try {
      if (batch?.status !== 'APPROVED') await apiClient.approveBatch(activeCompanyId, batchId);
      const res = await apiClient.postBatchToLedger(activeCompanyId, batchId);
      setPostResult({ postedCount: res.postedCount, failedCount: res.failedCount });
      setPostFailures((res.failures || []).map((f) => ({ rowIndex: f.rowIndex, error: f.error })));
      await loadBatchDetails();
      setMessage(
        res.failedCount
          ? {
              type: 'error',
              text: `Posted ${res.postedCount} voucher(s); ${res.failedCount} row(s) failed and are marked blocked. Fix them and post again — posted rows will not be duplicated.`,
            }
          : { type: 'success', text: `Posted ${res.postedCount} voucher(s) to the General Ledger.` },
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Posting error';
      setMessage({ type: 'error', text: `Posting error: ${msg}` });
    } finally {
      setProcessing(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6 pb-12 pt-4">
        <LoadingState rows={8} />
      </div>
    );
  }

  if (!batch) {
    return (
      <div className="p-8 text-center text-xs text-status-danger-text font-semibold">
        Batch #{batchId} not found.
      </div>
    );
  }

  const visibleTabs: Array<'ALL' | 'GREEN' | 'YELLOW' | 'RED' | 'BLUE'> = [
    'ALL',
    'GREEN',
    'YELLOW',
    'RED',
    ...(counts.blue > 0 ? (['BLUE'] as const) : []),
  ];

  return (
    <div className="space-y-6 pb-12">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-2">
          <BackButton variant="link" fallbackUrl="/imports" label="Back to imports" />
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-black text-primary">
              Batch Resolution: {batch.fileName}
            </h1>
            <Badge variant={isPosted ? 'success' : 'brand'} size="sm">
              {isPosted ? 'POSTED' : batch.status}
            </Badge>
          </div>
          <p className="text-xs text-muted mt-1">
            Review validation exceptions, resolve missing masters, and post clean vouchers to the General Ledger.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {missingMastersCount > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={openMasterResolver}
              leftIcon={<Users className="h-3.5 w-3.5 text-brand-text" />}
            >
              Resolve Missing Masters ({missingMastersCount})
            </Button>
          )}

          {isBank && !isPosted && (
            <select
              aria-label="Bank account for this statement"
              value={batch?.columnMapping?.bankLedgerId || ''}
              onChange={(e) => handleChooseBank(e.target.value)}
              disabled={processing}
              className="h-8 rounded-md border border-default bg-surface px-2 text-xs text-primary"
            >
              <option value="">Bank account…</option>
              {bankLedgers.map((l: any) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          )}

          {unresolvedIds.length > 0 && !isPosted && (
            <Button variant="outline" size="sm" onClick={handleExcludeUnresolved} loading={processing}>
              Exclude {unresolvedIds.length} unresolved
            </Button>
          )}

          {hasGstTypeErrors && !isPosted && !isBank && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleAutoFixGst}
              loading={processing}
              leftIcon={<Sparkles className="h-3.5 w-3.5 text-status-info-text" />}
            >
              Fix GST type
            </Button>
          )}

          {!rows.some((r) => r.generatedVoucherId) && batch?.status !== 'POSTING' && (
            <Button variant="outline" size="sm" onClick={handleDeleteImport} disabled={processing} leftIcon={<Trash2 className="h-3.5 w-3.5 text-status-danger-text" />}>
              Delete import
            </Button>
          )}

          <Tooltip
            content={
              counts.red > 0 || counts.yellow > 0
                ? 'Fix or exclude every blocked (RED) and unmatched (YELLOW) row before approving.'
                : postable === 0
                ? 'No rows ready to post.'
                : 'Approves the batch (including high-value BLUE rows) and posts every row as a voucher.'
            }
          >
            <span className="inline-block">
              <Button
                variant="primary"
                size="sm"
                onClick={handleApproveAndPost}
                loading={processing}
                disabled={isPosted || postable === 0 || counts.red > 0 || counts.yellow > 0}
                leftIcon={<CheckCircle2 className="h-3.5 w-3.5" />}
              >
                {isPosted ? 'Posted to Books' : `Approve & Post (${postable} Vouchers)`}
              </Button>
            </span>
          </Tooltip>
        </div>
      </div>

      {batch?.status === 'UPLOADED' && (
        <div className="rounded-xl border border-status-warning bg-status-warning-subtle p-3 text-xs text-status-warning-text flex items-center justify-between gap-3">
          <span>The columns of this file have not been mapped yet, so no row has been checked.</span>
          <Button variant="outline" size="xs" onClick={() => router.push(`/imports/new?batchId=${batchId}`)}>
            Map columns
          </Button>
        </div>
      )}

      {postFailures.length > 0 && (
        <div className="rounded-xl border border-status-danger bg-status-danger-subtle p-3 text-xs text-status-danger-text space-y-1">
          <div className="font-semibold">Rows that could not be posted:</div>
          {postFailures.slice(0, 20).map((f) => (
            <div key={f.rowIndex}>
              Row {f.rowIndex}: {f.error}
            </div>
          ))}
          {postFailures.length > 20 && <div>…and {postFailures.length - 20} more (see the RED tab).</div>}
        </div>
      )}

      {/* Post Success Card */}
      {(isPosted || postResult) && (
        <Card className="border-status-success/40 bg-status-success-subtle/30">
          <CardContent className="p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="h-5 w-5 text-status-success shrink-0" />
              <div>
                <div className="text-sm font-bold text-primary">
                  Batch Posted to General Ledger ({postResult?.postedCount ?? counts.green} Voucher(s))
                </div>
                <p className="text-xs text-secondary">
                  Double-entry vouchers and GST ledger entries have been committed.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Link href="/vouchers">
                <Button variant="primary" size="sm" rightIcon={<ExternalLink className="h-3.5 w-3.5" />}>
                  View Vouchers
                </Button>
              </Link>
              <Link href="/invoices">
                <Button variant="outline" size="sm">View Invoices</Button>
              </Link>
              <Link href="/imports">
                <Button variant="outline" size="sm">Back to Imports</Button>
              </Link>
            </div>
          </CardContent>
        </Card>
      )}

      {message && (
        <div
          role="alert"
          className={`p-3 rounded-xl border text-xs font-medium flex items-center justify-between ${
            message.type === 'success'
              ? 'bg-status-success-subtle border-status-success text-status-success-text'
              : 'bg-status-danger-subtle border-status-danger text-status-danger-text'
          }`}
        >
          <span>{message.text}</span>
          <button type="button" onClick={() => setMessage(null)} className="underline ml-3">Dismiss</button>
        </div>
      )}

      {/* 3-Step Guided Resolution Stepper */}
      {!isPosted && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div
            className={`rounded-xl border p-3.5 flex items-center justify-between gap-3 ${
              counts.yellow === 0
                ? 'border-status-success/40 bg-status-success-subtle/20'
                : 'border-status-warning bg-status-warning-subtle/40'
            }`}
          >
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-muted">Step 1 · Masters</div>
              <div className="text-xs font-bold text-primary mt-0.5">
                {counts.yellow === 0
                  ? 'All parties & ledgers matched'
                  : `${counts.yellow} row(s) need party/ledger mapping`}
              </div>
            </div>
            {counts.yellow > 0 ? (
              <Button variant="outline" size="xs" onClick={missingMastersCount > 0 ? openMasterResolver : () => setActiveTab('YELLOW')}>
                {missingMastersCount > 0 ? `Resolve (${missingMastersCount})` : 'View YELLOW'}
              </Button>
            ) : (
              <CheckCircle2 className="h-4 w-4 text-status-success shrink-0" />
            )}
          </div>

          <div
            className={`rounded-xl border p-3.5 flex items-center justify-between gap-3 ${
              counts.red === 0
                ? 'border-status-success/40 bg-status-success-subtle/20'
                : 'border-status-danger bg-status-danger-subtle/40'
            }`}
          >
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-muted">Step 2 · Errors</div>
              <div className="text-xs font-bold text-primary mt-0.5">
                {counts.red === 0
                  ? 'Zero statutory or math errors'
                  : `${counts.red} row(s) blocked by errors`}
              </div>
            </div>
            {counts.red > 0 ? (
              <div className="flex items-center gap-1.5 shrink-0">
                {hasGstTypeErrors && !isBank && (
                  <Button variant="outline" size="xs" onClick={handleAutoFixGst} loading={processing}>
                    Fix GST
                  </Button>
                )}
                <Button variant="outline" size="xs" onClick={() => setActiveTab('RED')}>
                  View RED
                </Button>
              </div>
            ) : (
              <CheckCircle2 className="h-4 w-4 text-status-success shrink-0" />
            )}
          </div>

          <div
            className={`rounded-xl border p-3.5 flex items-center justify-between gap-3 ${
              counts.red === 0 && counts.yellow === 0 && postable > 0
                ? 'border-brand/40 bg-brand-subtle/30'
                : 'border-subtle bg-surface'
            }`}
          >
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-muted">Step 3 · Post</div>
              <div className="text-xs font-bold text-primary mt-0.5">
                {postable} ready ({counts.green} clean{counts.blue > 0 ? `, ${counts.blue} high-value` : ''})
              </div>
            </div>
            <Button
              variant="primary"
              size="xs"
              onClick={handleApproveAndPost}
              loading={processing}
              disabled={postable === 0 || counts.red > 0 || counts.yellow > 0}
            >
              Post ({postable})
            </Button>
          </div>
        </div>
      )}

      {/* KPI Cards (derived from loaded rows so they always reconcile with tabs) */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4">
            <span className="text-[11px] font-semibold text-muted">Total Staged</span>
            <div className="text-xl font-black mt-1 text-primary">{counts.total}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <span className="text-[11px] font-semibold text-status-success-text">Clean / Ready (GREEN)</span>
            <div className="text-xl font-black text-status-success-text mt-1">{counts.green}</div>
            {counts.blue > 0 && (
              <div className="text-[11px] text-status-info-text mt-0.5">+{counts.blue} high-value (BLUE)</div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <span className="text-[11px] font-semibold text-status-warning-text">Needs Mapping (YELLOW)</span>
            <div className="text-xl font-black text-status-warning-text mt-1">{counts.yellow}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <span className="text-[11px] font-semibold text-status-danger-text">Blocked / Errors (RED)</span>
            <div className="text-xl font-black text-status-danger-text mt-1">{counts.red}</div>
          </CardContent>
        </Card>
      </div>

      {/* State Legend */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-subtle bg-surface px-4 py-2.5 text-[11px] text-secondary shadow-card">
        <div className="flex flex-wrap items-center gap-4">
          <Tooltip content="All GST, arithmetic, and ledger checks passed. Ready to post.">
            <span className="inline-flex items-center gap-1.5 cursor-help">
              <span className="h-2 w-2 rounded-full bg-status-success" />
              <strong>GREEN</strong> = Ready to post
              <HelpCircle className="h-3 w-3 text-muted" />
            </span>
          </Tooltip>
          <Tooltip content="Party or ledger not matched yet. Resolve missing masters or map ledger.">
            <span className="inline-flex items-center gap-1.5 cursor-help">
              <span className="h-2 w-2 rounded-full bg-status-warning" />
              <strong>YELLOW</strong> = Needs mapping
              <HelpCircle className="h-3 w-3 text-muted" />
            </span>
          </Tooltip>
          <Tooltip content="Statutory GSTIN, Place of Supply, tax split, or math error.">
            <span className="inline-flex items-center gap-1.5 cursor-help">
              <span className="h-2 w-2 rounded-full bg-status-danger" />
              <strong>RED</strong> = Statutory/math error
              <HelpCircle className="h-3 w-3 text-muted" />
            </span>
          </Tooltip>
          <Tooltip content="High-value transaction (> ₹5,00,000) requiring partner maker-checker approval.">
            <span className="inline-flex items-center gap-1.5 cursor-help">
              <span className="h-2 w-2 rounded-full bg-status-info" />
              <strong>BLUE</strong> = Maker-checker (&gt; ₹5,00,000)
              <HelpCircle className="h-3 w-3 text-muted" />
            </span>
          </Tooltip>
        </div>
        <span className="text-muted">
          Every row must be fixed or excluded before posting; approving confirms high-value (BLUE) rows.
        </span>
      </div>

      {/* Main Ledger Staging Table */}
      <Card>
        <CardHeader className="py-3 px-4 flex flex-col gap-3 border-b border-subtle">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle className="text-sm">Line Exception Resolver</CardTitle>
            <div className="flex items-center gap-1 bg-surface-sunken p-1 rounded-xl text-xs flex-wrap">
              {visibleTabs.map((tab) => {
                const count =
                  tab === 'ALL'
                    ? counts.total
                    : tab === 'GREEN'
                    ? counts.green
                    : tab === 'YELLOW'
                    ? counts.yellow
                    : tab === 'RED'
                    ? counts.red
                    : counts.blue;
                return (
                  <button
                    key={tab}
                    onClick={() => setActiveTab(tab)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                      activeTab === tab
                        ? 'bg-surface text-primary shadow-xs'
                        : 'text-muted hover:text-primary'
                    }`}
                  >
                    {tab} ({count})
                  </button>
                );
              })}
            </div>
          </div>

          {/* Search & Issue Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="h-3.5 w-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
              <Input
                size="sm"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search invoice #, party, GSTIN, or error..."
                className="pl-8"
              />
            </div>
            <div className="flex items-center gap-2">
              <select
                aria-label="Filter by issue type"
                value={issueFilter}
                onChange={(e) => setIssueFilter(e.target.value as any)}
                className="h-8 rounded-md border border-default bg-surface px-2.5 text-xs text-primary"
              >
                <option value="ALL">All Issue Types</option>
                <option value="MASTER">Missing Master / Ledger</option>
                <option value="GST">GST Type / GSTIN / POS</option>
                <option value="MATH">Total / Tax Math Mismatch</option>
                <option value="DUPLICATE">Duplicate Invoice / Ref</option>
                <option value="DATE">Date / Financial Year / Lock</option>
              </select>
              {!isPosted && (
                <>
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={processing}
                    onClick={() => setBulkRulesOpen(true)}
                  >
                    <Sparkles className="h-3.5 w-3.5 mr-1" />
                    Bulk Create Rules
                  </Button>
                  {rows.some(
                    (r) =>
                      !r.generatedVoucherId &&
                      (!r.matchedLedgerId || r.parsedData?.ruleMatch?.source === 'fuzzy_master'),
                  ) && (
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={processing}
                      onClick={() => setBulkLedgersOpen(true)}
                    >
                      Bulk Create Ledgers
                    </Button>
                  )}
                </>
              )}
              {(searchQuery || issueFilter !== 'ALL') && (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    setSearchQuery('');
                    setIssueFilter('ALL');
                  }}
                >
                  Clear filters
                </Button>
              )}
            </div>
          </div>
        </CardHeader>

        {/* Contextual Selected Rows Bulk Action Bar */}
        {selectedIds.size > 0 && !isPosted && (
          <div className="border-b border-subtle bg-brand-subtle/30 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold text-primary">{selectedIds.size} row(s) selected</span>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Assign ledger to selected rows"
                value={selectedBulkLedgerId}
                onChange={(e) => setSelectedBulkLedgerId(e.target.value)}
                className="h-7 rounded-md border border-default bg-surface px-2 text-xs text-primary max-w-[220px]"
              >
                <option value="">Assign ledger…</option>
                {mappableLedgers.map((l: any) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
              <Button
                variant="outline"
                size="xs"
                disabled={!selectedBulkLedgerId || processing}
                onClick={() => handleBulkMapSelected(selectedBulkLedgerId)}
              >
                Map Selected
              </Button>
              <Button
                variant="outline"
                size="xs"
                disabled={processing}
                onClick={() => setBulkRulesOpen(true)}
              >
                Bulk Create Rules
              </Button>
              {rows.some(
                (r) =>
                  selectedIds.has(r.id) &&
                  !r.generatedVoucherId &&
                  (!r.matchedLedgerId || r.parsedData?.ruleMatch?.source === 'fuzzy_master'),
              ) && (
                <Button
                  variant="outline"
                  size="xs"
                  disabled={processing}
                  onClick={() => setBulkLedgersOpen(true)}
                >
                  Bulk Create Ledgers
                </Button>
              )}
              {!isBank && (
                <Button variant="outline" size="xs" disabled={processing} onClick={handleBulkGstSelected}>
                  Fix GST on Selected
                </Button>
              )}
              <Button
                variant="outline"
                size="xs"
                disabled={processing}
                onClick={() => handleExcludeIds(Array.from(selectedIds), `${selectedIds.size} selected row(s)`)}
              >
                Exclude Selected
              </Button>
              <Button variant="ghost" size="xs" onClick={() => setSelectedIds(new Set())}>
                Clear
              </Button>
            </div>
          </div>
        )}

        {counts.yellow > 0 && !isPosted && (
          <div className="border-b border-subtle bg-surface-sunken px-4 py-2.5 flex items-center justify-between text-xs">
            <span className="font-semibold text-secondary">
              Map {counts.yellow} unmatched row(s) to a ledger:
            </span>
            <div className="flex gap-2 items-center">
              <select
                aria-label="Ledger for unmatched rows"
                value={quickMapLedgerId}
                onChange={(e) => setQuickMapLedgerId(e.target.value)}
                className="h-7 rounded-md border border-default bg-surface px-2 text-xs text-primary max-w-[240px]"
              >
                <option value="">Choose ledger…</option>
                {mappableLedgers.map((l: any) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                    {l.group?.name ? ` (${l.group.name})` : ''}
                  </option>
                ))}
              </select>
              <Button
                variant="outline"
                size="xs"
                disabled={!quickMapLedgerId || processing}
                onClick={() => handleBulkMap(quickMapLedgerId)}
              >
                Apply
              </Button>
              <Button
                variant="outline"
                size="xs"
                disabled={processing}
                onClick={() => setBulkLedgersOpen(true)}
              >
                Bulk Create Ledgers
              </Button>
              <Button
                variant="outline"
                size="xs"
                disabled={processing}
                onClick={() => setBulkRulesOpen(true)}
              >
                Bulk Create Rules
              </Button>
              {!isBank && (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={openMasterResolver}
                >
                  Open Master Resolver
                </Button>
              )}
            </div>
          </div>
        )}

        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-surface-sunken border-b border-default font-semibold text-muted">
                <tr>
                  {!isPosted && (
                    <th className="py-2.5 px-3 w-8">
                      <input
                        type="checkbox"
                        aria-label="Select all rows on page"
                        checked={
                          paginatedRows.filter((r) => !r.generatedVoucherId).length > 0 &&
                          paginatedRows.filter((r) => !r.generatedVoucherId).every((r) => selectedIds.has(r.id))
                        }
                        onChange={(e) => {
                          const next = new Set(selectedIds);
                          paginatedRows
                            .filter((r) => !r.generatedVoucherId)
                            .forEach((r) => (e.target.checked ? next.add(r.id) : next.delete(r.id)));
                          setSelectedIds(next);
                        }}
                      />
                    </th>
                  )}
                  <th className="py-2.5 px-3">#</th>
                  <th className="py-2.5 px-3">Invoice &amp; Date</th>
                  <th className="py-2.5 px-3">Party &amp; Narration</th>
                  <th className="py-2.5 px-3">Expected Ledger</th>
                  <th className="py-2.5 px-3 text-right">Taxable &amp; GST</th>
                  <th className="py-2.5 px-3 text-right">Total</th>
                  <th className="py-2.5 px-3">Audit / Error Reasons</th>
                  <th className="py-2.5 px-3 text-center">State</th>
                  <th className="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle">
                {paginatedRows.length === 0 ? (
                  <tr>
                    <td colSpan={isPosted ? 9 : 10} className="py-8 text-center text-xs text-muted">
                      No rows match the current tab or filter.
                    </td>
                  </tr>
                ) : (
                  paginatedRows.map((row) => {
                    const reasons: string[] = Array.isArray(row.errorReasons) ? row.errorReasons : [];
                    const d = row.parsedData || {};
                    const reasonText = reasons.join(' ').toLowerCase();
                    const canQuickGst =
                      !isPosted &&
                      !row.generatedVoucherId &&
                      !isBank &&
                      row.validationState === 'RED' &&
                      isGstTypeError(reasons);
                    const canQuickMath =
                      !isPosted &&
                      !row.generatedVoucherId &&
                      !isBank &&
                      row.validationState === 'RED' &&
                      isMathError(reasons);
                    const canQuickMap = !isPosted && !row.generatedVoucherId && row.validationState === 'YELLOW';
                    const cgst = Number(d.cgstAmount || 0);
                    const sgst = Number(d.sgstAmount || 0);
                    const igst = Number(d.igstAmount || 0);

                    return (
                      <tr key={row.id} className="hover:bg-row-hover">
                        {!isPosted && (
                          <td className="py-2.5 px-3">
                            {!row.generatedVoucherId && (
                              <input
                                type="checkbox"
                                aria-label={`Select row ${row.rowIndex}`}
                                checked={selectedIds.has(row.id)}
                                onChange={(e) => {
                                  const next = new Set(selectedIds);
                                  if (e.target.checked) next.add(row.id);
                                  else next.delete(row.id);
                                  setSelectedIds(next);
                                }}
                              />
                            )}
                          </td>
                        )}
                        <td className="py-2.5 px-3 font-mono text-muted">{row.rowIndex}</td>
                        <td className="py-2.5 px-3">
                          <span className="font-bold text-primary">{d.voucherNumber || 'Missing Inv No'}</span>
                          <span className="block text-[11px] text-muted">{d.date || 'N/A'}</span>
                          {(d.hsnCode || d.placeOfSupply) && (
                            <span className="block text-[10px] font-mono text-muted">
                              {d.hsnCode ? `HSN ${d.hsnCode}` : ''}
                              {d.hsnCode && d.placeOfSupply ? ' · ' : ''}
                              {d.placeOfSupply ? `POS ${d.placeOfSupply}` : ''}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="font-semibold text-primary">{d.partyName || (isBank ? d.narration || 'Bank entry' : 'Unknown Party')}</span>
                          {!isBank && <span className="block font-mono text-[10px] text-muted">{d.partyGstin || 'No GSTIN'}</span>}
                          {isBank && (
                            <span className="block text-[10px] font-mono text-brand-text">
                              {d.bankBookingMode || (d.bankDirection === 'CREDIT' ? 'RECEIPT' : 'PAYMENT')}
                              {Array.isArray(d.bankSplits) && d.bankSplits.length > 0 ? ` · Split (${d.bankSplits.length} accounts)` : ''}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 min-w-[230px]">
                          {(() => {
                            const matchedName =
                              row.matchedLedger?.name ||
                              row.matchedLedgerName ||
                              ledgers.find((l) => l.id === row.matchedLedgerId)?.name;
                            const isUnmatched = !row.matchedLedgerId && !matchedName;
                            const extractedName =
                              d.ruleMatch?.extractedKey || d.extractedKey || d.partyName || '';
                            const badgeLabel =
                              d.ruleMatch?.source === 'system_rule'
                                ? 'Bank Rule'
                                : d.ruleMatch?.source === 'fuzzy_master'
                                ? 'Fuzzy'
                                : d.ruleMatch?.source === 'exact_master'
                                ? 'Exact'
                                : d.ruleMatch?.source
                                ? 'Rule'
                                : null;
                            return (
                              <div className="space-y-1">
                                <div className="flex items-center gap-1.5">
                                  {!isPosted && !row.generatedVoucherId ? (
                                    <select
                                      aria-label={`Expected ledger for row ${row.rowIndex}`}
                                      value={row.matchedLedgerId || ''}
                                      disabled={processing}
                                      onChange={(e) => handleSingleMapLedger(row, e.target.value)}
                                      className={`h-7 w-full max-w-[240px] rounded border px-2 text-[11px] font-medium bg-surface ${
                                        isUnmatched
                                          ? 'border-status-warning/60 text-status-warning-text'
                                          : 'border-default text-primary'
                                      }`}
                                    >
                                      <option value="">
                                        {isUnmatched ? 'Select expected ledger…' : matchedName || 'Select ledger…'}
                                      </option>
                                      {mappableLedgers.map((l: any) => (
                                        <option key={l.id} value={l.id}>
                                          {l.name}
                                        </option>
                                      ))}
                                    </select>
                                  ) : (
                                    <span
                                      className={`text-xs font-medium ${
                                        isUnmatched ? 'text-status-warning-text' : 'text-status-success-text'
                                      }`}
                                    >
                                      {matchedName || 'Unmatched ledger'}
                                    </span>
                                  )}
                                  {badgeLabel && (
                                    <span
                                      title={`Auto-matched via ${d.ruleMatch.source}${
                                        d.ruleMatch.extractedKey ? ` (${d.ruleMatch.extractedKey})` : ''
                                      }`}
                                      className="shrink-0 rounded bg-brand/10 px-1.5 py-0.5 text-[9px] font-medium text-brand-text border border-brand/20"
                                    >
                                      {badgeLabel}
                                    </span>
                                  )}
                                </div>
                                {!isPosted && !row.generatedVoucherId && (
                                  <div className="space-y-1">
                                    {(isUnmatched || d.ruleMatch?.source === 'fuzzy_master') &&
                                      extractedName && (
                                        <div className="text-[10px] text-secondary truncate max-w-[240px]" title={extractedName}>
                                          Detected: <span className="font-medium text-primary">{extractedName}</span>
                                        </div>
                                      )}
                                    {isUnmatched && d.fuzzySuggestion?.id && (
                                      <div className="flex items-center gap-1.5 text-[10px]">
                                        <span className="text-muted truncate max-w-[170px]" title={d.fuzzySuggestion.name}>
                                          Fuzzy: {d.fuzzySuggestion.name} ({d.fuzzySuggestion.score}%)
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => handleSingleMapLedger(row, d.fuzzySuggestion.id)}
                                          className="font-semibold text-brand-text hover:underline shrink-0"
                                        >
                                          Use
                                        </button>
                                      </div>
                                    )}
                                    <div className="flex items-center gap-2 text-[10px]">
                                      {(isUnmatched || d.ruleMatch?.source === 'fuzzy_master') && (
                                        <button
                                          type="button"
                                          onClick={() => setCreateLedgerRow(row)}
                                          className="font-medium text-brand-text hover:underline"
                                        >
                                          + Create Ledger
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => setCreateRuleRow(row)}
                                        className="font-medium text-secondary hover:text-primary hover:underline"
                                      >
                                        + Create Rule
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <MoneyText amount={d.taxableAmount || 0} />
                          {!isBank && (
                            <span className="block text-[10px] text-muted font-mono">
                              {igst > 0
                                ? `IGST ₹${igst.toFixed(2)}`
                                : cgst + sgst > 0
                                ? `C+S ₹${(cgst + sgst).toFixed(2)}`
                                : 'No tax'}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold whitespace-nowrap">
                          <MoneyText amount={d.totalAmount || 0} />
                        </td>
                        <td className="py-2.5 px-3 max-w-xs">
                          {reasons.length > 0 ? (
                            <div className="space-y-0.5 text-[11px]">
                              {reasons.map((err, i) => (
                                <span
                                  key={i}
                                  className={`block font-medium ${
                                    row.validationState === 'RED'
                                      ? 'text-status-danger-text'
                                      : 'text-status-warning-text'
                                  }`}
                                >
                                  • {err}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-[11px] text-status-success-text">Passed audit</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <Badge
                            variant={
                              row.validationState === 'GREEN'
                                ? 'success'
                                : row.validationState === 'YELLOW'
                                ? 'warning'
                                : row.validationState === 'BLUE'
                                ? 'info'
                                : 'danger'
                            }
                            size="xs"
                            dot
                          >
                            {row.validationState}
                          </Badge>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <div className="flex justify-end gap-1 flex-wrap">
                            {canQuickGst && (
                              <Button
                                variant="outline"
                                size="xs"
                                onClick={() => handleSingleGstFix(row)}
                                disabled={processing}
                                leftIcon={<Sparkles className="h-3 w-3 text-status-info-text" />}
                              >
                                Fix GST
                              </Button>
                            )}
                            {canQuickMath && (
                              <Button
                                variant="outline"
                                size="xs"
                                onClick={() => handleSingleMathFix(row)}
                                disabled={processing}
                                leftIcon={<Calculator className="h-3 w-3 text-brand-text" />}
                              >
                                Fix Total
                              </Button>
                            )}
                            {canQuickMap && missingMastersCount > 0 && (
                              <Button
                                variant="outline"
                                size="xs"
                                onClick={openMasterResolver}
                                leftIcon={<Users className="h-3 w-3 text-status-warning-text" />}
                              >
                                Map
                              </Button>
                            )}
                            <Button variant="ghost" size="xs" onClick={() => setPreviewRow(row)} leftIcon={<Eye className="h-3 w-3" />}>
                              View
                            </Button>
                            {!isPosted && !row.generatedVoucherId && batch?.status !== 'UPLOADED' && isBank && (
                              <div className="relative">
                                <Button
                                  variant="outline"
                                  size="xs"
                                  onClick={() => setOpenBookRowId((prev) => (prev === row.id ? null : row.id))}
                                  rightIcon={<ChevronDown className="h-3 w-3" />}
                                  className="border-brand/40 text-brand-text bg-brand-subtle/20 hover:bg-brand-subtle/40"
                                >
                                  Book As
                                </Button>
                                {openBookRowId === row.id && (
                                  <>
                                    <div className="fixed inset-0 z-20" onClick={() => setOpenBookRowId(null)} />
                                    <div className="absolute right-0 mt-1 w-64 rounded-xl border border-default bg-surface shadow-lg py-1.5 z-30 text-left">
                                      <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-muted border-b border-subtle">
                                        {d.bankDirection === 'CREDIT' ? 'Money In (Receipt)' : 'Money Out (Payment)'}
                                      </div>
                                      {(d.bankDirection === 'CREDIT'
                                        ? [
                                            { label: 'Customer Receipt', desc: 'Settle a customer balance or advance', preset: { mode: 'RECEIPT', ledgerFocus: 'PARTY' } as BankBookingPreset },
                                            { label: 'Book Income', desc: 'Interest, commission, or other income', preset: { mode: 'RECEIPT', ledgerFocus: 'INCOME' } as BankBookingPreset },
                                            { label: 'Book Sales (GST)', desc: 'Direct bank sale with Output GST', preset: { mode: 'SALES', ledgerFocus: 'SALES' } as BankBookingPreset },
                                            { label: 'Receipt with TDS', desc: 'Customer deducted TDS (Sec 194J/194C)', preset: { mode: 'RECEIPT', withTds: true } as BankBookingPreset },
                                            { label: 'Contra (Cash / Bank)', desc: 'Cash deposit or inter-bank transfer', preset: { mode: 'CONTRA' } as BankBookingPreset },
                                          ]
                                        : [
                                            { label: 'Vendor Payment', desc: 'Pay a supplier bill or advance', preset: { mode: 'PAYMENT', ledgerFocus: 'PARTY' } as BankBookingPreset },
                                            { label: 'Book Expense', desc: 'Rent, travel, electricity, fees, etc.', preset: { mode: 'PAYMENT', ledgerFocus: 'EXPENSE' } as BankBookingPreset },
                                            { label: 'Payment with TDS', desc: 'You deducted TDS (Sec 194C/194J/194I)', preset: { mode: 'PAYMENT', withTds: true } as BankBookingPreset },
                                            { label: 'Contra (Cash / Bank)', desc: 'Cash withdrawal or inter-bank transfer', preset: { mode: 'CONTRA' } as BankBookingPreset },
                                          ]
                                      ).map((opt) => (
                                        <button
                                          key={opt.label}
                                          type="button"
                                          onClick={() => {
                                            setOpenBookRowId(null);
                                            setEditPreset(opt.preset);
                                            setEditRow(row);
                                          }}
                                          className="w-full px-3 py-1.5 hover:bg-surface-sunken transition text-left"
                                        >
                                          <div className="text-xs font-semibold text-primary">{opt.label}</div>
                                          <div className="text-[10px] text-muted">{opt.desc}</div>
                                        </button>
                                      ))}
                                    </div>
                                  </>
                                )}
                              </div>
                            )}
                            {!isPosted && !row.generatedVoucherId && batch?.status !== 'UPLOADED' && (
                              <Button
                                variant="ghost"
                                size="xs"
                                onClick={() => {
                                  setEditPreset(null);
                                  setEditRow(row);
                                }}
                                leftIcon={<Edit3 className="h-3 w-3" />}
                              >
                                Edit
                              </Button>
                            )}
                            {!isPosted && !row.generatedVoucherId && (
                              <Button
                                variant="ghost"
                                size="xs"
                                title="Exclude this row from import"
                                onClick={() => handleExcludeIds([row.id], `row ${row.rowIndex}`)}
                                leftIcon={<Ban className="h-3 w-3 text-muted" />}
                              >
                                Exclude
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Bar */}
          {filteredRows.length > 0 && (
            <div className="border-t border-subtle px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-muted">
              <div>
                Showing <span className="font-semibold text-primary">{(safePage - 1) * pageSize + 1}</span>–
                <span className="font-semibold text-primary">{Math.min(safePage * pageSize, filteredRows.length)}</span> of{' '}
                <span className="font-semibold text-primary">{filteredRows.length}</span> rows
              </div>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-1.5">
                  <span>Rows per page:</span>
                  <select
                    value={pageSize}
                    onChange={(e) => setPageSize(Number(e.target.value))}
                    className="h-7 rounded-md border border-default bg-surface px-1.5 text-xs text-primary"
                  >
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                  </select>
                </label>
                <div className="flex items-center gap-1">
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    leftIcon={<ChevronLeft className="h-3.5 w-3.5" />}
                  >
                    Prev
                  </Button>
                  <span className="px-2 font-mono text-primary">
                    {safePage} / {totalPages}
                  </span>
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    rightIcon={<ChevronRight className="h-3.5 w-3.5" />}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <MissingMastersModal
        open={missingMastersOpen}
        companyId={activeCompanyId}
        batchId={batchId}
        scanData={scanData}
        onOpenChange={setMissingMastersOpen}
        onResolved={handleMastersResolved}
      />

      <InvoicePreviewDialog
        open={!!previewRow}
        onOpenChange={(o) => !o && setPreviewRow(null)}
        companyId={activeCompanyId}
        batchId={batchId}
        row={previewRow}
        onEdit={
          !isPosted && previewRow && !previewRow.generatedVoucherId
            ? () => {
                const r = previewRow;
                setPreviewRow(null);
                setEditRow(r);
              }
            : undefined
        }
      />

      <RowEditorDialog
        open={!!editRow}
        onOpenChange={(o) => {
          if (!o) {
            setEditRow(null);
            setEditPreset(null);
          }
        }}
        companyId={activeCompanyId}
        batchId={batchId}
        importType={batch?.importType || 'SALES_REGISTER'}
        row={editRow}
        bankPreset={editPreset}
        onSaved={async () => {
          await loadBatchDetails();
          toast.success('Row saved and re-validated.');
        }}
        onSaveAndNext={async () => {
          const currentId = editRow?.id;
          await loadBatchDetails();
          const refreshed = await fetchAllRows();
          const nextIssue = refreshed.find(
            (r) =>
              r.id !== currentId &&
              !r.generatedVoucherId &&
              (r.validationState === 'RED' || r.validationState === 'YELLOW'),
          );
          if (nextIssue) {
            setEditRow(nextIssue);
          } else {
            setEditRow(null);
            toast.success('All remaining RED/YELLOW issues resolved!');
          }
        }}
      />

      <GstFixPreviewDialog
        open={gstFixOpen}
        onOpenChange={(o) => {
          setGstFixOpen(o);
          if (!o) setGstFixRowIds(null);
        }}
        companyId={activeCompanyId}
        batchId={batchId}
        importType={batch?.importType || 'SALES_REGISTER'}
        filterRowIds={gstFixRowIds}
        onApplied={handleGstFixApplied}
      />

      <MathFixPreviewDialog
        open={!!mathFixRow}
        onOpenChange={(o) => !o && setMathFixRow(null)}
        companyId={activeCompanyId}
        batchId={batchId}
        row={mathFixRow}
        onApplied={async () => {
          await loadBatchDetails();
          toast.success('Updated invoice total from taxable + tax.');
        }}
      />

      <CreateMissingLedgerDialog
        open={!!createLedgerRow}
        onOpenChange={(o) => !o && setCreateLedgerRow(null)}
        companyId={activeCompanyId}
        batchId={batchId}
        row={createLedgerRow}
        scope={batch?.importType || 'BANK_STATEMENT'}
        onDone={async (msg) => {
          const list = await apiClient.listLedgers(activeCompanyId);
          setLedgers((list || []).filter((l: any) => l.isActive !== false));
          await loadBatchDetails();
          toast.success(msg);
        }}
      />

      <BulkCreateLedgersDialog
        open={bulkLedgersOpen}
        onOpenChange={setBulkLedgersOpen}
        companyId={activeCompanyId}
        batchId={batchId}
        rows={selectedIds.size > 0 ? rows.filter((r) => selectedIds.has(r.id)) : rows}
        scope={batch?.importType || 'BANK_STATEMENT'}
        onDone={async (msg) => {
          const list = await apiClient.listLedgers(activeCompanyId);
          setLedgers((list || []).filter((l: any) => l.isActive !== false));
          setSelectedIds(new Set());
          await loadBatchDetails();
          toast.success(msg);
        }}
      />

      <CreateRuleDialog
        open={!!createRuleRow}
        onOpenChange={(o) => !o && setCreateRuleRow(null)}
        companyId={activeCompanyId}
        batchId={batchId}
        row={createRuleRow}
        scope={batch?.importType || 'BANK_STATEMENT'}
        ledgers={mappableLedgers}
        onDone={async (msg) => {
          await loadBatchDetails();
          toast.success(msg);
        }}
      />

      <BulkCreateRulesDialog
        open={bulkRulesOpen}
        onOpenChange={setBulkRulesOpen}
        companyId={activeCompanyId}
        batchId={batchId}
        rows={selectedIds.size > 0 ? rows.filter((r) => selectedIds.has(r.id)) : rows}
        scope={batch?.importType || 'BANK_STATEMENT'}
        ledgers={mappableLedgers}
        onDone={async (msg) => {
          setSelectedIds(new Set());
          await loadBatchDetails();
          toast.success(msg);
        }}
      />
    </div>
  );
}
