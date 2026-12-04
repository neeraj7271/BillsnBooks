'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Button,
  Card,
  CardContent,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  PageHeader,
  Tabs,
  TabsList,
  TabsTrigger,
} from '@platform/ui';
import { Inbox, Search } from 'lucide-react';
import { apiClient, type SupportQueuePage } from '@/lib/api-client';
import { PriorityBadge, StatusBadge, categoryLabel, when } from '@/components/support/support-ui';

const TABS = [
  { value: 'active', label: 'Needs reply', statuses: ['OPEN', 'IN_PROGRESS'] },
  { value: 'waiting', label: 'Waiting on customer', statuses: ['WAITING_ON_CUSTOMER'] },
  { value: 'done', label: 'Resolved & closed', statuses: ['RESOLVED', 'CLOSED'] },
  { value: 'all', label: 'All', statuses: [] as string[] },
];

function ago(iso: string | null) {
  if (!iso) return '';
  const h = Math.floor((Date.now() - new Date(iso).getTime()) / 3_600_000);
  return h < 1 ? 'under 1 h' : h < 48 ? `${h} h` : `${Math.floor(h / 24)} days`;
}

/** Platform staff only (the API refuses everyone else). */
export default function SupportQueuePage() {
  const [tab, setTab] = useState('active');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<SupportQueuePage | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await apiClient.adminListSupportTickets({ status: tab, search: query, page }));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Could not load the queue');
    }
  }, [tab, query, page]);

  useEffect(() => {
    load();
  }, [load]);

  const count = (statuses: string[]) =>
    data ? (statuses.length ? statuses : Object.keys(data.counts)).reduce((n, s) => n + (data.counts[s] || 0), 0) : null;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-12">
      <PageHeader title="Support queue" subtitle="Tickets from every firm. Oldest waiting first, then by priority." />

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <Tabs
          value={tab}
          onValueChange={(v) => {
            setTab(v);
            setPage(1);
          }}
        >
          <TabsList>
            {TABS.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
                {count(t.statuses) !== null && <span className="ml-1.5 text-muted">{count(t.statuses)}</span>}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            setQuery(search.trim());
          }}
        >
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="BB-1001, firm, subject or email" className="w-72" />
          <Button type="submit" variant="outline" leftIcon={<Search className="h-4 w-4" />}>
            Search
          </Button>
        </form>
      </div>

      {error ? (
        <ErrorState error={error} onRetry={load} />
      ) : !data ? (
        <LoadingState rows={6} />
      ) : data.items.length === 0 ? (
        <EmptyState icon={<Inbox className="h-8 w-8" />} title="Nothing in this view" description={query ? 'No tickets match your search.' : 'All caught up.'} />
      ) : (
        <Card>
          <CardContent className="p-0">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-subtle text-left text-xs text-muted">
                  <th className="px-4 py-2 font-medium">Ticket</th>
                  <th className="px-4 py-2 font-medium">Firm</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                  <th className="px-4 py-2 font-medium">Waiting</th>
                  <th className="px-4 py-2 font-medium">Assigned</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle">
                {data.items.map((t) => (
                  <tr key={t.id} className="hover:bg-surface-sunken">
                    <td className="px-4 py-3">
                      <Link href={`/admin/support/${t.id}`} className="block">
                        <span className="flex items-center gap-2">
                          {t.unread && <span className="h-2 w-2 shrink-0 rounded-full bg-brand" aria-label="Unread" />}
                          <span className={t.unread ? 'font-bold text-primary' : 'font-medium text-primary'}>{t.subject}</span>
                        </span>
                        <span className="text-xs text-muted">
                          {t.ref} · {categoryLabel(t.category)} · {t.createdByName}
                        </span>
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-primary">{t.tenantName}</div>
                      <div className="text-xs text-muted">{t.planCode || 'no plan'}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        <StatusBadge status={t.status} staff />
                        <PriorityBadge priority={t.priority} />
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-secondary" title={when(t.waitingSince || t.lastMessageAt)}>
                      {t.waitingSince ? ago(t.waitingSince) : '—'}
                    </td>
                    <td className="px-4 py-3 text-xs text-secondary">{t.assignedToName || 'Unassigned'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {data && pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-xs text-secondary">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Previous
          </Button>
          Page {page} of {pages}
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
            Next
          </Button>
        </div>
      )}
    </div>
  );
}
