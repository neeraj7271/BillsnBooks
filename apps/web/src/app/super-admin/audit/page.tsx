'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, Input, Badge, toast } from '@platform/ui';
import { Search } from 'lucide-react';
import { superAdminApi } from '@/lib/super-admin-api';

export default function SuperAdminAuditLogsPage() {
  const [items, setItems] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await superAdminApi.listAuditLogs({ search: search.trim() || undefined, page: 1, pageSize: 50 });
      setItems(res?.items || []);
    } catch (e: any) {
      toast.error(e?.message || 'Failed to load audit logs');
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-primary">Audit Logs</h1>
        <p className="text-sm text-muted">Immutable cross-client security and administrative audit trail.</p>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="relative max-w-sm">
            <Search className="h-4 w-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search action, entity, firm, or actor..."
              className="pl-9"
            />
          </div>
        </CardHeader>

        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-y border-border bg-surface-subtle text-left text-xs font-semibold text-muted uppercase">
              <tr>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Client / Scope</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Entity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-muted">
                    Loading audit logs...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-muted">
                    No audit entries found.
                  </td>
                </tr>
              ) : (
                items.map((a) => (
                  <tr key={a.id} className="hover:bg-surface-hover">
                    <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">
                      {a.createdAt ? new Date(a.createdAt).toLocaleString('en-IN') : '—'}
                    </td>
                    <td className="px-4 py-3 font-medium text-primary">{a.tenantName}</td>
                    <td className="px-4 py-3 text-xs text-secondary">{a.actorEmail}</td>
                    <td className="px-4 py-3">
                      <Badge variant="neutral">{a.action}</Badge>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted font-mono">
                      {a.entityType} · {String(a.entityId || '').slice(0, 8)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
