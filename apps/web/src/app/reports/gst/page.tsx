'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DataTable,
  DateRangePicker,
  Input,
  LoadingState,
  MoneyText,
  type ColumnDef,
  toast,
} from '@platform/ui';
import {
  RefreshCw,
  ShieldCheck,
  FileText,
  Download,
  AlertTriangle,
  Search,
} from 'lucide-react';
import { BackButton } from '@/components/back-button';
import { apiClient } from '@/lib/api-client';
import { useCompany } from '@/lib/company-context';

type Gstr1Section = 'b2b' | 'b2c' | 'notes' | 'hsn' | 'docs' | 'uncertain';

function GstReportsContent() {
  const searchParams = useSearchParams();
  const { activeCompanyId } = useCompany();
  const initialTab = searchParams.get('tab') === 'gstr3b' ? 'gstr3b' : 'gstr1';

  const [activeTab, setActiveTab] = useState<'gstr1' | 'gstr3b'>(initialTab);
  const [gstr1Section, setGstr1Section] = useState<Gstr1Section>('b2b');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(10);

  const [fromDate, setFromDate] = useState<string>(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const [toDate, setToDate] = useState<string>(() => new Date().toISOString().split('T')[0]!);
  const [loading, setLoading] = useState<boolean>(true);
  const [exportingJson, setExportingJson] = useState<boolean>(false);
  const [gstr1, setGstr1] = useState<any>(null);
  const [gstr3b, setGstr3b] = useState<any>(null);

  const loadData = async () => {
    if (!activeCompanyId) return;
    setLoading(true);
    try {
      const [r1, r3b] = await Promise.all([
        apiClient.getGstr1Report(activeCompanyId, fromDate, toDate),
        apiClient.getGstr3bReport(activeCompanyId, fromDate, toDate),
      ]);
      setGstr1(r1);
      setGstr3b(r3b);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to load GST reports');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [activeCompanyId, fromDate, toDate]);

  const handleSelectSection = (sec: Gstr1Section) => {
    setGstr1Section(sec);
    setPage(1);
    setSearchTerm('');
  };

  const handleDownloadJson = async () => {
    if (!activeCompanyId) return;
    setExportingJson(true);
    try {
      const filename = await apiClient.downloadGstr1Json(activeCompanyId, fromDate, toDate);
      toast.success(`Exported ${filename} for GST Portal upload.`);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to export GSTR-1 JSON');
    } finally {
      setExportingJson(false);
    }
  };

  const q = searchTerm.trim().toLowerCase();

  const b2bRows = useMemo(() => {
    const rows = gstr1?.tables?.b2b || [];
    if (!q) return rows;
    return rows.filter(
      (r: any) =>
        r.invoiceNumber?.toLowerCase().includes(q) ||
        r.partyName?.toLowerCase().includes(q) ||
        r.gstin?.toLowerCase().includes(q),
    );
  }, [gstr1, q]);

  const b2cRows = useMemo(() => {
    const b2cl = (gstr1?.tables?.b2cl || []).map((r: any) => ({ ...r, bucket: 'B2CL (> ₹1L)' }));
    const b2cs = (gstr1?.tables?.b2cs || []).map((r: any) => ({ ...r, bucket: 'B2CS (Small)' }));
    const all = [...b2cl, ...b2cs];
    if (!q) return all;
    return all.filter(
      (r: any) =>
        r.invoiceNumber?.toLowerCase().includes(q) ||
        r.partyName?.toLowerCase().includes(q) ||
        String(r.posStateCode || '').includes(q),
    );
  }, [gstr1, q]);

  const noteRows = useMemo(() => {
    const all = [...(gstr1?.tables?.cdnr || []), ...(gstr1?.tables?.cdnur || [])];
    if (!q) return all;
    return all.filter(
      (r: any) =>
        r.noteNumber?.toLowerCase().includes(q) ||
        r.originalNumber?.toLowerCase().includes(q) ||
        r.partyName?.toLowerCase().includes(q) ||
        r.gstin?.toLowerCase().includes(q),
    );
  }, [gstr1, q]);

  const hsnRows = useMemo(() => {
    const all = [
      ...(gstr1?.tables?.hsnB2b || []).map((x: any) => ({ ...x, tab: 'B2B' })),
      ...(gstr1?.tables?.hsnB2c || []).map((x: any) => ({ ...x, tab: 'B2C' })),
    ];
    if (!q) return all;
    return all.filter(
      (r: any) =>
        r.hsnSacCode?.toLowerCase().includes(q) || r.description?.toLowerCase().includes(q),
    );
  }, [gstr1, q]);

  const docRows = useMemo(() => gstr1?.tables?.docIssue || [], [gstr1]);
  const uncertainRows = useMemo(() => gstr1?.tables?.uncertain || [], [gstr1]);

  // Column definitions
  const b2bColumns: ColumnDef<any>[] = [
    {
      key: 'invoiceNumber',
      header: 'Invoice #',
      width: '130px',
      cell: (r) => <span className="font-mono font-semibold text-xs text-primary">{r.invoiceNumber}</span>,
    },
    { key: 'invoiceDate', header: 'Date', width: '105px', cell: (r) => <span className="text-xs">{r.invoiceDate}</span> },
    {
      key: 'partyName',
      header: 'Recipient & GSTIN',
      cell: (r) => (
        <div>
          <div className="font-medium text-xs text-primary">{r.partyName}</div>
          <div className="font-mono text-[10px] text-muted">{r.gstin}</div>
        </div>
      ),
    },
    { key: 'posStateCode', header: 'PoS', width: '70px', cell: (r) => <span className="font-mono text-xs">{r.posStateCode}</span> },
    { key: 'taxableValue', header: 'Taxable', align: 'right', cell: (r) => <MoneyText amount={r.taxableValue} className="font-mono text-xs" /> },
    { key: 'igst', header: 'IGST', align: 'right', cell: (r) => <MoneyText amount={r.igst} className="font-mono text-xs" /> },
    { key: 'cgst', header: 'CGST', align: 'right', cell: (r) => <MoneyText amount={r.cgst} className="font-mono text-xs" /> },
    { key: 'sgst', header: 'SGST', align: 'right', cell: (r) => <MoneyText amount={r.sgst} className="font-mono text-xs" /> },
    { key: 'invoiceValue', header: 'Total', align: 'right', cell: (r) => <MoneyText amount={r.invoiceValue} className="font-mono font-bold text-xs" /> },
  ];

  const b2cColumns: ColumnDef<any>[] = [
    {
      key: 'bucket',
      header: 'Table',
      width: '130px',
      cell: (r) => (
        <Badge variant={r.bucket.startsWith('B2CL') ? 'warning' : 'neutral'} size="xs">
          {r.bucket}
        </Badge>
      ),
    },
    {
      key: 'doc',
      header: 'Invoice / PoS',
      cell: (r) =>
        r.invoiceNumber ? (
          <div>
            <div className="font-mono font-semibold text-xs">{r.invoiceNumber}</div>
            <div className="text-[11px] text-muted">{r.partyName} • State {r.posStateCode}</div>
          </div>
        ) : (
          <span className="font-mono text-xs">State {r.posStateCode} ({r.supplyType})</span>
        ),
    },
    {
      key: 'rate',
      header: 'Rate',
      align: 'right',
      width: '80px',
      cell: (r) => <span className="font-mono text-xs">{r.gstRatePercent !== undefined ? `${r.gstRatePercent}%` : '—'}</span>,
    },
    { key: 'taxableValue', header: 'Taxable', align: 'right', cell: (r) => <MoneyText amount={r.taxableValue} className="font-mono text-xs" /> },
    { key: 'totalTax', header: 'Total Tax', align: 'right', cell: (r) => <MoneyText amount={r.totalTax} className="font-mono font-bold text-xs" /> },
    { key: 'invoiceValue', header: 'Gross Value', align: 'right', cell: (r) => <MoneyText amount={r.invoiceValue ?? r.totalValue ?? 0} className="font-mono text-xs" /> },
  ];

  const noteColumns: ColumnDef<any>[] = [
    { key: 'noteNumber', header: 'Note #', width: '125px', cell: (r) => <span className="font-mono font-semibold text-xs">{r.noteNumber}</span> },
    { key: 'noteDate', header: 'Date', width: '105px', cell: (r) => <span className="text-xs">{r.noteDate}</span> },
    { key: 'originalNumber', header: 'Original Doc', width: '125px', cell: (r) => <span className="font-mono text-xs">{r.originalNumber}</span> },
    { key: 'reason', header: 'Sec 34 Reason', cell: (r) => <span className="text-xs">{r.reason}</span> },
    {
      key: 'partyName',
      header: 'Party / GSTIN',
      cell: (r) => (
        <div>
          <div className="text-xs font-medium">{r.partyName}</div>
          {r.gstin && <div className="font-mono text-[10px] text-muted">{r.gstin}</div>}
        </div>
      ),
    },
    { key: 'taxableValue', header: 'Taxable', align: 'right', cell: (r) => <MoneyText amount={r.taxableValue} className="font-mono text-xs" /> },
    { key: 'totalTax', header: 'Tax', align: 'right', cell: (r) => <MoneyText amount={r.totalTax} className="font-mono text-xs" /> },
    { key: 'noteValue', header: 'Note Value', align: 'right', cell: (r) => <MoneyText amount={r.noteValue} className="font-mono font-bold text-xs" /> },
  ];

  const hsnColumns: ColumnDef<any>[] = [
    {
      key: 'tab',
      header: 'Tab',
      width: '80px',
      cell: (r) => <Badge variant={r.tab === 'B2B' ? 'brand' : 'neutral'} size="xs">{r.tab}</Badge>,
    },
    { key: 'hsnSacCode', header: 'HSN / SAC', width: '120px', cell: (r) => <span className="font-mono font-semibold text-xs">{r.hsnSacCode}</span> },
    { key: 'description', header: 'Description', cell: (r) => <span className="text-xs text-primary">{r.description}</span> },
    { key: 'gstRatePercent', header: 'Rate', align: 'right', width: '75px', cell: (r) => <span className="font-mono text-xs">{r.gstRatePercent}%</span> },
    { key: 'quantity', header: 'Qty', align: 'right', width: '100px', cell: (r) => <span className="font-mono text-xs">{r.quantity} {r.uom}</span> },
    { key: 'taxableValue', header: 'Taxable', align: 'right', cell: (r) => <MoneyText amount={r.taxableValue} className="font-mono text-xs" /> },
    { key: 'totalTax', header: 'Total Tax', align: 'right', cell: (r) => <MoneyText amount={r.totalTax} className="font-mono font-bold text-xs" /> },
  ];

  const docColumns: ColumnDef<any>[] = [
    { key: 'label', header: 'Nature of Document', cell: (r) => <span className="text-xs font-medium text-primary">{r.label}</span> },
    { key: 'from', header: 'Sr. No. From', width: '150px', cell: (r) => <span className="font-mono text-xs">{r.from}</span> },
    { key: 'to', header: 'Sr. No. To', width: '150px', cell: (r) => <span className="font-mono text-xs">{r.to}</span> },
    { key: 'totnum', header: 'Total', align: 'right', width: '90px', cell: (r) => <span className="font-mono text-xs">{r.totnum}</span> },
    { key: 'cancel', header: 'Cancelled', align: 'right', width: '90px', cell: (r) => <span className="font-mono text-xs text-status-danger-text">{r.cancel}</span> },
    { key: 'netIssue', header: 'Net Issued', align: 'right', width: '100px', cell: (r) => <span className="font-mono font-bold text-xs">{r.netIssue}</span> },
  ];

  const uncertainColumns: ColumnDef<any>[] = [
    {
      key: 'invoiceNumber',
      header: 'Document #',
      width: '130px',
      cell: (r) => (
        <Link href={`/invoices/${r.invoiceId}`} className="font-mono font-semibold text-xs text-brand-text hover:underline">
          {r.invoiceNumber}
        </Link>
      ),
    },
    { key: 'invoiceDate', header: 'Date', width: '105px', cell: (r) => <span className="text-xs">{r.invoiceDate}</span> },
    { key: 'partyName', header: 'Party', cell: (r) => <span className="text-xs">{r.partyName}</span> },
    { key: 'reason', header: 'Mismatch / Exception Reason', cell: (r) => <span className="text-xs text-status-warning-text font-medium">{r.reason}</span> },
    { key: 'totalAmount', header: 'Amount', align: 'right', cell: (r) => <MoneyText amount={r.totalAmount} className="font-mono text-xs" /> },
  ];

  const TaxRow = ({
    label,
    code,
    data,
    highlight = false,
  }: {
    label: string;
    code?: string;
    data: any;
    highlight?: boolean;
  }) => (
    <tr className={`border-b border-subtle text-xs ${highlight ? 'bg-surface-sunken font-bold' : ''}`}>
      <td className="py-2.5 px-3 text-primary">
        {code && <span className="font-mono text-[11px] text-muted mr-2">{code}</span>}
        {label}
      </td>
      <td className="py-2.5 px-3 text-right font-mono"><MoneyText amount={data?.taxableValue || 0} /></td>
      <td className="py-2.5 px-3 text-right font-mono"><MoneyText amount={data?.igst || 0} /></td>
      <td className="py-2.5 px-3 text-right font-mono"><MoneyText amount={data?.cgst || 0} /></td>
      <td className="py-2.5 px-3 text-right font-mono"><MoneyText amount={data?.sgst || 0} /></td>
      <td className="py-2.5 px-3 text-right font-mono"><MoneyText amount={data?.cess || 0} /></td>
      <td className="py-2.5 px-3 text-right font-mono font-bold"><MoneyText amount={data?.totalTax || 0} /></td>
    </tr>
  );

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
        <div>
          <BackButton variant="link" fallbackUrl="/reports" label="Back to reports" />
          <div className="flex items-center gap-2 mt-1">
            <h1 className="text-2xl font-black tracking-tight text-primary">
              Statutory GST Returns
            </h1>
            <Badge variant="brand" size="sm">GSTR-1 &amp; GSTR-3B</Badge>
          </div>
          <p className="mt-1 text-sm text-secondary">
            CBIC-aligned outward supplies, Table 12 HSN, Table 13 Documents Issued, GSTN JSON export, and GSTR-3B ITC summary.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <DateRangePicker
            from={fromDate}
            to={toDate}
            onChange={(range) => {
              setFromDate(range.from);
              setToDate(range.to);
              setPage(1);
            }}
          />
          <Button
            variant="outline"
            size="sm"
            onClick={loadData}
            loading={loading}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            className="whitespace-nowrap"
          >
            Refresh
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={handleDownloadJson}
            loading={exportingJson}
            leftIcon={<Download className="h-3.5 w-3.5" />}
            className="whitespace-nowrap"
          >
            Download GSTR-1 JSON
          </Button>
        </div>
      </div>

      {/* Primary Return Switcher */}
      <div className="flex items-center gap-1.5 p-1 bg-surface-sunken rounded-xl w-fit">
        <button
          type="button"
          onClick={() => setActiveTab('gstr1')}
          className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
            activeTab === 'gstr1' ? 'bg-brand text-inverse shadow-xs' : 'text-secondary hover:text-primary'
          }`}
        >
          <FileText className="h-3.5 w-3.5" /> Form GSTR-1 (Outward Supplies)
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('gstr3b')}
          className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
            activeTab === 'gstr3b' ? 'bg-brand text-inverse shadow-xs' : 'text-secondary hover:text-primary'
          }`}
        >
          <ShieldCheck className="h-3.5 w-3.5" /> Form GSTR-3B (Tax &amp; ITC Summary)
        </button>
      </div>

      {loading ? (
        <LoadingState variant="cards" rows={5} />
      ) : activeTab === 'gstr1' && gstr1 ? (
        <div className="space-y-4">
          {/* KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <Card><CardContent className="p-3.5"><div className="text-[11px] text-muted">Table 4 (B2B)</div><div className="text-lg font-black text-primary mt-0.5">{gstr1.summary.b2bCount}</div></CardContent></Card>
            <Card><CardContent className="p-3.5"><div className="text-[11px] text-muted">Table 5 (B2CL &gt; ₹1L)</div><div className="text-lg font-black text-primary mt-0.5">{gstr1.summary.b2clCount}</div></CardContent></Card>
            <Card><CardContent className="p-3.5"><div className="text-[11px] text-muted">Table 7 (B2CS Buckets)</div><div className="text-lg font-black text-primary mt-0.5">{gstr1.summary.b2csCount}</div></CardContent></Card>
            <Card><CardContent className="p-3.5"><div className="text-[11px] text-muted">Table 9B (CDNR/CDNUR)</div><div className="text-lg font-black text-primary mt-0.5">{gstr1.summary.cdnrCount + gstr1.summary.cdnurCount}</div></CardContent></Card>
            <Card><CardContent className="p-3.5"><div className="text-[11px] text-muted">Net Outward Tax</div><div className="text-lg font-black text-brand-text mt-0.5 font-mono"><MoneyText amount={gstr1.summary.netOutward?.totalTax || 0} /></div></CardContent></Card>
          </div>

          {/* Section Sub-Tabs + Search Toolbar */}
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-surface-sunken rounded-xl overflow-x-auto">
              {[
                { id: 'b2b' as const, label: `Table 4: B2B (${b2bRows.length})` },
                { id: 'b2c' as const, label: `Table 5 & 7: B2C (${b2cRows.length})` },
                { id: 'notes' as const, label: `Table 9B: Notes (${noteRows.length})` },
                { id: 'hsn' as const, label: `Table 12: HSN (${hsnRows.length})` },
                { id: 'docs' as const, label: `Table 13: Docs (${docRows.length})` },
                ...(uncertainRows.length > 0
                  ? [{ id: 'uncertain' as const, label: `Uncertain (${uncertainRows.length})` }]
                  : []),
              ].map((sec) => (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => handleSelectSection(sec.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap flex items-center gap-1.5 ${
                    gstr1Section === sec.id
                      ? sec.id === 'uncertain'
                        ? 'bg-status-warning text-inverse shadow-xs'
                        : 'bg-surface text-primary shadow-xs'
                      : sec.id === 'uncertain'
                        ? 'text-status-warning-text hover:text-primary'
                        : 'text-secondary hover:text-primary'
                  }`}
                >
                  {sec.id === 'uncertain' && <AlertTriangle className="h-3.5 w-3.5" />}
                  {sec.label}
                </button>
              ))}
            </div>

            {gstr1Section !== 'docs' && gstr1Section !== 'uncertain' && (
              <div className="w-full md:w-64 shrink-0">
                <Input
                  size="sm"
                  placeholder="Filter by invoice, party, GSTIN, HSN..."
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    setPage(1);
                  }}
                  leftAddon={<Search className="h-3.5 w-3.5" />}
                />
              </div>
            )}
          </div>

          {/* Paginated Section Table */}
          {gstr1Section === 'b2b' && (
            <DataTable
              density="compact"
              columns={b2bColumns}
              data={b2bRows}
              page={page}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
              emptyTitle="No B2B invoices in this period"
              emptyDescription="Issued tax invoices to registered GSTIN recipients appear here."
            />
          )}

          {gstr1Section === 'b2c' && (
            <DataTable
              density="compact"
              columns={b2cColumns}
              data={b2cRows}
              page={page}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
              emptyTitle="No B2C supplies in this period"
              emptyDescription="Unregistered consumer invoices (B2CL > ₹1L and consolidated B2CS) appear here."
            />
          )}

          {gstr1Section === 'notes' && (
            <DataTable
              density="compact"
              columns={noteColumns}
              data={noteRows}
              page={page}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
              emptyTitle="No Credit / Debit Notes in CDNR/CDNUR"
              emptyDescription="Section 34 Credit Notes against registered or B2CL supplies appear here."
            />
          )}

          {gstr1Section === 'hsn' && (
            <DataTable
              density="compact"
              columns={hsnColumns}
              data={hsnRows}
              page={page}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
              emptyTitle="No HSN/SAC items in this period"
              emptyDescription="HSN/SAC summary split by B2B and B2C supplies appears here."
            />
          )}

          {gstr1Section === 'docs' && (
            <DataTable
              density="compact"
              columns={docColumns}
              data={docRows}
              page={page}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
              emptyTitle="No documents issued in this period"
              emptyDescription="Serial number ranges and cancellation counts appear here."
            />
          )}

          {gstr1Section === 'uncertain' && (
            <DataTable
              density="compact"
              columns={uncertainColumns}
              data={uncertainRows}
              page={page}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
              emptyTitle="No uncertain transactions"
              emptyDescription="All outward documents passed GST validation."
            />
          )}
        </div>
      ) : gstr3b ? (
        <div className="space-y-4">
          <Card>
            <CardHeader className="py-3 px-4 border-b border-subtle">
              <CardTitle className="text-sm font-bold">Table 3.1 — Outward Supplies &amp; Inward Supplies Liable to Reverse Charge</CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-surface-sunken border-b border-subtle text-[11px] uppercase text-muted">
                    <th className="py-2 px-3">Nature of Supplies</th>
                    <th className="py-2 px-3 text-right">Taxable Value</th>
                    <th className="py-2 px-3 text-right">IGST</th>
                    <th className="py-2 px-3 text-right">CGST</th>
                    <th className="py-2 px-3 text-right">SGST</th>
                    <th className="py-2 px-3 text-right">Cess</th>
                    <th className="py-2 px-3 text-right">Total Tax</th>
                  </tr>
                </thead>
                <tbody>
                  <TaxRow code="3.1(a)" label="Outward taxable supplies (other than zero rated, nil rated & exempted)" data={gstr3b.table31.outwardTaxable} />
                  <TaxRow code="3.1(b)" label="Outward taxable supplies (zero rated)" data={gstr3b.table31.outwardZeroRated} />
                  <TaxRow code="3.1(c)" label="Other outward supplies (Nil rated, exempted)" data={gstr3b.table31.outwardNilExempt} />
                  <TaxRow code="3.1(d)" label="Inward supplies (liable to reverse charge)" data={gstr3b.table31.inwardRcm} />
                  <TaxRow code="3.1(e)" label="Non-GST outward supplies" data={gstr3b.table31.outwardNonGst} />
                </tbody>
              </table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="py-3 px-4 border-b border-subtle">
              <CardTitle className="text-sm font-bold">Table 4 — Eligible Input Tax Credit (ITC)</CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-surface-sunken border-b border-subtle text-[11px] uppercase text-muted">
                    <th className="py-2 px-3">Details</th>
                    <th className="py-2 px-3 text-right">Taxable</th>
                    <th className="py-2 px-3 text-right">IGST</th>
                    <th className="py-2 px-3 text-right">CGST</th>
                    <th className="py-2 px-3 text-right">SGST</th>
                    <th className="py-2 px-3 text-right">Cess</th>
                    <th className="py-2 px-3 text-right">Total ITC</th>
                  </tr>
                </thead>
                <tbody>
                  <TaxRow code="4(A)(3)" label="Inward supplies liable to reverse charge (RCM ITC)" data={gstr3b.table4.rcmItc} />
                  <TaxRow code="4(A)(5)" label="All other ITC (Purchase Bills & Registers net of Debit Notes)" data={gstr3b.table4.allOtherItc} />
                  <TaxRow code="4(C)" label="Net ITC Available" data={gstr3b.table4.netItc} highlight />
                </tbody>
              </table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="py-3 px-4 border-b border-subtle">
              <CardTitle className="text-sm font-bold">Net GST Liability Summary (Before Cash / Credit Ledger Set-off Rules)</CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-surface-sunken border-b border-subtle text-[11px] uppercase text-muted">
                    <th className="py-2 px-3">Summary Line</th>
                    <th className="py-2 px-3 text-right">Taxable</th>
                    <th className="py-2 px-3 text-right">IGST</th>
                    <th className="py-2 px-3 text-right">CGST</th>
                    <th className="py-2 px-3 text-right">SGST</th>
                    <th className="py-2 px-3 text-right">Cess</th>
                    <th className="py-2 px-3 text-right">Total</th>
                  </tr>
                </thead>
                <tbody>
                  <TaxRow label="Total Output Tax Liability (3.1a + 3.1b)" data={gstr3b.netPayable.outputTax} />
                  <TaxRow label="Less: Net Eligible ITC (4C)" data={gstr3b.netPayable.eligibleItc} />
                  <TaxRow label="RCM Tax Payable in Cash (3.1d)" data={gstr3b.netPayable.rcmCashLiability} />
                  <TaxRow label="Net Tax Payable After ITC" data={gstr3b.netPayable.netPayableAfterItc} highlight />
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      ) : null}
    </div>
  );
}

export default function GstReportsPage() {
  return (
    <Suspense fallback={<LoadingState variant="cards" rows={4} />}>
      <GstReportsContent />
    </Suspense>
  );
}
