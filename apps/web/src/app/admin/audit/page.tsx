'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, Button, Input, Badge, toast } from '@platform/ui';
import { Search, ChevronLeft, ChevronRight } from 'lucide-react';
import { apiClient } from '@/lib/api-client';

export default function AdminAuditLogsPage() {
  const [items, setItems] = useState<any[]>([]);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [loading, setLoading] = useState(true);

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
      const res = await apiClient.adminListAuditLogs({
        search: debouncedSearch || undefined,
        page,
        pageSize: 50,
      });
      setItems(res?.items || []);
    } catch (e: any) {
      toast.error(e?.message || 'Failed to load audit logs');
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, page]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-primary">Cross-Tenant Audit Logs</h1>
        <p className="text-xs text-secondary mt-0.5">
          Security grants, subscription overrides, and system-wide audit events.
        </p>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="relative max-w-md">
            <Search className="h-3.5 w-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              size="sm"
              value={search}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)}
              placeholder="Search by action, entity, firm, or actor email…"
              className="pl-8"
            />
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-y border-subtle bg-surface-sunken text-secondary">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Timestamp</th>
                  <th className="py-2.5 px-3 font-medium">Firm</th>
                  <th className="py-2.5 px-3 font-medium">Actor</th>
                  <th className="py-2.5 px-3 font-medium">Action</th>
                  <th className="py-2.5 px-4 font-medium">Entity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-muted">
                      Loading audit logs…
                    </td>
                  </tr>
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-muted">
                      No audit events found.
                    </td>
                  </tr>
                ) : (
                  items.map((a) => (
                    <tr key={a.id} className="hover:bg-surface-sunken/30">
                      <td className="py-2.5 px-4 font-mono text-[11px] text-secondary whitespace-nowrap">
                        {a.createdAt ? a.createdAt.slice(0, 19).replace('T', ' ') : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-primary">{a.tenantName}</td>
                      <td className="py-2.5 px-3 text-secondary">{a.actorEmail || 'System'}</td>
                      <td className="py-2.5 px-3">
                        <Badge variant="neutral">{a.action}</Badge>
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-muted">
                        {a.entityType}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between px-4 py-3 border-t border-subtle text-xs text-secondary">
            <span>Page {page}</span>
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
                disabled={items.length < 50}
                onClick={() => setPage((p) => p + 1)}
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
