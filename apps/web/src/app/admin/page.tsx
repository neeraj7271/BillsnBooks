'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Badge,
  LoadingState,
  toast,
} from '@platform/ui';
import {
  Building2,
  Users,
  Inbox,
  Activity,
  CreditCard,
  AlertTriangle,
  History,
  ArrowRight,
  Shield,
} from 'lucide-react';
import { apiClient } from '@/lib/api-client';

export default function AdminOverviewPage() {
  const [stats, setStats] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiClient
      .adminGetOverview()
      .then((res) => setStats(res))
      .catch((e) => toast.error(e instanceof Error ? e.message : 'Platform admin access required'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <LoadingState variant="cards" rows={4} />;

  const kpis = [
    {
      label: 'Total Firms (Tenants)',
      value: stats?.totalTenants ?? 0,
      icon: Building2,
      tone: 'bg-brand-subtle text-brand-text',
      href: '/admin/tenants',
    },
    {
      label: 'Active Paid Plans',
      value: stats?.activeSubscriptions ?? 0,
      icon: CreditCard,
      tone: 'bg-status-success-subtle text-status-success-text',
      href: '/admin/tenants',
    },
    {
      label: 'Free Trials',
      value: stats?.trialingSubscriptions ?? 0,
      icon: Shield,
      tone: 'bg-status-info-subtle text-status-info-text',
      href: '/admin/tenants',
    },
    {
      label: 'Expired / Cancelled',
      value: stats?.expiredOrCancelled ?? 0,
      icon: AlertTriangle,
      tone: 'bg-status-warning-subtle text-status-warning-text',
      href: '/admin/tenants',
    },
    {
      label: 'Companies Across Platform',
      value: stats?.totalCompanies ?? 0,
      icon: Building2,
      tone: 'bg-surface-sunken text-primary',
      href: '/admin/tenants',
    },
    {
      label: 'Active Users',
      value: stats?.totalUsers ?? 0,
      icon: Users,
      tone: 'bg-surface-sunken text-primary',
      href: '/admin/users',
    },
    {
      label: 'Open Support Tickets',
      value: stats?.openSupportTickets ?? 0,
      icon: Inbox,
      tone: 'bg-brand-subtle text-brand-text',
      href: '/admin/support',
    },
    {
      label: 'Failed Outbox Jobs',
      value: stats?.failedOutbox ?? 0,
      icon: Activity,
      tone:
        (stats?.failedOutbox ?? 0) > 0
          ? 'bg-status-danger-subtle text-status-danger-text'
          : 'bg-status-success-subtle text-status-success-text',
      href: '/admin/system',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-primary">Platform Admin Overview</h1>
          <p className="text-xs text-secondary mt-0.5">
            Monitor firms, subscriptions, support queue, users, integrations, and security audit trails.
          </p>
        </div>
        <Badge variant="brand">SUPER_ADMIN</Badge>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((k) => {
          const Icon = k.icon;
          return (
            <Link key={k.label} href={k.href}>
              <Card className="hover:border-brand transition-colors h-full">
                <CardContent className="p-4 flex items-center justify-between">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                      {k.label}
                    </div>
                    <div className="text-2xl font-black text-primary mt-1">{k.value}</div>
                  </div>
                  <div className={`h-10 w-10 rounded-xl flex items-center justify-center ${k.tone}`}>
                    <Icon className="h-5 w-5" />
                  </div>
                </CardContent>
              </Card>
            </Link>
          );
        })}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {[
          {
            title: 'Firms & Billing Overrides',
            desc: 'Search all firms, inspect company/user counts, extend trials, or switch plans manually.',
            href: '/admin/tenants',
            icon: Building2,
          },
          {
            title: 'Support Queue',
            desc: 'Answer customer tickets, write internal notes, and manage ticket priority/status.',
            href: '/admin/support',
            icon: Inbox,
          },
          {
            title: 'Users & Platform Access',
            desc: 'Search users across all firms, activate/deactivate accounts, and inspect SUPER_ADMIN grants.',
            href: '/admin/users',
            icon: Users,
          },
          {
            title: 'System, Outbox & Messaging',
            desc: 'Check Cashfree, Seller GST, Email & WhatsApp readiness, send test messages, and retry failed outbox jobs.',
            href: '/admin/system',
            icon: Activity,
          },
          {
            title: 'Cross-Tenant Audit Logs',
            desc: 'Review security events, admin grants, and tenant activity across the platform.',
            href: '/admin/audit',
            icon: History,
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <Card key={card.href}>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <Icon className="h-4 w-4 text-brand-text" />
                  {card.title}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-xs text-secondary">{card.desc}</p>
                <Link
                  href={card.href}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-brand-text hover:underline"
                >
                  Open <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
