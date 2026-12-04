const API_BASE =
  (typeof window !== 'undefined' ? process.env.NEXT_PUBLIC_API_URL : process.env.NEXT_PUBLIC_API_URL) ||
  'http://localhost:4000';

const TOKEN_KEY = 'bnb_super_admin_token';
const PROFILE_KEY = 'bnb_super_admin_profile';

export interface SuperAdminProfile {
  id: string;
  email: string;
  name: string;
  role: 'SUPER_ADMIN';
  lastLoginAt?: string | null;
}

export function getSuperAdminToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function getStoredSuperAdmin(): SuperAdminProfile | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setSuperAdminSession(token: string, profile: SuperAdminProfile) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
}

export function clearSuperAdminSession() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(PROFILE_KEY);
}

async function saRequest<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getSuperAdminToken();
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (init.body && !(init.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  const json = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) {
    if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/super-admin/login')) {
      clearSuperAdminSession();
      window.location.replace('/super-admin/login');
    }
    throw new Error(json?.message || 'Super Admin authentication required');
  }
  if (!res.ok) {
    throw new Error(json?.message || `Request failed (${res.status})`);
  }
  return (json?.data !== undefined ? json.data : json) as T;
}

function qs(params: Record<string, any>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export const superAdminApi = {
  async login(email: string, password: string) {
    const data = await saRequest<{ accessToken: string; superAdmin: SuperAdminProfile }>(
      '/v1/super-admin/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      },
    );
    setSuperAdminSession(data.accessToken, data.superAdmin);
    return data;
  },

  logout() {
    clearSuperAdminSession();
  },

  me() {
    return saRequest<SuperAdminProfile>('/v1/super-admin/auth/me');
  },

  getOverview() {
    return saRequest('/v1/super-admin/overview');
  },

  listClients(params: { search?: string; status?: string; page?: number; pageSize?: number } = {}) {
    return saRequest(`/v1/super-admin/clients${qs(params)}`);
  },

  getClientDetail(tenantId: string) {
    return saRequest(`/v1/super-admin/clients/${tenantId}`);
  },

  suspendClient(tenantId: string, isSuspended: boolean, reason?: string) {
    return saRequest(`/v1/super-admin/clients/${tenantId}/suspend`, {
      method: 'POST',
      body: JSON.stringify({ isSuspended, reason }),
    });
  },

  setClientFeature(tenantId: string, featureKey: string, enabled: boolean, notes?: string) {
    return saRequest(`/v1/super-admin/clients/${tenantId}/features`, {
      method: 'POST',
      body: JSON.stringify({ featureKey, enabled, notes }),
    });
  },

  clearClientFeature(tenantId: string, featureKey: string) {
    return saRequest(`/v1/super-admin/clients/${tenantId}/features/${encodeURIComponent(featureKey)}`, {
      method: 'DELETE',
    });
  },

  updateClientSubscription(
    tenantId: string,
    body: {
      planCode?: string;
      status?: 'TRIALING' | 'ACTIVE' | 'CANCELLED';
      currentPeriodEnd?: string;
      graceDays?: number;
      notes?: string;
    },
  ) {
    return saRequest(`/v1/super-admin/billing/tenants/${tenantId}/subscription`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  listPlans() {
    return saRequest('/v1/super-admin/plans');
  },

  updatePlan(code: string, body: any) {
    return saRequest(`/v1/super-admin/plans/${encodeURIComponent(code)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },

  listFeatures() {
    return saRequest('/v1/super-admin/features');
  },

  toggleGlobalFeature(featureKey: string, isGloballyEnabled: boolean) {
    return saRequest(`/v1/super-admin/features/${encodeURIComponent(featureKey)}`, {
      method: 'PATCH',
      body: JSON.stringify({ isGloballyEnabled }),
    });
  },

  listPayments(params: { search?: string; status?: string; page?: number; pageSize?: number } = {}) {
    return saRequest(`/v1/super-admin/payments${qs(params)}`);
  },

  recordOfflinePayment(body: {
    tenantId: string;
    planCode: string;
    billingCycle: 'MONTHLY' | 'YEARLY';
    amountPaise: number;
    reference: string;
    notes?: string;
  }) {
    return saRequest('/v1/super-admin/payments/offline', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  listUsers(params: { search?: string; role?: string; page?: number; pageSize?: number } = {}) {
    return saRequest(`/v1/super-admin/users${qs(params)}`);
  },

  setUserStatus(userId: string, isActive: boolean) {
    return saRequest(`/v1/super-admin/users/${userId}/status`, {
      method: 'POST',
      body: JSON.stringify({ isActive }),
    });
  },

  getSystemHealth() {
    return saRequest('/v1/super-admin/system');
  },

  retryOutbox() {
    return saRequest('/v1/super-admin/system/outbox/retry', { method: 'POST' });
  },

  sendWhatsAppTest(phone: string) {
    return saRequest('/v1/super-admin/whatsapp/test', {
      method: 'POST',
      body: JSON.stringify({ phone }),
    });
  },

  listAuditLogs(params: { search?: string; page?: number; pageSize?: number } = {}) {
    return saRequest(`/v1/super-admin/audit${qs(params)}`);
  },

  listSupportTickets(params: { status?: string; search?: string; page?: number; pageSize?: number } = {}) {
    return saRequest(`/v1/super-admin/support/tickets${qs(params)}`);
  },

  getSupportTicket(id: string) {
    return saRequest(`/v1/super-admin/support/tickets/${id}`);
  },

  replySupportTicket(id: string, body: { body: string; internal?: boolean; status?: string }, files: File[] = []) {
    const fd = new FormData();
    fd.append('body', body.body);
    if (body.internal !== undefined) fd.append('internal', String(body.internal));
    if (body.status) fd.append('status', body.status);
    for (const f of files) fd.append('files', f);
    return saRequest(`/v1/super-admin/support/tickets/${id}/messages`, {
      method: 'POST',
      body: fd,
    });
  },

  updateSupportTicket(id: string, body: { status?: string; priority?: string; assign?: 'me' | 'none' }) {
    return saRequest(`/v1/super-admin/support/tickets/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },
};
