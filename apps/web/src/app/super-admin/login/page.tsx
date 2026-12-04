'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle, Button, Input, toast } from '@platform/ui';
import { Shield, Lock, Mail } from 'lucide-react';
import { superAdminApi } from '@/lib/super-admin-api';

export default function SuperAdminLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      toast.error('Enter your Super Admin email and password');
      return;
    }
    setLoading(true);
    try {
      await superAdminApi.login(email.trim(), password);
      toast.success('Signed in to Super Admin Console');
      router.replace('/super-admin');
    } catch (err: any) {
      toast.error(err?.message || 'Invalid Super Admin credentials');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-canvas px-4 py-12">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="h-12 w-12 rounded-2xl bg-brand text-inverse flex items-center justify-center shadow-sm">
            <Shield className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-primary">BillsNBooks Super Admin</h1>
          <p className="text-sm text-muted">
            Brand operator portal — manage clients, features, subscriptions &amp; payments.
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Operator Sign In</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-secondary">Operator Email</label>
                <div className="relative">
                  <Mail className="h-4 w-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                  <Input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="superadmin@billsnbooks.in"
                    className="pl-9"
                    autoComplete="email"
                    required
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-secondary">Password</label>
                <div className="relative">
                  <Lock className="h-4 w-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                  <Input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="pl-9"
                    autoComplete="current-password"
                    required
                  />
                </div>
              </div>

              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? 'Signing in...' : 'Sign In to Super Admin'}
              </Button>
            </form>
          </CardContent>
        </Card>

        <p className="text-center text-xs text-muted">
          Separate from client firm accounts. Managed via server CLI only.
        </p>
      </div>
    </div>
  );
}
