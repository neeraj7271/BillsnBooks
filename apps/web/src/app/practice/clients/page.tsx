'use client';
import { logger } from '@/lib/logger';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { Briefcase, Plus, RefreshCw, Search, CheckSquare, FileSpreadsheet } from 'lucide-react';
import {
  Button,
  Badge,
  Input,
  DataTable,
  type ColumnDef,
} from '@platform/ui';
import { apiClient } from '@/lib/api-client';
import { useTablePagination } from '@/hooks/use-table-pagination';
import { ClientDialog } from './client-dialog';
import { ClientStatsCards } from './client-stats-cards';

interface ClientItem {
  id: string;
  clientCode: string;
  companyName: string;
  primaryContactName: string;
  primaryContactEmail: string;
  engagementType: string;
  serviceTier: string;
  healthStatus: string;
  openTaskCount: number;
  pendingDocCount: number;
  createdAt: string;
}

export default function ClientsDirectoryPage() {
  const [clients, setClients] = useState<ClientItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [totalItems, setTotalItems] = useState(0);
  const [openOnboardModal, setOpenOnboardModal] = useState(false);

  const { page, pageSize, setPage, setPageSize } = useTablePagination({
    storageKey: 'practice_clients',
    defaultPageSize: 25,
  });

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchTerm.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [searchTerm, setPage]);

  const loadClients = async (targetPage = page, targetLimit = pageSize, targetSearch = debouncedSearch) => {
    setLoading(true);
    try {
      const data = await apiClient.listPracticeClients({
        search: targetSearch || undefined,
        page: targetPage,
        limit: targetLimit,
        paginated: true,
      });
      if (Array.isArray(data)) {
        setClients(data);
        setTotalItems(data.length);
      } else {
        setClients(data?.items || []);
        setTotalItems(data?.total ?? 0);
      }
    } catch (err: unknown) {
      logger.error('Failed to load practice clients', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadClients(page, pageSize, debouncedSearch);
  }, [page, pageSize, debouncedSearch]);

  const filteredClients = clients;

  const columns: ColumnDef<ClientItem>[] = [
    {
      header: 'Client',
      key: 'companyName',
      cell: (row) => (
        <div>
          <Link href={`/practice/clients/${row.id}`} className="font-bold text-brand-text hover:underline">
            {row.companyName}
          </Link>
          <div className="text-[11px] font-mono text-muted flex items-center gap-2">
            <span>{row.clientCode}</span>
            <Link href={`/practice/clients/${row.id}/vault`} className="text-secondary hover:text-primary underline">
              Vault
            </Link>
          </div>
        </div>
      ),
    },
    {
      header: 'Primary Contact',
      key: 'primaryContactName',
      cell: (row) => (
        <div>
          <div className="font-medium text-primary">{row.primaryContactName}</div>
          <div className="text-xs text-muted">{row.primaryContactEmail}</div>
        </div>
      ),
    },
    {
      header: 'Engagement',
      key: 'engagementType',
      cell: (row) => (
        <div className="flex flex-col gap-1">
          <span className="text-xs font-semibold text-secondary">
            {row.engagementType.replace('_', ' ')}
          </span>
          <span className="text-[10px] font-mono uppercase text-muted">
            Tier: {row.serviceTier}
          </span>
        </div>
      ),
    },
    {
      header: 'Compliance Health',
      key: 'healthStatus',
      cell: (row) => (
        <Badge
          variant={
            row.healthStatus === 'HEALTHY'
              ? 'success'
              : row.healthStatus === 'ACTION_REQUIRED'
              ? 'warning'
              : 'danger'
          }
          size="sm"
        >
          {row.healthStatus === 'HEALTHY' ? 'Healthy' : 'Action Needed'}
        </Badge>
      ),
    },
    {
      header: 'Tasks',
      key: 'openTaskCount',
      cell: (row) => (
        <Link
          href={`/practice/jobs?tab=tasks&clientId=${row.id}`}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-text hover:underline"
        >
          <CheckSquare className="h-3.5 w-3.5" />
          {row.openTaskCount} Open
        </Link>
      ),
    },
    {
      header: 'Documents',
      key: 'pendingDocCount',
      cell: (row) => (
        <Link
          href={`/practice/documents?clientId=${row.id}`}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-secondary hover:text-primary"
        >
          <FileSpreadsheet className="h-3.5 w-3.5" />
          {row.pendingDocCount} Pending
        </Link>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-black tracking-tight text-primary">
              CA Firm Practice Command
            </h1>
            <Badge variant="brand" size="sm">CA Practice</Badge>
          </div>
          <p className="mt-1 text-sm text-secondary">
            Multi-client governance, statutory task allocation, and client document portal.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => loadClients()}
            loading={loading}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => setOpenOnboardModal(true)}
            leftIcon={<Plus className="h-3.5 w-3.5" />}
            aria-label="New Client · Onboard Client"
          >
            New Client
          </Button>
        </div>
      </div>

      {/* KPI Stats */}
      <ClientStatsCards clients={clients} />

      {/* Search Bar */}
      <div className="flex items-center gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted" />
          <Input
            placeholder="Search by client name, code, contact..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-9"
          />
        </div>
      </div>

      {/* Data Table */}
      <DataTable
        columns={columns}
        data={filteredClients}
        loading={loading}
        page={page}
        pageSize={pageSize}
        totalItems={totalItems}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        storageKey="practice_clients"
        isFiltered={Boolean(searchTerm.trim())}
        onClearFilters={() => setSearchTerm('')}
        emptyTitle="No clients yet"
        emptyDescription="Invite a client to start their file."
        emptyAction={{ label: 'New Client', onClick: () => setOpenOnboardModal(true) }}
      />

      <ClientDialog
        open={openOnboardModal}
        onOpenChange={setOpenOnboardModal}
        onSuccess={loadClients}
      />
    </div>
  );
}
