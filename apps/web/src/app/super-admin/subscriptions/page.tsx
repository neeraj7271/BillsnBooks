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
import { Search, CreditCard } from 'lucide-react';
import { superAdminApi } from '@/lib/super-admin-api';

const STATUS_BADGE: Record<string, 'success' | 'info' | 'warning' | 'danger' | 'neutral'> = {
  ACTIVE: 'success',
  TRIALING: 'info',
  GRACE: 'warning',
  EXPIRED: 'danger',
  CANCELLED: 'neutral',
};

export default function SuperAdminSubscriptionsPage() {
  const [items, setItems] = useState<any[]>([]);
  const [plans, setPlans] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);

  const [editing, setEditing] = useState<any | null>(null);
  const [planCode, setPlanCode] = useState('BUSINESS');
  const [subStatus, setSubStatus] = useState<'TRIALING' | 'ACTIVE' | 'CANCELLED'>('ACTIVE');
  const [periodEnd, setPeriodEnd] = useState('');
  const [graceDays, setGraceDays] = useState('7');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [clientsRes, plansRes] = await Promise.all([
        superAdminApi.listClients({
          search: debouncedSearch || undefined,
          status: statusFilter !== 'ALL' ? statusFilter : undefined,
          page: 1,
          pageSize: 100,
        }),
        superAdminApi.listPlans(),
      ]);
      setItems(clientsRes?.items || []);
      setPlans(plansRes || []);
    } catch (e: any) {
      toast.error(e?.message || 'Failed to load subscriptions');
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const openEdit = (c: any) => {
    setEditing(c);
    setPlanCode(c.planCode || 'BUSINESS');
    setSubStatus((c.status === 'TRIALING' || c.status === 'CANCELLED' ? c.status : 'ACTIVE') as any);
    setPeriodEnd(c.currentPeriodEnd ? new Date(c.currentPeriodEnd).toISOString().slice(0, 10) : '');
    setGraceDays(String(c.graceDays ?? 7));
    setNotes(c.notes || '');
  };

  const handleSave = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      await superAdminApi.updateClientSubscription(editing.tenantId, {
        planCode,
        status: subStatus,
        currentPeriodEnd: periodEnd ? new Date(`${periodEnd}T23:59:59Z`).toISOString() : undefined,
        graceDays: Number(graceDays || 7),
        notes: notes.trim() || undefined,
      });
      toast.success(`Subscription updated for ${editing.tenantName}`);
      setEditing(null);
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Failed to update subscription');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-primary">Subscriptions</h1>
        <p className="text-sm text-muted">
          Override client plans, billing periods, grace days, and trial/active status.
        </p>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
            <div className="relative flex-1 max-w-sm">
              <Search className="h-4 w-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search client firm or email..."
                className="pl-9"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {['ALL', 'ACTIVE', 'TRIALING', 'EXPIRED', 'CANCELLED'].map((st) => (
                <Button
                  key={st}
                  size="sm"
                  variant={statusFilter === st ? 'primary' : 'outline'}
                  onClick={() => setStatusFilter(st)}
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
                <th className="px-4 py-3">Client</th>
                <th className="px-4 py-3">Plan</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Period End</th>
                <th className="px-4 py-3">Grace</th>
                <th className="px-4 py-3">Notes</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-muted">
                    Loading subscriptions...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-muted">
                    No subscriptions found.
                  </td>
                </tr>
              ) : (
                items.map((c) => (
                  <tr key={c.tenantId} className="hover:bg-surface-hover">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-primary">{c.tenantName}</div>
                      <div className="text-xs text-muted">{c.ownerEmail || c.slug}</div>
                    </td>
                    <td className="px-4 py-3 font-medium text-primary">{c.planCode}</td>
                    <td className="px-4 py-3">
                      <Badge variant={STATUS_BADGE[c.status] || 'neutral'}>{c.status}</Badge>
                    </td>
                    <td className="px-4 py-3 text-xs text-secondary">
                      {c.currentPeriodEnd ? new Date(c.currentPeriodEnd).toLocaleDateString('en-IN') : '—'}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted">{c.graceDays ?? 7}d</td>
                    <td className="px-4 py-3 text-xs text-muted max-w-xs truncate">{c.notes || '—'}</td>
                    <td className="px-4 py-3 text-right">
                      <Button size="sm" variant="outline" onClick={() => openEdit(c)}>
                        <CreditCard className="h-3.5 w-3.5 mr-1" />
                        Override
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Dialog open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Subscription — {editing?.tenantName}</DialogTitle>
            <DialogDescription>
              Manually override plan, status, renewal date, or grace period.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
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
              <label className="text-xs font-medium text-secondary">Status</label>
              <select
                value={subStatus}
                onChange={(e) => setSubStatus(e.target.value as any)}
                className="w-full h-9 rounded-md border border-border bg-surface px-3 text-sm text-primary"
              >
                <option value="ACTIVE">ACTIVE</option>
                <option value="TRIALING">TRIALING</option>
                <option value="CANCELLED">CANCELLED</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-secondary">Period End</label>
                <Input type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} />
              </div>
              <div>
                <label className="text-xs font-medium text-secondary">Grace Days</label>
                <Input type="number" value={graceDays} onChange={(e) => setGraceDays(e.target.value)} />
              </div>
            </div>
            <div>
              <label className="text-xs font-medium text-secondary">Internal Notes</label>
              <Input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Goodwill extension / enterprise deal"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button disabled={saving} onClick={handleSave}>
              {saving ? 'Saving...' : 'Save Subscription'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
