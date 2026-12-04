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
import { Search, ChevronLeft, ChevronRight, Sliders, Ban, CheckCircle2 } from 'lucide-react';
import { superAdminApi } from '@/lib/super-admin-api';

const STATUS_BADGE: Record<string, 'success' | 'info' | 'warning' | 'danger' | 'neutral'> = {
  ACTIVE: 'success',
  TRIALING: 'info',
  GRACE: 'warning',
  EXPIRED: 'danger',
  CANCELLED: 'neutral',
};

export default function SuperAdminClientsPage() {
  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);

  const [featureTarget, setFeatureTarget] = useState<any | null>(null);
  const [allFeatures, setAllFeatures] = useState<any[]>([]);
  const [clientDetail, setClientDetail] = useState<any | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [suspendTarget, setSuspendTarget] = useState<any | null>(null);
  const [suspendReason, setSuspendReason] = useState('');
  const [savingSuspend, setSavingSuspend] = useState(false);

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
      const res = await superAdminApi.listClients({
        search: debouncedSearch || undefined,
        status: statusFilter !== 'ALL' ? statusFilter : undefined,
        page,
        pageSize: 25,
      });
      setItems(res?.items || []);
      setTotal(res?.total ?? 0);
      setTotalPages(res?.totalPages ?? 1);
    } catch (e: any) {
      toast.error(e?.message || 'Failed to load clients');
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, statusFilter, page]);

  useEffect(() => {
    load();
  }, [load]);

  const openFeatures = async (client: any) => {
    setFeatureTarget(client);
    setLoadingDetail(true);
    try {
      const [features, detail] = await Promise.all([
        superAdminApi.listFeatures(),
        superAdminApi.getClientDetail(client.tenantId),
      ]);
      setAllFeatures(features || []);
      setClientDetail(detail);
    } catch (e: any) {
      toast.error(e?.message || 'Failed to load client features');
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleSetOverride = async (featureKey: string, enabled: boolean) => {
    if (!featureTarget) return;
    try {
      await superAdminApi.setClientFeature(featureTarget.tenantId, featureKey, enabled);
      const detail = await superAdminApi.getClientDetail(featureTarget.tenantId);
      setClientDetail(detail);
      toast.success(`Feature '${featureKey}' ${enabled ? 'enabled' : 'disabled'} for ${featureTarget.tenantName}`);
    } catch (e: any) {
      toast.error(e?.message || 'Failed to update feature override');
    }
  };

  const handleClearOverride = async (featureKey: string) => {
    if (!featureTarget) return;
    try {
      await superAdminApi.clearClientFeature(featureTarget.tenantId, featureKey);
      const detail = await superAdminApi.getClientDetail(featureTarget.tenantId);
      setClientDetail(detail);
      toast.success(`Reset '${featureKey}' to plan default`);
    } catch (e: any) {
      toast.error(e?.message || 'Failed to reset feature override');
    }
  };

  const handleToggleSuspend = async () => {
    if (!suspendTarget) return;
    setSavingSuspend(true);
    try {
      const next = !suspendTarget.isSuspended;
      await superAdminApi.suspendClient(suspendTarget.tenantId, next, next ? suspendReason : undefined);
      toast.success(next ? `${suspendTarget.tenantName} suspended` : `${suspendTarget.tenantName} reactivated`);
      setSuspendTarget(null);
      setSuspendReason('');
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Failed to update client status');
    } finally {
      setSavingSuspend(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-primary">Clients (Firms)</h1>
          <p className="text-sm text-muted">
            Manage client organizations, inspect usage, override features, and suspend or reactivate accounts.
          </p>
        </div>
        <div className="text-sm text-muted font-medium">{total} total clients</div>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
            <div className="relative flex-1 max-w-sm">
              <Search className="h-4 w-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search client name, slug, or email..."
                className="pl-9"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {['ALL', 'ACTIVE', 'TRIALING', 'EXPIRED', 'CANCELLED'].map((st) => (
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
                <th className="px-4 py-3">Client Firm</th>
                <th className="px-4 py-3">Plan</th>
                <th className="px-4 py-3">Subscription</th>
                <th className="px-4 py-3">Usage</th>
                <th className="px-4 py-3">Renewal</th>
                <th className="px-4 py-3 text-right">Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-muted">
                    Loading clients...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-muted">
                    No clients match your search.
                  </td>
                </tr>
              ) : (
                items.map((c) => (
                  <tr key={c.tenantId} className="hover:bg-surface-hover">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-primary">{c.tenantName}</span>
                        {c.isSuspended && <Badge variant="danger">SUSPENDED</Badge>}
                      </div>
                      <div className="text-xs text-muted">{c.ownerEmail || c.slug}</div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-medium text-primary">{c.planCode}</span>
                      {c.billingCycle && (
                        <span className="ml-1.5 text-xs text-muted">({c.billingCycle})</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={STATUS_BADGE[c.status] || 'neutral'}>{c.status}</Badge>
                    </td>
                    <td className="px-4 py-3 text-xs text-secondary">
                      {c.companyCount} companies · {c.userCount} users
                    </td>
                    <td className="px-4 py-3 text-xs text-muted">
                      {c.currentPeriodEnd ? new Date(c.currentPeriodEnd).toLocaleDateString('en-IN') : '—'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <Button size="sm" variant="outline" onClick={() => openFeatures(c)}>
                          <Sliders className="h-3.5 w-3.5 mr-1" />
                          Features
                        </Button>
                        <Button
                          size="sm"
                          variant={c.isSuspended ? 'outline' : 'ghost'}
                          onClick={() => {
                            setSuspendTarget(c);
                            setSuspendReason(c.suspendedReason || '');
                          }}
                        >
                          {c.isSuspended ? (
                            <>
                              <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                              Reactivate
                            </>
                          ) : (
                            <>
                              <Ban className="h-3.5 w-3.5 mr-1" />
                              Suspend
                            </>
                          )}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>

          {totalPages > 1 && (
            <div className="flex items-center justify-between px-4 py-3 border-t border-border">
              <span className="text-xs text-muted">
                Page {page} of {totalPages}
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

      {/* Per-client feature overrides dialog */}
      <Dialog open={Boolean(featureTarget)} onOpenChange={(o) => !o && setFeatureTarget(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Feature Overrides — {featureTarget?.tenantName}</DialogTitle>
            <DialogDescription>
              Plan: {featureTarget?.planCode}. Override individual features for this client without changing their plan.
            </DialogDescription>
          </DialogHeader>

          {loadingDetail ? (
            <div className="py-8 text-center text-sm text-muted">Loading client entitlements...</div>
          ) : (
            <div className="max-h-96 overflow-y-auto divide-y divide-border">
              {allFeatures.map((f) => {
                const override = clientDetail?.featureOverrides?.find((o: any) => o.featureKey === f.featureKey);
                const activeNow = clientDetail?.entitlements?.features?.includes(f.featureKey);
                return (
                  <div key={f.featureKey} className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-primary">{f.label}</span>
                        {override ? (
                          <Badge variant={override.enabled ? 'success' : 'danger'}>
                            Override: {override.enabled ? 'ON' : 'OFF'}
                          </Badge>
                        ) : (
                          <Badge variant={activeNow ? 'info' : 'neutral'}>
                            Plan Default: {activeNow ? 'ON' : 'OFF'}
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted mt-0.5">{f.description}</p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        size="sm"
                        variant={override?.enabled === true ? 'primary' : 'outline'}
                        onClick={() => handleSetOverride(f.featureKey, true)}
                      >
                        Enable
                      </Button>
                      <Button
                        size="sm"
                        variant={override?.enabled === false ? 'danger' : 'outline'}
                        onClick={() => handleSetOverride(f.featureKey, false)}
                      >
                        Disable
                      </Button>
                      {override && (
                        <Button size="sm" variant="ghost" onClick={() => handleClearOverride(f.featureKey)}>
                          Reset
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setFeatureTarget(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Suspend / Reactivate dialog */}
      <Dialog open={Boolean(suspendTarget)} onOpenChange={(o) => !o && setSuspendTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {suspendTarget?.isSuspended ? 'Reactivate Client' : 'Suspend Client'} — {suspendTarget?.tenantName}
            </DialogTitle>
            <DialogDescription>
              {suspendTarget?.isSuspended
                ? 'Restore full access for this client firm.'
                : 'Mark this client firm as suspended and record an internal reason.'}
            </DialogDescription>
          </DialogHeader>
          {!suspendTarget?.isSuspended && (
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-secondary">Reason (optional)</label>
              <Input
                value={suspendReason}
                onChange={(e) => setSuspendReason(e.target.value)}
                placeholder="e.g. Chargeback / non-payment / policy review"
              />
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setSuspendTarget(null)}>
              Cancel
            </Button>
            <Button
              variant={suspendTarget?.isSuspended ? 'primary' : 'danger'}
              disabled={savingSuspend}
              onClick={handleToggleSuspend}
            >
              {savingSuspend
                ? 'Saving...'
                : suspendTarget?.isSuspended
                ? 'Confirm Reactivate'
                : 'Confirm Suspend'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
