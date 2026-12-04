'use client';
import { logger } from '@/lib/logger';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  Plus,
  Search,
  CheckCircle2,
  Clock,
  ExternalLink,
  Receipt,
  RefreshCw,
  Eye,
  Copy,
  Ban,
  Pencil,
  ArrowRightCircle,
  FileMinus,
  ShoppingCart,
} from 'lucide-react';
import {
  Button,
  Badge,
  Input,
  DataTable,
  MoneyText,
  DateText,
  Card,
  CardContent,
  ConfirmDialog,
  type ColumnDef,
  toast,
} from '@platform/ui';
import { apiClient } from '@/lib/api-client';
import { useCompany } from '@/lib/company-context';
import { useTablePagination } from '@/hooks/use-table-pagination';
import { RaiseNoteDialog } from '../invoices/raise-note-dialog';
import { ConvertToBillDialog } from './convert-to-bill-dialog';

interface PurchaseDoc {
  id: string;
  invoiceNumber: string;
  documentType?: string;
  invoiceDate: string;
  dueDate: string;
  party?: {
    id: string;
    name: string;
    gstin?: string;
  };
  subtotalAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalAmount: number;
  status: 'DRAFT' | 'ISSUED' | 'CANCELLED' | 'PAID';
}

const PURCHASE_DOC_TYPES = new Set(['PURCHASE_INVOICE', 'PURCHASE_ORDER', 'DEBIT_NOTE']);

