'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Card, CardContent, CardHeader, Button, Input, Badge, toast } from '@platform/ui';
import { Search, Inbox, ChevronRight } from 'lucide-react';
import { superAdminApi } from '@/lib/super-admin-api';

const STATUS_BADGE: Record<string, 'info' | 'warning' | 'success' | 'neutral' | 'danger'> = {
  OPEN: 'info',
  IN_PROGRESS: 'warning',
  WAITING_ON_CUSTOMER: 'neutral',
  RESOLVED: 'success',
  CLOSED: 'neutral',
};

export default function SuperAdminSupportQueuePage() {
  const [items, setItems] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ALL');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await superAdminApi.listSupportTickets({
        search: search.trim() || undefined,
        status: status !== 'ALL' ? status : undefined,
        page: 1,
        pageSize: 50,
      });
      setItems(res?.items || []);
    } catch (e: any) {
      toast.error(e?.message || 'Failed to load support queue');
    } finally {
      setLoading(false);
    }
  }, [search, status]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-primary">Support Queue</h1>
        <p className="text-sm text-muted">
          Cross-client support tickets ordered by tickets needing a reply first.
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
                placeholder="Search ticket #, firm, subject, or email..."
                className="pl-9"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {['ALL', 'OPEN', 'IN_PROGRESS', 'WAITING_ON_CUSTOMER', 'RESOLVED', 'CLOSED'].map((st) => (
                <Button
                  key={st}
                  size="sm"
                  variant={status === st ? 'primary' : 'outline'}
                  onClick={() => setStatus(st)}
                >
                  {st === 'ALL' ? 'All' : st.replace(/_/g, ' ')}
                </Button>
              ))}
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0 divide-y divide-border">
          {loading ? (
            <div className="py-10 text-center text-sm text-muted">Loading support queue...</div>
          ) : items.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted flex flex-col items-center gap-2">
              <Inbox className="h-6 w-6 text-muted" />
              <span>No support tickets match this filter.</span>
            </div>
          ) : (
            items.map((t) => (
              <Link
                key={t.id}
                href={`/super-admin/support/${t.id}`}
                className="flex items-center justify-between gap-4 px-5 py-4 hover:bg-surface-hover transition-colors"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-xs font-semibold text-brand-text">
                      #{t.ticketNumber}
                    </span>
                    <span className="font-semibold text-sm text-primary truncate">{t.subject}</span>
                    {t.staffUnread && <Badge variant="warning">Needs Reply</Badge>}
                    <Badge variant={STATUS_BADGE[t.status] || 'neutral'}>{t.status}</Badge>
                    <Badge variant="neutral">{t.priority}</Badge>
                  </div>
                  <div className="text-xs text-muted">
                    {t.tenantName || 'Client'} · {t.createdByEmail} ·{' '}
                    {new Date(t.lastMessageAt || t.createdAt).toLocaleString('en-IN')}
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-muted shrink-0" />
              </Link>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
