'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Card,
  CardContent,
  CardHeader,
  Button,
  Input,
  Badge,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  toast,
} from '@platform/ui';
import { Search, Plus, ChevronLeft, ChevronRight, IndianRupee } from 'lucide-react';
import { superAdminApi } from '@/lib/super-admin-api';

const PAY_BADGE: Record<string, 'success' | 'info' | 'warning' | 'danger' | 'neutral'> = {
  PAID: 'success',
  CREATED: 'warning',
  FAILED: 'danger',
  EXPIRED: 'neutral',
};

function formatInr(paise: number) {
  return `₹${(Number(paise || 0) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

export default function SuperAdminPaymentsPage() {
  const [items, setItems] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>({});
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);

  const [showOffline, setShowOffline] = useState(false);
  const [clients, setClients] = useState<any[]>([]);
  const [plans, setPlans] = useState<any[]>([]);
  const [tenantId, setTenantId] = useState('');
  const [planCode, setPlanCode] = useState('BUSINESS');
  const [billingCycle, setBillingCycle] = useState<'MONTHLY' | 'YEARLY'>('YEARLY');
  const [amountInr, setAmountInr] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await superAdminApi.listPayments({
        search: debouncedSearch || undefined,
        status: statusFilter !== 'ALL' ? statusFilter : undefined,
        page,
        pageSize: 25,
      });
      setItems(res?.items || []);
      setSummary(res?.summary || {});
      setTotal(res?.total ?? 0);
      setTotalPages(res?.totalPages ?? 1);
    } catch (e: any) {
      toast.error(e?.message || 'Failed to load payments');
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, statusFilter, page]);

  useEffect(() => {
    load();
  }, [load]);

  const openOfflineModal = async () => {
    setShowOffline(true);
    try {
      const [cRes, pRes] = await Promise.all([
        superAdminApi.listClients({ page: 1, pageSize: 200 }),
        superAdminApi.listPlans(),
      ]);
      const cList = cRes?.items || [];
      const pList = pRes || [];
      setClients(cList);
      setPlans(pList);
      if (cList[0] && !tenantId) setTenantId(cList[0].tenantId);
      const selectedPlan = pList.find((p: any) => p.code === planCode) || pList[0];
      if (selectedPlan) {
        setPlanCode(selectedPlan.code);
        const paise =
          billingCycle === 'YEARLY' ? selectedPlan.priceYearlyPaise : selectedPlan.priceMonthlyPaise;
        setAmountInr(String(Math.round((paise || 0) / 100)));
      }
    } catch (e: any) {
      toast.error(e?.message || 'Failed to load clients/plans');
    }
  };

  const handleRecordOffline = async () => {
    if (!tenantId || !planCode || !reference.trim()) {
      toast.error('Client, plan, and payment reference are required');
      return;
    }
    setSaving(true);
    try {
      await superAdminApi.recordOfflinePayment({
        tenantId,
        planCode,
        billingCycle,
        amountPaise: Math.max(0, Math.round(Number(amountInr || 0) * 100)),
        reference: reference.trim(),
        notes: notes.trim() || undefined,
      });
      toast.success('Offline payment recorded & subscription extended');
      setShowOffline(false);
      setReference('');
      setNotes('');
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Failed to record offline payment');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-primary">Payments &amp; Invoices</h1>
          <p className="text-sm text-muted">
            Monitor client Cashfree orders, GST billing invoices, and record offline NEFT/UPI receipts.
          </p>
        </div>
        <Button onClick={openOfflineModal}>
          <Plus className="h-4 w-4 mr-1.5" />
          Record Offline Payment
        </Button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted font-medium">Total Revenue Collected</div>
            <div className="text-2xl font-bold text-primary mt-1">
              {formatInr(summary?.totalRevenuePaise ?? 0)}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted font-medium">Paid Orders</div>
            <div className="text-2xl font-bold text-status-success-text mt-1">{summary?.paidCount ?? 0}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted font-medium">Pending / Created</div>
            <div className="text-2xl font-bold text-status-warning-text mt-1">{summary?.pendingCount ?? 0}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted font-medium">Offline Receipts</div>
            <div className="text-2xl font-bold text-primary mt-1">{summary?.offlineCount ?? 0}</div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
            <div className="relative flex-1 max-w-sm">
              <Search className="h-4 w-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search order ID, client, email, or payment ID..."
                className="pl-9"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {['ALL', 'PAID', 'CREATED', 'FAILED', 'EXPIRED'].map((st) => (
                <Button
                  key={st}
                  size="sm"
                  variant={statusFilter === st ? 'primary' : 'outline'}
                  onClick={() => {
                    setStatusFilter(st);
                    setPage(1);
                  }}
                >
                  {st === 'ALL' ? 'All' : st}
                </Button>
              ))}
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-y border-border bg-surface-subtle text-left text-xs font-semibold text-muted uppercase">
              <tr>
                <th className="px-4 py-3">Order / Ref</th>
                <th className="px-4 py-3">Client</th>
                <th className="px-4 py-3">Plan &amp; Cycle</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Provider</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-muted">
                    Loading payments...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-muted">
                    No payment orders found yet.
                  </td>
                </tr>
              ) : (
                items.map((p) => (
                  <tr key={p.id} className="hover:bg-surface-hover">
                    <td className="px-4 py-3">
                      <div className="font-mono text-xs font-semibold text-primary">{p.orderId}</div>
                      {p.cfPaymentId && (
                        <div className="text-[11px] text-muted">Ref: {p.cfPaymentId}</div>
                      )}
                      {p.invoiceNumber && (
                        <div className="text-[11px] text-brand-text">Inv: {p.invoiceNumber}</div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-primary">{p.tenantName}</div>
                      <div className="text-xs text-muted">{p.customerEmail}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-secondary">
                      {p.planCode} · {p.billingCycle}
                    </td>
                    <td className="px-4 py-3 font-semibold text-primary">{formatInr(p.totalPaise)}</td>
                    <td className="px-4 py-3">
                      <Badge variant="neutral">{p.provider}</Badge>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={PAY_BADGE[p.status] || 'neutral'}>{p.status}</Badge>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted">
                      {new Date(p.paidAt || p.createdAt).toLocaleDateString('en-IN')}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>

          {totalPages > 1 && (
            <div className="flex items-center justify-between px-4 py-3 border-t border-border">
              <span className="text-xs text-muted">
                Page {page} of {totalPages} ({total} orders)
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={showOffline} onOpenChange={setShowOffline}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <IndianRupee className="h-4 w-4 text-brand-text" />
              Record Offline Payment
            </DialogTitle>
            <DialogDescription>
              Log a manual NEFT, UPI, or cheque payment and automatically activate/extend the client&apos;s subscription.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div>
              <label className="text-xs font-medium text-secondary">Client Firm</label>
              <select
                value={tenantId}
                onChange={(e) => setTenantId(e.target.value)}
                className="w-full h-9 rounded-md border border-border bg-surface px-3 text-sm text-primary"
              >
                {clients.map((c) => (
                  <option key={c.tenantId} value={c.tenantId}>
                    {c.tenantName} ({c.ownerEmail || c.slug})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-secondary">Plan</label>
                <select
                  value={planCode}
                  onChange={(e) => setPlanCode(e.target.value)}
                  className="w-full h-9 rounded-md border border-border bg-surface px-3 text-sm text-primary"
                >
                  {plans.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.name} ({p.code})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-secondary">Billing Cycle</label>
                <select
                  value={billingCycle}
                  onChange={(e) => setBillingCycle(e.target.value as any)}
                  className="w-full h-9 rounded-md border border-border bg-surface px-3 text-sm text-primary"
                >
                  <option value="MONTHLY">MONTHLY</option>
                  <option value="YEARLY">YEARLY</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-secondary">Amount Received (₹)</label>
                <Input type="number" value={amountInr} onChange={(e) => setAmountInr(e.target.value)} />
              </div>
              <div>
                <label className="text-xs font-medium text-secondary">Payment Reference (UTR / Cheque)</label>
                <Input
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder="UTR123456789"
                />
              </div>
            </div>
            <div>
              <label className="text-xs font-medium text-secondary">Notes</label>
              <Input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional internal note"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowOffline(false)}>
              Cancel
            </Button>
            <Button disabled={saving} onClick={handleRecordOffline}>
              {saving ? 'Recording...' : 'Record Payment & Activate'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
