'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle, LoadingState, toast } from '@platform/ui';
import {
  Building2,
  CreditCard,
  Shield,
  IndianRupee,
  Inbox,
  Users,
  Activity,
  Sliders,
  ArrowRight,
  AlertTriangle,
} from 'lucide-react';
import { superAdminApi } from '@/lib/super-admin-api';

function formatInr(paise: number) {
  return `₹${(Number(paise || 0) / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

export default function SuperAdminOverviewPage() {
  const [stats, setStats] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    superAdminApi
      .getOverview()
      .then(setStats)
      .catch((e) => toast.error(e?.message || 'Failed to load overview'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <LoadingState variant="cards" rows={4} />;

  const kpis = [
    {
      label: 'Total Clients (Firms)',
      value: stats?.totalTenants ?? 0,
      icon: Building2,
      tone: 'bg-brand-subtle text-brand-text',
      href: '/super-admin/clients',
    },
    {
      label: 'Total Revenue Collected',
      value: formatInr(stats?.totalRevenuePaise ?? 0),
      icon: IndianRupee,
      tone: 'bg-status-success-subtle text-status-success-text',
      href: '/super-admin/payments',
    },
    {
      label: 'Active Paid Subscriptions',
      value: stats?.activeSubscriptions ?? 0,
      icon: CreditCard,
      tone: 'bg-status-success-subtle text-status-success-text',
      href: '/super-admin/subscriptions',
    },
    {
      label: 'Active Free Trials',
      value: stats?.trialingSubscriptions ?? 0,
      icon: Shield,
      tone: 'bg-status-info-subtle text-status-info-text',
      href: '/super-admin/subscriptions',
    },
    {
      label: 'Expired / Cancelled',
      value: stats?.expiredOrCancelled ?? 0,
      icon: AlertTriangle,
      tone: 'bg-status-warning-subtle text-status-warning-text',
      href: '/super-admin/subscriptions',
    },
    {
      label: 'Open Support Tickets',
      value: stats?.openSupportTickets ?? 0,
      icon: Inbox,
      tone: 'bg-status-info-subtle text-status-info-text',
      href: '/super-admin/support',
    },
    {
      label: 'Client Users',
      value: stats?.totalUsers ?? 0,
      icon: Users,
      tone: 'bg-brand-subtle text-brand-text',
      href: '/super-admin/users',
    },
    {
      label: 'Failed Outbox Jobs',
      value: stats?.failedOutbox ?? 0,
      icon: Activity,
      tone:
        (stats?.failedOutbox ?? 0) > 0
          ? 'bg-status-danger-subtle text-status-danger-text'
          : 'bg-status-success-subtle text-status-success-text',
      href: '/super-admin/system',
    },
  ];

  const shortcuts = [
    {
      title: 'Clients & Feature Overrides',
      desc: 'Inspect client firms, suspend/reactivate accounts, and toggle per-client features.',
      href: '/super-admin/clients',
      icon: Building2,
    },
    {
      title: 'Features & Plans',
      desc: 'Configure plan pricing, limits, global feature flags, and module access.',
      href: '/super-admin/features',
      icon: Sliders,
    },
    {
      title: 'Payments & Offline Receipts',
      desc: 'Track Cashfree orders, GST invoices, and record manual NEFT/UPI payments.',
      href: '/super-admin/payments',
      icon: IndianRupee,
    },
    {
      title: 'Subscriptions',
      desc: 'Upgrade, extend, or comp any client subscription and grace period.',
      href: '/super-admin/subscriptions',
      icon: CreditCard,
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-primary">Super Admin Overview</h1>
        <p className="text-sm text-muted">
          Brand-wide control over clients, features, subscriptions, payments, and support.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((k) => {
          const Icon = k.icon;
          return (
            <Link key={k.label} href={k.href}>
              <Card className="hover:border-brand transition-colors h-full">
                <CardContent className="p-4 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-muted">{k.label}</p>
                    <p className="text-2xl font-bold text-primary mt-1">{k.value}</p>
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
        {shortcuts.map((s) => {
          const Icon = s.icon;
          return (
            <Link key={s.href} href={s.href}>
              <Card className="hover:border-brand transition-colors h-full">
                <CardHeader className="pb-2 flex flex-row items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="h-8 w-8 rounded-lg bg-brand-subtle text-brand-text flex items-center justify-center">
                      <Icon className="h-4 w-4" />
                    </div>
                    <CardTitle className="text-base">{s.title}</CardTitle>
                  </div>
                  <ArrowRight className="h-4 w-4 text-muted" />
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-muted">{s.desc}</p>
                </CardContent>
              </Card>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
