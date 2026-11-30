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
} from 'lucide-react';
import { BackButton } from '@/components/back-button';
import { apiClient } from '@/lib/api-client';
import { useCompany } from '@/lib/company-context';
import { MissingMastersModal } from '@/app/imports/new/missing-masters-modal';
import { confirmDialog } from '@platform/ui';
import { GstFixPreviewDialog, InvoicePreviewDialog, RowEditorDialog } from './import-dialogs';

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
  const [gstFixOpen, setGstFixOpen] = useState(false);
  const [ledgers, setLedgers] = useState<any[]>([]);
  const [quickMapLedgerId, setQuickMapLedgerId] = useState('');
  const [postFailures, setPostFailures] = useState<{ rowIndex: number; error: string }[]>([]);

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
      setMessage({ type: 'success', text: `Excluded ${unresolvedIds.length} row(s). The remaining rows can be approved and posted.` });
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
      setMessage({ type: 'success', text: 'Bank account set and rows re-validated.' });
    } catch (err: unknown) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Could not set the bank account' });
    } finally {
      setProcessing(false);
    }
  };

  const handleAutoFixGst = () => setGstFixOpen(true);

  const handleGstFixApplied = async (fixedCount: number) => {
    await loadBatchDetails();
    setMessage({ type: 'success', text: `Changed the type of GST on ${fixedCount} row(s). Amounts and totals are unchanged.` });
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
      setMessage({ type: 'success', text: `Mapped ${yellowIds.length} unmatched row(s) to the selected ledger.` });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Bulk fix failed';
      setMessage({ type: 'error', text: `Bulk fix failed: ${msg}` });
    } finally {
      setProcessing(false);
    }
  };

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

          {counts.red > 0 && !isPosted && !isBank && (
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

      {/* Guided Resolution Banners */}
      {!isPosted && counts.red > 0 && (
        <div className="rounded-xl border border-subtle bg-status-danger-subtle/40 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs">
            <AlertTriangle className="h-4 w-4 text-status-danger-text shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-primary">
                {counts.red} row(s) are blocked by statutory or math errors.
              </span>{' '}
              <span className="text-secondary">
                Click <strong>Fix GST type</strong> to see and apply the CGST+SGST ↔ IGST corrections, or click <strong>Edit</strong> on any row below to fix fields inline.
              </span>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={handleAutoFixGst}
            loading={processing}
            leftIcon={<Sparkles className="h-3.5 w-3.5 text-status-info-text" />}
          >
            Fix GST type
          </Button>
        </div>
      )}

      {!isPosted && missingMastersCount > 0 && (
        <div className="rounded-xl border border-subtle bg-status-warning-subtle/40 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs">
            <Users className="h-4 w-4 text-status-warning-text shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-primary">
                {missingMastersCount} party/item master(s) aren&apos;t in your ledger yet.
              </span>{' '}
              <span className="text-secondary">
                Map or auto-create them in one click to turn YELLOW rows GREEN.
              </span>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={openMasterResolver}
            leftIcon={<Users className="h-3.5 w-3.5 text-brand-text" />}
          >
            Resolve Missing Masters ({missingMastersCount})
          </Button>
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
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <span className="text-[11px] font-semibold text-status-warning-text">Needs Mapping (YELLOW)</span>
            <div className="text-xl font-black text-status-warning-text mt-1">{counts.yellow + counts.blue}</div>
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
        <CardHeader className="py-3 px-4 flex flex-row items-center justify-between border-b border-subtle">
          <CardTitle className="text-sm">Line Exception Resolver</CardTitle>
          <div className="flex items-center gap-1 bg-surface-sunken p-1 rounded-xl text-xs">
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
        </CardHeader>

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
                onClick={openMasterResolver}
              >
                Open Master Resolver
              </Button>
            </div>
          </div>
        )}

        <CardContent className="p-0">
          <div className="overflow-x-auto max-h-[560px]">
            <table className="w-full text-left text-xs">
              <thead className="bg-surface-sunken border-b border-default font-semibold text-muted sticky top-0 z-10">
                <tr>
                  <th className="py-2.5 px-3">#</th>
                  <th className="py-2.5 px-3">Invoice &amp; Date</th>
                  <th className="py-2.5 px-3">Party &amp; GSTIN</th>
                  <th className="py-2.5 px-3 text-right">Taxable</th>
                  <th className="py-2.5 px-3 text-right">Total Amount</th>
                  <th className="py-2.5 px-3">Audit / Error Reasons</th>
                  <th className="py-2.5 px-3 text-center">State</th>
                  <th className="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle">
                {rows
                  .filter((r) => activeTab === 'ALL' || r.validationState === activeTab)
                  .map((row) => {
                    const reasons: string[] = Array.isArray(row.errorReasons) ? row.errorReasons : [];
                    return (
                      <React.Fragment key={row.id}>
                        <tr className="hover:bg-row-hover">
                          <td className="py-2.5 px-3 font-mono text-muted">{row.rowIndex}</td>
                          <td className="py-2.5 px-3">
                            <span className="font-bold text-primary">
                              {row.parsedData?.voucherNumber || 'Missing Inv No'}
                            </span>
                            <span className="block text-[11px] text-muted">{row.parsedData?.date || 'N/A'}</span>
                          </td>
                          <td className="py-2.5 px-3">
                            <span className="font-semibold text-primary">
                              {row.parsedData?.partyName || 'Unknown Party'}
                            </span>
                            <span className="block font-mono text-[10px] text-muted">
                              {row.parsedData?.partyGstin || 'No GSTIN'}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <MoneyText amount={row.parsedData?.taxableAmount || 0} />
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold">
                            <MoneyText amount={row.parsedData?.totalAmount || 0} />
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
                            <div className="flex justify-end gap-1">
                              <Button variant="ghost" size="xs" onClick={() => setPreviewRow(row)} leftIcon={<Eye className="h-3 w-3" />}>
                                View
                              </Button>
                              {!isPosted && !row.generatedVoucherId && batch?.status !== 'UPLOADED' && (
                                <Button variant="ghost" size="xs" onClick={() => setEditRow(row)} leftIcon={<Edit3 className="h-3 w-3" />}>
                                  Edit
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      </React.Fragment>
                    );
                  })}
              </tbody>
            </table>
          </div>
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
        onOpenChange={(o) => !o && setEditRow(null)}
        companyId={activeCompanyId}
        batchId={batchId}
        importType={batch?.importType || 'SALES_REGISTER'}
        row={editRow}
        onSaved={async () => {
          await loadBatchDetails();
          setMessage({ type: 'success', text: 'Row saved and re-validated.' });
        }}
      />

      <GstFixPreviewDialog open={gstFixOpen} onOpenChange={setGstFixOpen} companyId={activeCompanyId} batchId={batchId} importType={batch?.importType || 'SALES_REGISTER'} onApplied={handleGstFixApplied} />
    </div>
  );
}
