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
  LoadingState,
  toast,
} from '@platform/ui';
import { RefreshCw, Send, CheckCircle2, AlertTriangle } from 'lucide-react';
import { apiClient } from '@/lib/api-client';

export default function AdminSystemPage() {
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState(false);
  const [testPhone, setTestPhone] = useState('');
  const [sendingWa, setSendingWa] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiClient.adminGetSystemHealth();
      setData(res);
    } catch (e: any) {
      toast.error(e?.message || 'Failed to load system health');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleRetryOutbox = async () => {
    setRetrying(true);
    try {
      const res = await apiClient.adminRetryOutbox();
      toast.success(`Re-queued ${res.retried} failed outbox job(s).`);
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Could not retry outbox');
    } finally {
      setRetrying(false);
    }
  };

  const handleTestWhatsApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testPhone.trim()) return;
    setSendingWa(true);
    try {
      await apiClient.adminSendWhatsAppTest(testPhone.trim());
      toast.success(`WhatsApp test template queued for ${testPhone.trim()}.`);
      setTestPhone('');
      await load();
    } catch (err: any) {
      toast.error(err?.message || 'WhatsApp test failed');
    } finally {
      setSendingWa(false);
    }
  };

  if (loading && !data) return <LoadingState variant="cards" rows={4} />;

  const integ = data?.integrations || {};
  const readinessRows = [
    {
      name: 'Cashfree Payment Gateway',
      ok: Boolean(integ.cashfree?.configured),
      detail: `Env: ${integ.cashfree?.env || 'sandbox'}`,
    },
    {
      name: 'Billing Seller GST & SAC',
      ok: Boolean(integ.billingSeller?.configured),
      detail: integ.billingSeller?.checkoutReady ? 'Checkout enabled' : 'Checkout disabled until all 5 seller vars are set',
    },
    {
      name: 'Meta WhatsApp Cloud API',
      ok: Boolean(integ.whatsapp?.configured),
      detail: `24h Sent: ${data?.whatsapp24h?.sent ?? 0} · Failed: ${data?.whatsapp24h?.failed ?? 0}`,
    },
    {
      name: 'Email Provider',
      ok: Boolean(integ.email?.live),
      detail: `Provider: ${integ.email?.provider || 'log'}`,
    },
    {
      name: 'Support Inbox Email',
      ok: Boolean(integ.supportInbox?.configured),
      detail: integ.supportInbox?.email || 'Not configured (SUPPORT_INBOX_EMAIL)',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-primary">System Health &amp; Messaging</h1>
          <p className="text-xs text-secondary mt-0.5">
            Monitor integration readiness, outbox queues, and test WhatsApp template delivery.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={load}>
          <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
          Refresh
        </Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Integration Readiness</CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-subtle p-0">
            {readinessRows.map((r) => (
              <div key={r.name} className="flex items-center justify-between px-4 py-3 text-xs">
                <div>
                  <div className="font-semibold text-primary">{r.name}</div>
                  <div className="text-[11px] text-muted">{r.detail}</div>
                </div>
                <Badge variant={r.ok ? 'success' : 'warning'}>
                  {r.ok ? (
                    <span className="inline-flex items-center gap-1">
                      <CheckCircle2 className="h-3 w-3" /> Ready
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1">
                      <AlertTriangle className="h-3 w-3" /> Pending Config
                    </span>
                  )}
                </Badge>
              </div>
            ))}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm">Outbox Relay Queue</CardTitle>
              {(data?.outbox?.failed ?? 0) > 0 && (
                <Button variant="outline" size="xs" loading={retrying} onClick={handleRetryOutbox}>
                  Retry {data.outbox.failed} Failed
                </Button>
              )}
            </CardHeader>
            <CardContent className="grid grid-cols-3 gap-3 text-center">
              <div className="rounded-lg bg-surface-sunken p-3">
                <div className="text-[11px] text-muted uppercase">Pending</div>
                <div className="text-xl font-bold text-primary">{data?.outbox?.pending ?? 0}</div>
              </div>
              <div className="rounded-lg bg-surface-sunken p-3">
                <div className="text-[11px] text-muted uppercase">Published</div>
                <div className="text-xl font-bold text-status-success-text">{data?.outbox?.published ?? 0}</div>
              </div>
              <div className="rounded-lg bg-surface-sunken p-3">
                <div className="text-[11px] text-muted uppercase">Failed</div>
                <div className="text-xl font-bold text-status-danger-text">{data?.outbox?.failed ?? 0}</div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">WhatsApp Template Test</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleTestWhatsApp} className="flex items-center gap-2">
                <Input
                  size="sm"
                  value={testPhone}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setTestPhone(e.target.value)}
                  placeholder="Enter E.164 phone e.g. +919876543210"
                />
                <Button type="submit" variant="primary" size="sm" loading={sendingWa}>
                  <Send className="h-3.5 w-3.5 mr-1" />
                  Send Test
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      </div>

      {Array.isArray(data?.outbox?.recentFailures) && data.outbox.recentFailures.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Recent Failed Outbox Events</CardTitle>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-y border-subtle bg-surface-sunken text-secondary">
                <tr>
                  <th className="py-2 px-4">Event Type</th>
                  <th className="py-2 px-3">Retries</th>
                  <th className="py-2 px-3">Error</th>
                  <th className="py-2 px-4">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle">
                {data.outbox.recentFailures.map((f: any) => (
                  <tr key={f.id}>
                    <td className="py-2.5 px-4 font-mono text-primary">{f.event_type}</td>
                    <td className="py-2.5 px-3 font-mono">{f.retry_count}</td>
                    <td className="py-2.5 px-3 text-status-danger-text">{f.error_message || '—'}</td>
                    <td className="py-2.5 px-4 font-mono text-muted">
                      {f.created_at ? String(f.created_at).slice(0, 19).replace('T', ' ') : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
