'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Button,
  Input,
  Badge,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  LoadingState,
  toast,
} from '@platform/ui';
import { Sliders, Edit3 } from 'lucide-react';
import { superAdminApi } from '@/lib/super-admin-api';

function formatInr(paise: number) {
  return `₹${(Number(paise || 0) / 100).toLocaleString('en-IN')}`;
}

export default function SuperAdminFeaturesPage() {
  const [features, setFeatures] = useState<any[]>([]);
  const [plans, setPlans] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const [editingPlan, setEditingPlan] = useState<any | null>(null);
  const [planName, setPlanName] = useState('');
  const [monthlyInr, setMonthlyInr] = useState('');
  const [yearlyInr, setYearlyInr] = useState('');
  const [companiesLimit, setCompaniesLimit] = useState('');
  const [usersLimit, setUsersLimit] = useState('');
  const [storageGbLimit, setStorageGbLimit] = useState('');
  const [whatsappLimit, setWhatsappLimit] = useState('');
  const [planFeatures, setPlanFeatures] = useState<string[]>([]);
  const [isPublic, setIsPublic] = useState(true);
  const [isActive, setIsActive] = useState(true);
  const [savingPlan, setSavingPlan] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [f, p] = await Promise.all([superAdminApi.listFeatures(), superAdminApi.listPlans()]);
      setFeatures(f || []);
      setPlans(p || []);
    } catch (e: any) {
      toast.error(e?.message || 'Failed to load features & plans');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleToggleGlobal = async (f: any) => {
    try {
      await superAdminApi.toggleGlobalFeature(f.featureKey, !f.isGloballyEnabled);
      toast.success(`${f.label} ${!f.isGloballyEnabled ? 'enabled' : 'disabled'} globally`);
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Failed to update feature flag');
    }
  };

  const openEditPlan = (p: any) => {
    setEditingPlan(p);
    setPlanName(p.name || '');
    setMonthlyInr(String(Math.round((p.priceMonthlyPaise || 0) / 100)));
    setYearlyInr(String(Math.round((p.priceYearlyPaise || 0) / 100)));
    setCompaniesLimit(String(p.limits?.companies ?? 1));
    setUsersLimit(String(p.limits?.users ?? 1));
    setStorageGbLimit(String(p.limits?.storageGb ?? 1));
    setWhatsappLimit(String(p.limits?.whatsappPerMonth ?? 0));
    setPlanFeatures(Array.isArray(p.features) ? p.features : []);
    setIsPublic(Boolean(p.isPublic));
    setIsActive(Boolean(p.isActive));
  };

  const togglePlanFeature = (key: string) => {
    setPlanFeatures((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const handleSavePlan = async () => {
    if (!editingPlan) return;
    setSavingPlan(true);
    try {
      await superAdminApi.updatePlan(editingPlan.code, {
        name: planName.trim(),
        priceMonthlyPaise: Math.max(0, Math.round(Number(monthlyInr || 0) * 100)),
        priceYearlyPaise: Math.max(0, Math.round(Number(yearlyInr || 0) * 100)),
        limits: {
          companies: Math.max(1, Number(companiesLimit || 1)),
          users: Math.max(1, Number(usersLimit || 1)),
          storageGb: Math.max(1, Number(storageGbLimit || 1)),
          whatsappPerMonth: Math.max(0, Number(whatsappLimit || 0)),
        },
        features: planFeatures,
        isPublic,
        isActive,
      });
      toast.success(`Plan '${editingPlan.code}' updated`);
      setEditingPlan(null);
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Failed to save plan');
    } finally {
      setSavingPlan(false);
    }
  };

  if (loading) return <LoadingState variant="cards" rows={4} />;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-primary">Features &amp; Plans</h1>
        <p className="text-sm text-muted">
          Control global feature availability across the platform and configure subscription plan pricing, limits, and entitlements.
        </p>
      </div>

      {/* Global Feature Flags */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Sliders className="h-4 w-4 text-brand-text" />
            <CardTitle className="text-base">Global Feature Flags</CardTitle>
          </div>
        </CardHeader>
        <CardContent className="divide-y divide-border p-0">
          {features.map((f) => (
            <div key={f.featureKey} className="px-6 py-4 flex items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-sm text-primary">{f.label}</span>
                  <code className="text-[11px] px-1.5 py-0.5 rounded bg-surface-subtle text-muted">
                    {f.featureKey}
                  </code>
                  <Badge variant={f.isGloballyEnabled ? 'success' : 'danger'}>
                    {f.isGloballyEnabled ? 'Enabled' : 'Disabled Globally'}
                  </Badge>
                </div>
                <p className="text-xs text-muted mt-0.5">{f.description}</p>
              </div>
              <Button
                size="sm"
                variant={f.isGloballyEnabled ? 'outline' : 'primary'}
                onClick={() => handleToggleGlobal(f)}
              >
                {f.isGloballyEnabled ? 'Disable Globally' : 'Enable Globally'}
              </Button>
            </div>
          ))}
        </CardContent>
      </Card>

      {/* Plans Grid */}
      <div className="space-y-3">
        <h2 className="text-lg font-semibold text-primary">Subscription Plans</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {plans.map((p) => (
            <Card key={p.code}>
              <CardHeader className="pb-2 flex flex-row items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <CardTitle className="text-base">{p.name}</CardTitle>
                    <Badge variant="neutral">{p.code}</Badge>
                    {!p.isActive && <Badge variant="danger">Inactive</Badge>}
                  </div>
                  <p className="text-xs text-muted mt-1">{p.description}</p>
                </div>
                <Button size="sm" variant="outline" onClick={() => openEditPlan(p)}>
                  <Edit3 className="h-3.5 w-3.5 mr-1" />
                  Edit
                </Button>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="flex gap-4">
                  <div>
                    <span className="text-xs text-muted">Monthly:</span>{' '}
                    <span className="font-semibold text-primary">{formatInr(p.priceMonthlyPaise)}</span>
                  </div>
                  <div>
                    <span className="text-xs text-muted">Yearly:</span>{' '}
                    <span className="font-semibold text-primary">{formatInr(p.priceYearlyPaise)}</span>
                  </div>
                </div>
                <div className="text-xs text-secondary">
                  Limits: {p.limits?.companies} companies · {p.limits?.users} users · {p.limits?.storageGb} GB ·{' '}
                  {p.limits?.whatsappPerMonth} WhatsApp/mo
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(p.features || []).map((fk: string) => (
                    <Badge key={fk} variant="info">
                      {fk}
                    </Badge>
                  ))}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>

      {/* Edit Plan Dialog */}
      <Dialog open={Boolean(editingPlan)} onOpenChange={(o) => !o && setEditingPlan(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit Plan — {editingPlan?.code}</DialogTitle>
            <DialogDescription>
              Changes apply immediately to plan pricing, quotas, and feature entitlements.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 max-h-[65vh] overflow-y-auto pr-1">
            <div>
              <label className="text-xs font-medium text-secondary">Display Name</label>
              <Input value={planName} onChange={(e) => setPlanName(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-secondary">Monthly Price (₹)</label>
                <Input type="number" value={monthlyInr} onChange={(e) => setMonthlyInr(e.target.value)} />
              </div>
              <div>
                <label className="text-xs font-medium text-secondary">Yearly Price (₹)</label>
                <Input type="number" value={yearlyInr} onChange={(e) => setYearlyInr(e.target.value)} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-secondary">Companies Limit</label>
                <Input type="number" value={companiesLimit} onChange={(e) => setCompaniesLimit(e.target.value)} />
              </div>
              <div>
                <label className="text-xs font-medium text-secondary">Users Limit</label>
                <Input type="number" value={usersLimit} onChange={(e) => setUsersLimit(e.target.value)} />
              </div>
              <div>
                <label className="text-xs font-medium text-secondary">Storage (GB)</label>
                <Input type="number" value={storageGbLimit} onChange={(e) => setStorageGbLimit(e.target.value)} />
              </div>
              <div>
                <label className="text-xs font-medium text-secondary">WhatsApp / Month</label>
                <Input type="number" value={whatsappLimit} onChange={(e) => setWhatsappLimit(e.target.value)} />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-secondary">Included Features</label>
              <div className="grid grid-cols-2 gap-2">
                {features.map((f) => (
                  <label key={f.featureKey} className="flex items-center gap-2 text-xs text-primary cursor-pointer">
                    <input
                      type="checkbox"
                      checked={planFeatures.includes(f.featureKey)}
                      onChange={() => togglePlanFeature(f.featureKey)}
                    />
                    <span>{f.label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="flex gap-4 pt-1">
              <label className="flex items-center gap-2 text-xs text-primary cursor-pointer">
                <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} />
                <span>Public on pricing page</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-primary cursor-pointer">
                <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
                <span>Active</span>
              </label>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingPlan(null)}>
              Cancel
            </Button>
            <Button disabled={savingPlan} onClick={handleSavePlan}>
              {savingPlan ? 'Saving...' : 'Save Plan'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
