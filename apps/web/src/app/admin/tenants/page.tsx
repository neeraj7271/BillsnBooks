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
import { Search, ChevronLeft, ChevronRight, CreditCard } from 'lucide-react';
import { apiClient } from '@/lib/api-client';

const STATUS_BADGE: Record<string, 'success' | 'info' | 'warning' | 'danger' | 'neutral'> = {
  ACTIVE: 'success',
  TRIALING: 'info',
  GRACE: 'warning',
  EXPIRED: 'danger',
  CANCELLED: 'neutral',
};

export default function AdminTenantsPage() {
  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);

  const [editing, setEditing] = useState<any | null>(null);
  const [planCode, setPlanCode] = useState('STARTER');
  const [subStatus, setSubStatus] = useState<'TRIALING' | 'ACTIVE' | 'CANCELLED'>('ACTIVE');
  const [periodEnd, setPeriodEnd] = useState('');
  const [graceDays, setGraceDays] = useState('7');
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
      const res = await apiClient.adminListTenants({
        search: debouncedSearch || undefined,
        status: statusFilter !== 'ALL' ? statusFilter : undefined,
        page,
        pageSize: 25,
      });
      setItems(res?.items || []);
      setTotal(res?.total ?? 0);
      setTotalPages(res?.totalPages ?? 1);
    } catch (e: any) {
      toast.error(e?.message || 'Failed to load firms');
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, statusFilter, page]);

  useEffect(() => {
    load();
  }, [load]);

  const openManage = (tenant: any) => {
    setEditing(tenant);
    setPlanCode(tenant.planCode || 'STARTER');
    setSubStatus(
      tenant.status === 'ACTIVE' || tenant.status === 'CANCELLED' ? tenant.status : 'TRIALING',
    );
    setPeriodEnd(tenant.currentPeriodEnd ? tenant.currentPeriodEnd.slice(0, 10) : '');
    setGraceDays(String(tenant.graceDays ?? 7));
    setNotes(tenant.notes || '');
  };

  const handleSaveSubscription = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    try {
      await apiClient.adminUpdateTenantSubscription(editing.tenantId, {
        planCode,
        status: subStatus,
        ...(periodEnd ? { currentPeriodEnd: new Date(`${periodEnd}T23:59:59Z`).toISOString() } : {}),
        graceDays: Number(graceDays || 7),
        notes: notes.trim() || undefined,
      });
      toast.success(`Updated subscription for "${editing.tenantName}".`);
      setEditing(null);
      await load();
    } catch (err: any) {
      toast.error(err?.message || 'Could not update subscription');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-primary">Firms &amp; Subscriptions</h1>
          <p className="text-xs text-secondary mt-0.5">
            Manage all registered firms, usage counts, plan overrides, and trial extensions.
          </p>
        </div>
        <span className="text-xs font-mono text-muted">{total} firm(s)</span>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="h-3.5 w-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                size="sm"
                value={search}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)}
                placeholder="Search by firm name, slug, or user email…"
                className="pl-8"
              />
            </div>
            <div className="flex items-center gap-2">
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="h-8 rounded-md border border-default bg-surface px-2.5 text-xs text-primary"
              >
                <option value="ALL">All Statuses</option>
                <option value="ACTIVE">Active</option>
                <option value="TRIALING">Trialing</option>
                <option value="CANCELLED">Cancelled</option>
              </select>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-y border-subtle bg-surface-sunken text-secondary">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Firm &amp; Owner</th>
                  <th className="py-2.5 px-3 font-medium">Mode</th>
                  <th className="py-2.5 px-3 font-medium">Plan &amp; Cycle</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium">Period End</th>
                  <th className="py-2.5 px-3 font-medium text-right">Companies</th>
                  <th className="py-2.5 px-3 font-medium text-right">Users</th>
                  <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-muted">
                      Loading firms…
                    </td>
                  </tr>
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-muted">
                      No firms match your filter.
                    </td>
                  </tr>
                ) : (
                  items.map((t) => (
                    <tr key={t.tenantId} className="hover:bg-surface-sunken/30">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-primary">{t.tenantName}</div>
                        <div className="text-[11px] text-muted">
                          {t.ownerEmail || t.slug}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-secondary">
                        {t.practiceMode}
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-medium text-primary">{t.planCode}</div>
                        <div className="text-[10px] text-muted">{t.billingCycle}</div>
                      </td>
                      <td className="py-3 px-3">
                        <Badge variant={STATUS_BADGE[t.status] || 'neutral'}>{t.status}</Badge>
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-secondary">
                        {t.currentPeriodEnd ? t.currentPeriodEnd.slice(0, 10) : '—'}
                      </td>
                      <td className="py-3 px-3 text-right font-mono">{t.companyCount}</td>
                      <td className="py-3 px-3 text-right font-mono">{t.userCount}</td>
                      <td className="py-3 px-4 text-right">
                        <Button variant="outline" size="xs" onClick={() => openManage(t)}>
                          <CreditCard className="h-3.5 w-3.5 mr-1" />
                          Manage Plan
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between px-4 py-3 border-t border-subtle text-xs text-secondary">
              <span>
                Page {page} of {totalPages}
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="outline"
                  size="xs"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="outline"
                  size="xs"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Manage Subscription — {editing?.tenantName}</DialogTitle>
            <DialogDescription>
              Override plan, extend trial/period end, or update billing status.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveSubscription} className="space-y-3 text-xs">
            <div>
              <label className="block font-medium text-secondary mb-1">Plan Code</label>
              <select
                value={planCode}
                onChange={(e) => setPlanCode(e.target.value)}
                className="w-full h-9 rounded-lg border border-default bg-surface px-2.5 text-xs text-primary"
              >
                <option value="STARTER">STARTER</option>
                <option value="GROWTH">GROWTH</option>
                <option value="CA_FIRM">CA_FIRM</option>
                <option value="ENTERPRISE">ENTERPRISE</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-secondary mb-1">Status</label>
                <select
                  value={subStatus}
                  onChange={(e) => setSubStatus(e.target.value as any)}
                  className="w-full h-9 rounded-lg border border-default bg-surface px-2.5 text-xs text-primary"
                >
                  <option value="TRIALING">TRIALING</option>
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="CANCELLED">CANCELLED</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-secondary mb-1">Grace Days</label>
                <Input
                  size="sm"
                  type="number"
                  value={graceDays}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setGraceDays(e.target.value)}
                />
              </div>
            </div>
            <div>
              <label className="block font-medium text-secondary mb-1">Period End Date</label>
              <Input
                size="sm"
                type="date"
                value={periodEnd}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPeriodEnd(e.target.value)}
              />
            </div>
            <div>
              <label className="block font-medium text-secondary mb-1">Admin Notes (Offline payment / comp)</label>
              <Input
                size="sm"
                value={notes}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNotes(e.target.value)}
                placeholder="e.g. Extended 30 days on request"
              />
            </div>
            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="sm" loading={saving}>
                Save Subscription
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
