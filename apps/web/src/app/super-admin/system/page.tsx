'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, Button, Badge, LoadingState, toast } from '@platform/ui';
import { RefreshCw, CheckCircle2, AlertTriangle } from 'lucide-react';
import { superAdminApi } from '@/lib/super-admin-api';

export default function SuperAdminSystemPage() {
  const [health, setHealth] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setHealth(await superAdminApi.getSystemHealth());
    } catch (e: any) {
      toast.error(e?.message || 'Failed to load system health');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleRetry = async () => {
    setRetrying(true);
    try {
      const res = await superAdminApi.retryOutbox();
      toast.success(`Re-queued ${res?.retried ?? 0} failed outbox jobs`);
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Retry failed');
    } finally {
      setRetrying(false);
    }
  };

  if (loading) return <LoadingState variant="cards" rows={3} />;

  const integrations = health?.integrations || {};

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-primary">System &amp; Health</h1>
          <p className="text-sm text-muted">Outbox queue status, WhatsApp delivery metrics, and environment readiness.</p>
        </div>
        <Button variant="outline" onClick={load}>
          <RefreshCw className="h-4 w-4 mr-1.5" /> Refresh
        </Button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted">Pending Outbox</div>
            <div className="text-2xl font-bold text-primary mt-1">{health?.pendingOutbox ?? 0}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted">Failed Outbox</div>
            <div className="text-2xl font-bold text-status-danger-text mt-1">{health?.failedOutbox ?? 0}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted">Outbox Sent (24h)</div>
            <div className="text-2xl font-bold text-status-success-text mt-1">{health?.sentOutboxLast24h ?? 0}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted">WhatsApp Sent (24h)</div>
            <div className="text-2xl font-bold text-primary mt-1">{health?.whatsappSentLast24h ?? 0}</div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">Platform Integrations</CardTitle>
          {(health?.failedOutbox ?? 0) > 0 && (
            <Button size="sm" onClick={handleRetry} disabled={retrying}>
              {retrying ? 'Retrying...' : 'Retry Failed Outbox Jobs'}
            </Button>
          )}
        </CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {[
            { label: 'Cashfree Payment Gateway', ok: integrations.cashfreeConfigured },
            { label: 'Meta WhatsApp Cloud API', ok: integrations.whatsappConfigured },
            { label: 'SMTP / Resend Email', ok: integrations.smtpConfigured },
            { label: 'Support Inbox Email', ok: integrations.supportInboxConfigured },
          ].map((item) => (
            <div
              key={item.label}
              className="flex items-center justify-between p-3 rounded-lg border border-border bg-surface-subtle"
            >
              <span className="text-sm font-medium text-primary">{item.label}</span>
              <Badge variant={item.ok ? 'success' : 'warning'}>
                {item.ok ? (
                  <span className="inline-flex items-center gap-1">
                    <CheckCircle2 className="h-3 w-3" /> Configured
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1">
                    <AlertTriangle className="h-3 w-3" /> Not Set
                  </span>
                )}
              </Badge>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
