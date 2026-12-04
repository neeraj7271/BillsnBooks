'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, Button, Input, Badge, toast } from '@platform/ui';
import { Search, ChevronLeft, ChevronRight, Power } from 'lucide-react';
import { apiClient } from '@/lib/api-client';

export default function AdminUsersPage() {
  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('ALL');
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
      const res = await apiClient.adminListUsers({
        search: debouncedSearch || undefined,
        role: roleFilter !== 'ALL' ? roleFilter : undefined,
        page,
        pageSize: 25,
      });
      setItems(res?.items || []);
      setTotal(res?.total ?? 0);
      setTotalPages(res?.totalPages ?? 1);
    } catch (e: any) {
      toast.error(e?.message || 'Failed to load users');
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, roleFilter, page]);

  useEffect(() => {
    load();
  }, [load]);

  const toggleActive = async (u: any) => {
    try {
      await apiClient.adminSetUserStatus(u.userId, !u.isActive);
      toast.success(`${u.email} is now ${!u.isActive ? 'active' : 'deactivated'}.`);
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Could not update user status');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-primary">Users &amp; Platform Access</h1>
          <p className="text-xs text-secondary mt-0.5">
            Search users across all firms, review SUPER_ADMIN staff, and activate or deactivate accounts.
          </p>
        </div>
        <span className="text-xs font-mono text-muted">{total} user(s)</span>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="h-3.5 w-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                size="sm"
                value={search}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)}
                placeholder="Search by email, name, or firm…"
                className="pl-8"
              />
            </div>
            <select
              value={roleFilter}
              onChange={(e) => {
                setRoleFilter(e.target.value);
                setPage(1);
              }}
              className="h-8 rounded-md border border-default bg-surface px-2.5 text-xs text-primary"
            >
              <option value="ALL">All Roles</option>
              <option value="SUPER_ADMIN">SUPER_ADMIN</option>
              <option value="FIRM_PARTNER">FIRM_PARTNER</option>
              <option value="FIRM_ADMIN">FIRM_ADMIN</option>
              <option value="MANAGER">MANAGER</option>
              <option value="STAFF_ACCOUNTANT">STAFF_ACCOUNTANT</option>
            </select>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-y border-subtle bg-surface-sunken text-secondary">
                <tr>
                  <th className="py-2.5 px-4 font-medium">User</th>
                  <th className="py-2.5 px-3 font-medium">Firm</th>
                  <th className="py-2.5 px-3 font-medium">Role</th>
                  <th className="py-2.5 px-3 font-medium">Last Active</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-muted">
                      Loading users…
                    </td>
                  </tr>
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-muted">
                      No users match your filter.
                    </td>
                  </tr>
                ) : (
                  items.map((u) => (
                    <tr key={u.userId} className="hover:bg-surface-sunken/30">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-primary">
                          {u.firstName} {u.lastName}
                        </div>
                        <div className="text-[11px] text-muted">{u.email}</div>
                      </td>
                      <td className="py-3 px-3 text-primary">{u.tenantName}</td>
                      <td className="py-3 px-3">
                        <Badge variant={u.role === 'SUPER_ADMIN' ? 'brand' : 'neutral'}>
                          {u.role}
                        </Badge>
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-secondary">
                        {u.lastActiveAt ? u.lastActiveAt.slice(0, 10) : '—'}
                      </td>
                      <td className="py-3 px-3">
                        <Badge variant={u.isActive ? 'success' : 'danger'}>
                          {u.isActive ? 'Active' : 'Disabled'}
                        </Badge>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <Button variant="outline" size="xs" onClick={() => toggleActive(u)}>
                          <Power className="h-3.5 w-3.5 mr-1" />
                          {u.isActive ? 'Disable' : 'Enable'}
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between px-4 py-3 border-t border-subtle text-xs text-secondary">
              <span>
                Page {page} of {totalPages}
              </span>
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
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
