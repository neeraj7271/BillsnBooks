'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Shield,
  LayoutDashboard,
  Building2,
  Sliders,
  CreditCard,
  IndianRupee,
  Inbox,
  Users,
  Activity,
  History,
  LogOut,
  Menu,
  X,
} from 'lucide-react';
import { Button } from '@platform/ui';
import {
  getSuperAdminToken,
  getStoredSuperAdmin,
  superAdminApi,
  type SuperAdminProfile,
} from '@/lib/super-admin-api';

const NAV_ITEMS = [
  { label: 'Overview', href: '/super-admin', icon: LayoutDashboard },
  { label: 'Clients', href: '/super-admin/clients', icon: Building2 },
  { label: 'Features & Plans', href: '/super-admin/features', icon: Sliders },
  { label: 'Subscriptions', href: '/super-admin/subscriptions', icon: CreditCard },
  { label: 'Payments', href: '/super-admin/payments', icon: IndianRupee },
  { label: 'Support Queue', href: '/super-admin/support', icon: Inbox },
  { label: 'Client Users', href: '/super-admin/users', icon: Users },
  { label: 'System & Health', href: '/super-admin/system', icon: Activity },
  { label: 'Audit Logs', href: '/super-admin/audit', icon: History },
];

export default function SuperAdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const isLoginPage = pathname === '/super-admin/login';

  const [ready, setReady] = useState(false);
  const [profile, setProfile] = useState<SuperAdminProfile | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (isLoginPage) {
      setReady(true);
      return;
    }
    const token = getSuperAdminToken();
    if (!token) {
      router.replace('/super-admin/login');
      return;
    }
    const cached = getStoredSuperAdmin();
    if (cached) setProfile(cached);

    superAdminApi
      .me()
      .then((me) => {
        setProfile(me);
        setReady(true);
      })
      .catch(() => {
        superAdminApi.logout();
        router.replace('/super-admin/login');
      });
  }, [isLoginPage, router]);

  if (isLoginPage) {
    return <>{children}</>;
  }

  if (!ready) {
    return (
      <div className="min-h-screen w-full flex items-center justify-center bg-canvas">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-brand border-t-transparent" />
          <p className="text-xs text-muted font-medium">Verifying Super Admin session...</p>
        </div>
      </div>
    );
  }

  const isActive = (href: string) => {
    if (href === '/super-admin') return pathname === '/super-admin';
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  const handleLogout = () => {
    superAdminApi.logout();
    router.replace('/super-admin/login');
  };

  const navContent = (
    <div className="flex flex-col h-full bg-surface border-r border-border w-64">
      <div className="px-4 py-4 border-b border-border flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="h-9 w-9 rounded-xl bg-brand text-inverse flex items-center justify-center">
            <Shield className="h-4.5 w-4.5" />
          </div>
          <div>
            <div className="text-sm font-bold text-primary leading-tight">BillsNBooks</div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-brand-text">
              Super Admin
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1 rounded-md text-muted hover:text-primary"
          aria-label="Close navigation"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = isActive(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                active
                  ? 'bg-brand-subtle text-brand-text'
                  : 'text-secondary hover:bg-surface-hover hover:text-primary'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="p-3 border-t border-border space-y-2">
        {profile && (
          <div className="px-2 py-1.5 rounded-lg bg-surface-subtle">
            <div className="text-xs font-semibold text-primary truncate">{profile.name}</div>
            <div className="text-[11px] text-muted truncate">{profile.email}</div>
          </div>
        )}
        <Button variant="outline" size="sm" className="w-full justify-start" onClick={handleLogout}>
          <LogOut className="h-4 w-4 mr-2" />
          Sign Out
        </Button>
      </div>
    </div>
  );

  return (
    <div className="flex h-screen overflow-hidden bg-canvas text-primary">
      <aside className="hidden lg:block shrink-0 h-full">{navContent}</aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-canvas/80 backdrop-blur-sm" onClick={() => setMobileOpen(false)} />
          <div className="relative z-10 h-full">{navContent}</div>
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        <header className="h-14 shrink-0 border-b border-border bg-surface px-4 lg:px-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 rounded-lg border border-border text-secondary hover:text-primary"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <span className="text-xs font-semibold uppercase tracking-wider text-muted">
              Brand Control Center
            </span>
          </div>
          <div className="text-xs text-muted">
            Operator: <span className="font-medium text-primary">{profile?.email}</span>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-4 lg:p-6">
          <div className="max-w-7xl mx-auto">{children}</div>
        </main>
      </div>
    </div>
  );
}