export default function PurchasesPage() {
  const { activeCompanyId } = useCompany();
  const [docs, setDocs] = useState<PurchaseDoc[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [docTypeFilter, setDocTypeFilter] = useState<string>('ALL');
  const [convertingId, setConvertingId] = useState<string | null>(null);
  const [convertDialogOpen, setConvertDialogOpen] = useState(false);
  const [cancellingDoc, setCancellingDoc] = useState<PurchaseDoc | null>(null);
  const [cancelOpen, setCancelOpen] = useState<boolean>(false);
  const [noteDialogOpen, setNoteDialogOpen] = useState<boolean>(false);
  const [searchTerm, setSearchTerm] = useState<string>('');

  const { page, pageSize, setPage, setPageSize } = useTablePagination({
    storageKey: 'purchases',
    defaultPageSize: 25,
  });

  useEffect(() => {
    loadPurchases();
  }, [statusFilter, activeCompanyId]);

  const loadPurchases = async () => {
    setLoading(true);
    try {
      const params: Record<string, string> = {};
      if (statusFilter !== 'ALL') params.status = statusFilter;
      const data = await apiClient.listInvoices(activeCompanyId, params);
      setDocs((data || []).filter((d: PurchaseDoc) => PURCHASE_DOC_TYPES.has(d.documentType || '')));
    } catch (err: unknown) {
      logger.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleOpenConvertModal = (docId: string) => {
    setConvertingId(docId);
    setConvertDialogOpen(true);
  };

  const handleConfirmCancel = async (reason?: string) => {
    if (!cancellingDoc) return;
    try {
      await apiClient.cancelInvoice(
        activeCompanyId,
        cancellingDoc.id,
        reason || 'Cancelled by authorized user',
      );
      toast.success(`Document #${cancellingDoc.invoiceNumber} cancelled.`);
      setCancelOpen(false);
      setCancellingDoc(null);
      await loadPurchases();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to cancel document');
    }
  };

  const filteredDocs = docs.filter((doc) => {
    if (docTypeFilter !== 'ALL' && doc.documentType !== docTypeFilter) return false;
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase();
    return (
      doc.invoiceNumber.toLowerCase().includes(term) ||
      doc.party?.name?.toLowerCase().includes(term) ||
      doc.party?.gstin?.toLowerCase().includes(term)
    );
  });

  const totalBilled = docs
    .filter((d) => d.documentType === 'PURCHASE_INVOICE' && d.status !== 'CANCELLED')
    .reduce((sum, d) => sum + (Number(d.totalAmount) || 0), 0);
  const issuedBillsCount = docs.filter(
    (d) => d.documentType === 'PURCHASE_INVOICE' && d.status === 'ISSUED',
  ).length;
  const openPoCount = docs.filter(
    (d) => d.documentType === 'PURCHASE_ORDER' && d.status !== 'CANCELLED',
  ).length;

  const columns: ColumnDef<PurchaseDoc>[] = [
    {
      key: 'invoiceNumber',
      header: 'Document #',
      width: '150px',
      cell: (doc) => (
        <div>
          <Link
            href={`/invoices/${doc.id}`}
            className="font-mono font-bold text-xs text-brand-text hover:underline inline-flex items-center gap-1"
          >
            {doc.invoiceNumber}
            <ExternalLink className="h-3 w-3 opacity-60" />
          </Link>
          <div className="mt-0.5">
            <Badge
              variant={
                doc.documentType === 'PURCHASE_ORDER'
                  ? 'warning'
                  : doc.documentType === 'DEBIT_NOTE'
                    ? 'danger'
                    : 'info'
              }
              size="xs"
            >
              {doc.documentType === 'PURCHASE_ORDER'
                ? 'Purchase Order'
                : doc.documentType === 'DEBIT_NOTE'
                  ? 'Debit Note'
                  : 'Purchase Bill'}
            </Badge>
          </div>
        </div>
      ),
    },
    {
      key: 'party',
      header: 'Vendor / Supplier',
      cell: (doc) => (
        <div>
          <div className="font-semibold text-xs text-primary">{doc.party?.name || '—'}</div>
          {doc.party?.gstin && (
            <div className="text-[11px] font-mono text-muted">{doc.party.gstin}</div>
          )}
        </div>
      ),
    },
    {
      key: 'invoiceDate',
      header: 'Date',
      width: '120px',
      cell: (doc) => <DateText date={doc.invoiceDate} className="text-xs text-secondary" />,
    },
    {
      key: 'totalAmount',
      header: 'Amount',
      align: 'right',
      width: '130px',
      cell: (doc) => <MoneyText amount={doc.totalAmount} className="font-mono font-bold text-xs" />,
    },
    {
      key: 'status',
      header: 'Status',
      width: '110px',
      cell: (doc) => (
        <Badge
          variant={
            doc.status === 'ISSUED' || doc.status === 'PAID'
              ? 'success'
              : doc.status === 'CANCELLED'
                ? 'danger'
                : 'warning'
          }
          size="xs"
          dot
        >
          {doc.status}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      width: '160px',
      cell: (doc) => (
        <div className="flex items-center justify-end gap-1.5">
          {doc.documentType === 'PURCHASE_ORDER' && doc.status !== 'CANCELLED' && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => handleOpenConvertModal(doc.id)}
              className="h-8 w-8 text-brand-text hover:bg-brand-subtle rounded-lg transition"
              title="Convert to Purchase Bill"
              aria-label="Convert to Purchase Bill"
            >
              <ArrowRightCircle className="h-4 w-4" />
            </Button>
          )}

          {doc.status === 'DRAFT' && (
            <Button
              variant="ghost"
              size="icon"
              asChild
              className="h-8 w-8 text-secondary hover:text-status-warning-text hover:bg-status-warning-subtle rounded-lg transition"
              title="Edit Draft"
            >
              <Link
                href={`/purchases/new?cloneFrom=${doc.id}&mode=edit`}
                aria-label="Edit Draft"
                className="flex items-center justify-center w-full h-full"
              >
                <Pencil className="h-4 w-4" />
              </Link>
            </Button>
          )}

          <Button
            variant="ghost"
            size="icon"
            asChild
            className="h-8 w-8 text-secondary hover:text-brand-text hover:bg-brand-subtle rounded-lg transition"
            title="View & Print"
          >
            <Link
              href={`/invoices/${doc.id}`}
              aria-label="View Details"
              className="flex items-center justify-center w-full h-full"
            >
              <Eye className="h-4 w-4" />
            </Link>
          </Button>

          <Button
            variant="ghost"
            size="icon"
            asChild
            className="h-8 w-8 text-secondary hover:text-brand-text hover:bg-brand-subtle rounded-lg transition"
            title="Duplicate"
          >
            <Link
              href={`/purchases/new?cloneFrom=${doc.id}`}
              aria-label="Duplicate"
              className="flex items-center justify-center w-full h-full"
            >
              <Copy className="h-4 w-4" />
            </Link>
          </Button>

          {doc.status === 'ISSUED' && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => {
                setCancellingDoc(doc);
                setCancelOpen(true);
              }}
              className="h-8 w-8 text-muted hover:text-status-danger-text hover:bg-status-danger-subtle rounded-lg transition"
              title="Cancel Document"
              aria-label="Cancel Document"
            >
              <Ban className="h-4 w-4" />
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-black tracking-tight text-primary">
              Purchase Bills &amp; Orders
            </h1>
            <Badge variant="brand" size="sm">Input GST / ITC</Badge>
          </div>
          <p className="mt-1 text-sm text-secondary">
            Record vendor purchase bills, raise purchase orders, and issue debit notes for purchase returns.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Button variant="outline" size="sm" onClick={loadPurchases} loading={loading} leftIcon={<RefreshCw className="h-3.5 w-3.5" />}>
            Refresh
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setNoteDialogOpen(true)}
            leftIcon={<FileMinus className="h-3.5 w-3.5" />}
          >
            Raise Debit Note
          </Button>
          <Button variant="outline" size="sm" asChild leftIcon={<ShoppingCart className="h-3.5 w-3.5" />}>
            <Link href="/purchases/new?docType=PURCHASE_ORDER">
              New Purchase Order
            </Link>
          </Button>
          <Button variant="primary" size="sm" asChild leftIcon={<Plus className="h-3.5 w-3.5" />}>
            <Link href="/purchases/new">
              New Purchase Bill
            </Link>
          </Button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-secondary">
              <span>Total Purchase Bills</span>
              <Receipt className="h-4 w-4 text-brand-text" />
            </div>
            <div className="mt-2 text-xl font-black text-primary">
              <MoneyText amount={totalBilled} />
            </div>
            <p className="mt-1 text-[11px] text-muted">{docs.length} purchase documents</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-secondary">
              <span>Posted Bills (ITC Booked)</span>
              <CheckCircle2 className="h-4 w-4 text-status-success-text" />
            </div>
            <div className="mt-2 text-xl font-black text-status-success-text">
              {issuedBillsCount}
            </div>
            <p className="mt-1 text-[11px] text-muted">Posted to Purchase &amp; Input GST ledgers</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-secondary">
              <span>Open Purchase Orders</span>
              <Clock className="h-4 w-4 text-status-warning-text" />
            </div>
            <div className="mt-2 text-xl font-black text-status-warning-text">
              {openPoCount}
            </div>
            <p className="mt-1 text-[11px] text-muted">Non-posting POs ready to convert to bill</p>
          </CardContent>
        </Card>
      </div>

      {/* Filter & Search */}
      <div className="flex flex-col sm:flex-row gap-3 items-center justify-between">
        <div className="flex flex-col sm:flex-row items-center gap-2 w-full sm:w-auto">
          <div className="w-full sm:w-72">
            <Input
              placeholder="Search bill #, PO #, or vendor..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              leftAddon={<Search className="h-3.5 w-3.5" />}
              size="sm"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-surface-sunken rounded-xl overflow-x-auto w-full sm:w-auto">
            {[
              { id: 'ALL', label: 'All' },
              { id: 'PURCHASE_INVOICE', label: 'Purchase Bills' },
              { id: 'PURCHASE_ORDER', label: 'Purchase Orders' },
              { id: 'DEBIT_NOTE', label: 'Debit Notes' },
            ].map((dt) => (
              <button
                key={dt.id}
                onClick={() => setDocTypeFilter(dt.id)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
                  docTypeFilter === dt.id
                    ? 'bg-brand text-inverse shadow-xs'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                {dt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5 p-1 bg-surface-sunken rounded-xl overflow-x-auto">
          {['ALL', 'ISSUED', 'CANCELLED', 'DRAFT'].map((st) => (
            <button
              key={st}
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
                statusFilter === st
                  ? 'bg-surface text-primary shadow-xs'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              {st === 'ALL' ? 'All Statuses' : st}
            </button>
          ))}
        </div>
      </div>

      <DataTable
        data={filteredDocs}
        columns={columns}
        loading={loading}
        emptyTitle="No purchase bills or orders yet"
        emptyDescription="Create your first Purchase Bill to book vendor payables and Input GST (ITC), or raise a Purchase Order."
        page={page}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
      />

      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title={cancellingDoc ? `Cancel Document #${cancellingDoc.invoiceNumber}` : 'Cancel Document'}
        description="Cancelling will mark this document as CANCELLED and reverse its General Ledger postings if posted. Enter a reason:"
        confirmLabel="Confirm Cancellation"
        tone="danger"
        promptPlaceholder="e.g. Duplicate vendor bill / Order cancelled"
        onConfirm={handleConfirmCancel}
      />

      <RaiseNoteDialog
        open={noteDialogOpen}
        onOpenChange={setNoteDialogOpen}
        defaultNoteType="DEBIT_NOTE"
        onSuccess={() => loadPurchases()}
      />

      <ConvertToBillDialog
        open={convertDialogOpen}
        onOpenChange={(o) => {
          setConvertDialogOpen(o);
          if (!o) setConvertingId(null);
        }}
        companyId={activeCompanyId}
        invoiceId={convertingId}
        onSuccess={() => loadPurchases()}
      />
    </div>
  );
}
