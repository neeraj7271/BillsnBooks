'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { Card, CardContent, CardHeader, CardTitle, Button, Input, Badge } from '@platform/ui';
import { apiClient, getActiveCompanyId } from '@/lib/api-client';
import { Plus, Search, Trash2, Sparkles, Power } from 'lucide-react';

const SCOPE_OPTIONS = [
  { value: '', label: 'All Scopes' },
  { value: 'BANK_STATEMENT', label: 'Bank Statement' },
  { value: 'SALES_REGISTER', label: 'Sales Register' },
  { value: 'PURCHASE_REGISTER', label: 'Purchase Register' },
  { value: 'INVOICE_OCR', label: 'Invoice / OCR' },
];

const MATCH_TYPE_LABELS: Record<string, string> = {
  exact_norm: 'Exact (Cleaned)',
  contains: 'Contains Keyword',
  regex: 'Regex Pattern',
  gstin: 'GSTIN',
  hsn: 'HSN / SAC',
};

export default function LedgerRulesPage() {
  const [companyId, setCompanyId] = useState<string>('');
  const [rules, setRules] = useState<any[]>([]);
  const [ledgers, setLedgers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [scopeFilter, setScopeFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState({
    scope: 'BANK_STATEMENT',
    matchType: 'contains' as 'exact_norm' | 'contains' | 'regex',
    sourceText: '',
    direction: '' as '' | 'DEBIT' | 'CREDIT',
    targetLedgerId: '',
    bookingMode: '',
  });

  useEffect(() => {
    setCompanyId(getActiveCompanyId());
  }, []);

  const loadData = useCallback(async () => {
    if (!companyId) return;
    setLoading(true);
    setError(null);
    try {
      const [rulesData, ledgersData] = await Promise.all([
        apiClient.listMappingRules(companyId, scopeFilter || undefined),
        apiClient.listLedgers(companyId),
      ]);
      setRules(Array.isArray(rulesData) ? rulesData : []);
      setLedgers(Array.isArray(ledgersData) ? ledgersData : []);
    } catch (e: any) {
      setError(e?.message || 'Failed to load mapping rules');
    } finally {
      setLoading(false);
    }
  }, [companyId, scopeFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filteredRules = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rules;
    return rules.filter(
      (r) =>
        String(r.sourceText || '').toLowerCase().includes(q) ||
        String(r.actions?.targetLedgerName || '').toLowerCase().includes(q) ||
        String(r.scope || '').toLowerCase().includes(q),
    );
  }, [rules, search]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.sourceText.trim() || !form.targetLedgerId) {
      setError('Enter a match text/keyword and choose a target ledger.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const target = ledgers.find((l) => l.id === form.targetLedgerId);
      await apiClient.createMappingRule(companyId, {
        scope: form.scope,
        fieldType: 'ledger',
        matchType: form.matchType,
        sourceText: form.sourceText.trim(),
        conditions: form.direction ? { direction: form.direction } : {},
        actions: {
          targetLedgerId: form.targetLedgerId,
          targetLedgerName: target?.name || null,
          ...(form.bookingMode ? { bookingMode: form.bookingMode } : {}),
        },
      });
      setForm({
        scope: form.scope,
        matchType: 'contains',
        sourceText: '',
        direction: '',
        targetLedgerId: '',
        bookingMode: '',
      });
      setShowCreate(false);
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Could not create rule');
    } finally {
      setSaving(false);
    }
  };

  const toggleStatus = async (rule: any) => {
    const next = rule.status === 'active' ? 'disabled' : 'active';
    await apiClient.updateMappingRule(companyId, rule.id, { status: next });
    await loadData();
  };

  const removeRule = async (ruleId: string) => {
    await apiClient.deleteMappingRule(companyId, ruleId);
    await loadData();
  };

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-primary">Ledger &amp; Mapping Rules</h1>
            <p className="text-xs text-secondary mt-0.5">
              Auto-select ledgers and booking modes across Bank Statements, Sales, and Purchase imports.
            </p>
          </div>
          <Button variant="primary" size="sm" onClick={() => setShowCreate((s) => !s)}>
            <Plus className="h-4 w-4 mr-1.5" />
            New Rule
          </Button>
        </div>

        {error && (
          <div className="rounded-xl border border-status-danger/30 bg-status-danger-subtle px-4 py-3 text-xs text-status-danger-text">
            {error}
          </div>
        )}

        {showCreate && (
          <Card>
            <CardHeader>
              <CardTitle className="text-sm flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-brand-text" />
                Create Custom Mapping Rule
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCreate} className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-secondary mb-1">Scope</label>
                  <select
                    value={form.scope}
                    onChange={(e) => setForm((f) => ({ ...f, scope: e.target.value }))}
                    className="w-full h-9 rounded-lg border border-border bg-surface px-2.5 text-sm text-primary"
                  >
                    {SCOPE_OPTIONS.filter((o) => o.value).map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-secondary mb-1">Match Type</label>
                  <select
                    value={form.matchType}
                    onChange={(e) => setForm((f) => ({ ...f, matchType: e.target.value as any }))}
                    className="w-full h-9 rounded-lg border border-border bg-surface px-2.5 text-sm text-primary"
                  >
                    <option value="contains">Contains Keyword</option>
                    <option value="exact_norm">Exact (Cleaned Narration / Name)</option>
                    <option value="regex">Regex Pattern</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-secondary mb-1">
                    Narration / Party Pattern
                  </label>
                  <Input
                    size="sm"
                    placeholder="e.g. AMAZON WEB SERVICES or SWIGGY"
                    value={form.sourceText}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setForm((f) => ({ ...f, sourceText: e.target.value }))
                    }
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-secondary mb-1">Target Ledger</label>
                  <select
                    value={form.targetLedgerId}
                    onChange={(e) => setForm((f) => ({ ...f, targetLedgerId: e.target.value }))}
                    className="w-full h-9 rounded-lg border border-border bg-surface px-2.5 text-sm text-primary"
                  >
                    <option value="">Select ledger…</option>
                    {ledgers.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </div>

                {form.scope === 'BANK_STATEMENT' && (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-secondary mb-1">
                        Direction (Optional)
                      </label>
                      <select
                        value={form.direction}
                        onChange={(e) => setForm((f) => ({ ...f, direction: e.target.value as any }))}
                        className="w-full h-9 rounded-lg border border-border bg-surface px-2.5 text-sm text-primary"
                      >
                        <option value="">Any (Debit or Credit)</option>
                        <option value="DEBIT">Withdrawal (Money Out / Debit)</option>
                        <option value="CREDIT">Deposit (Money In / Credit)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-secondary mb-1">
                        Booking Mode (Optional)
                      </label>
                      <select
                        value={form.bookingMode}
                        onChange={(e) => setForm((f) => ({ ...f, bookingMode: e.target.value }))}
                        className="w-full h-9 rounded-lg border border-border bg-surface px-2.5 text-sm text-primary"
                      >
                        <option value="">Auto (Payment / Receipt)</option>
                        <option value="PAYMENT">Payment (Vendor)</option>
                        <option value="EXPENSE">Book Expense</option>
                        <option value="RECEIPT">Receipt (Customer)</option>
                        <option value="INCOME">Book Income</option>
                        <option value="SALES">Book Sales</option>
                        <option value="CONTRA">Contra (Bank / Cash)</option>
                      </select>
                    </div>
                  </>
                )}

                <div className="md:col-span-3 flex justify-end gap-2 pt-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => setShowCreate(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="primary" size="sm" loading={saving}>
                    Save Rule
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 flex-wrap">
                {SCOPE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value || 'all'}
                    type="button"
                    onClick={() => setScopeFilter(opt.value)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      scopeFilter === opt.value
                        ? 'bg-brand text-white'
                        : 'bg-surface-muted text-secondary hover:text-primary'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="h-3.5 w-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  size="sm"
                  value={search}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)}
                  placeholder="Search pattern or ledger…"
                  className="pl-8"
                />
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-y border-subtle bg-surface-muted/50 text-secondary">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Match Pattern</th>
                    <th className="py-2.5 px-3 font-medium">Scope &amp; Type</th>
                    <th className="py-2.5 px-3 font-medium">Target Ledger &amp; Mode</th>
                    <th className="py-2.5 px-3 font-medium">Stats</th>
                    <th className="py-2.5 px-3 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-subtle">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-muted">
                        Loading rules…
                      </td>
                    </tr>
                  ) : filteredRules.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-muted">
                        No rules found yet. Map a transaction in Bank Statement Review or create a custom rule above.
                      </td>
                    </tr>
                  ) : (
                    filteredRules.map((rule) => {
                      const ledName =
                        rule.actions?.targetLedgerName ||
                        ledgers.find((l) => l.id === rule.actions?.targetLedgerId)?.name ||
                        'Unknown ledger';
                      return (
                        <tr key={rule.id} className="hover:bg-surface-muted/30">
                          <td className="py-3 px-4">
                            <div className="font-medium text-primary">{rule.sourceText}</div>
                            {rule.conditions?.direction && (
                              <span className="inline-block mt-0.5 text-[10px] font-mono text-secondary">
                                Direction: {rule.conditions.direction}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-3">
                            <div className="text-primary font-medium">{rule.scope}</div>
                            <div className="text-[11px] text-muted">
                              {MATCH_TYPE_LABELS[rule.matchType] || rule.matchType} · {rule.origin}
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <div className="text-primary font-medium">{ledName}</div>
                            {rule.actions?.bookingMode && (
                              <span className="inline-block mt-0.5 text-[10px] font-mono text-brand-text">
                                Mode: {rule.actions.bookingMode}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-secondary font-mono text-[11px]">
                            Hits: {rule.stats?.hitCount || 0} · Confirms: {rule.stats?.confirmCount || 0}
                          </td>
                          <td className="py-3 px-3">
                            <Badge variant={rule.status === 'active' ? 'success' : 'neutral'}>
                              {rule.status === 'active' ? 'Active' : 'Disabled'}
                            </Badge>
                          </td>
                          <td className="py-3 px-4 text-right space-x-1 whitespace-nowrap">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => toggleStatus(rule)}
                              title={rule.status === 'active' ? 'Disable rule' : 'Enable rule'}
                            >
                              <Power className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => removeRule(rule.id)}
                              title="Delete rule"
                            >
                              <Trash2 className="h-3.5 w-3.5 text-status-danger-text" />
                            </Button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
