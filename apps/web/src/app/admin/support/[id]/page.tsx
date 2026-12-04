'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Button, Card, CardContent, CardHeader, CardTitle, ErrorState, LoadingState, Select, Switch, toast } from '@platform/ui';
import { ArrowLeft, Send } from 'lucide-react';
import { apiClient, type SupportTicketAdminDetail } from '@/lib/api-client';
import {
  AttachmentPicker,
  PRIORITY_OPTIONS,
  PriorityBadge,
  StatusBadge,
  SupportThread,
  categoryLabel,
  textareaClass,
  when,
} from '@/components/support/support-ui';

const STATUS_OPTIONS = [
  { value: 'OPEN', label: 'Open' },
  { value: 'IN_PROGRESS', label: 'In progress' },
  { value: 'WAITING_ON_CUSTOMER', label: 'Waiting on customer' },
  { value: 'RESOLVED', label: 'Resolved' },
  { value: 'CLOSED', label: 'Closed' },
];

const AFTER_REPLY = [
  { value: 'WAITING_ON_CUSTOMER', label: 'Send & wait for customer' },
  { value: 'IN_PROGRESS', label: 'Send & keep in progress' },
  { value: 'RESOLVED', label: 'Send & mark resolved' },
];

export default function SupportTicketStaffPage() {
  const params = useParams();
  const id = String(params?.id || '');
  const [t, setT] = useState<SupportTicketAdminDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [internal, setInternal] = useState(false);
  const [after, setAfter] = useState('WAITING_ON_CUSTOMER');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setT(await apiClient.adminGetSupportTicket(id));
      setError(null);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Could not load the ticket');
    }
  }, [id]);

  useEffect(() => {
    if (id) load();
  }, [id, load]);

  const update = async (patch: { status?: string; priority?: string; assign?: 'me' | 'none' }) => {
    setBusy(true);
    try {
      await apiClient.adminUpdateSupportTicket(id, patch);
      await load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Update failed');
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    setBusy(true);
    try {
      const form = new FormData();
      form.append('body', body.trim());
      form.append('internal', String(internal));
      if (!internal) form.append('status', after);
      for (const f of files) form.append('files', f);
      await apiClient.adminReplySupportTicket(id, form);
      toast.success(internal ? 'Internal note added.' : 'Reply sent. The customer is emailed.');
      setBody('');
      setFiles([]);
      await load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Could not send');
    } finally {
      setBusy(false);
    }
  };

  if (error) return <ErrorState error={error} onRetry={load} className="mx-auto max-w-5xl" />;
  if (!t) return <LoadingState rows={6} className="mx-auto max-w-5xl" />;

  return (
    <div className="mx-auto grid max-w-6xl gap-6 pb-12 lg:grid-cols-[1fr_300px]">
      <div className="space-y-5 min-w-0">
        <Link href="/admin/support" className="inline-flex items-center gap-1 text-xs text-secondary hover:text-primary">
          <ArrowLeft className="h-3.5 w-3.5" /> Support queue
        </Link>
        <div>
          <h1 className="text-xl font-semibold text-primary">{t.subject}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
            <span>
              {t.ref} · {categoryLabel(t.category)} · opened {when(t.createdAt)}
            </span>
            <StatusBadge status={t.status} staff />
            <PriorityBadge priority={t.priority} />
          </div>
        </div>

        <SupportThread messages={t.messages} attachmentPath={(a) => `/v1/admin/support/tickets/${id}/attachments/${a}`} />

        <Card className={internal ? 'border-status-warning' : undefined}>
          <CardContent className="space-y-3 pt-5">
            <div className="flex items-center justify-between">
              <label htmlFor="staff-reply" className="text-sm font-medium text-primary">
                {internal ? 'Internal note (only staff see this)' : `Reply to ${t.createdByName}`}
              </label>
              <label className="flex items-center gap-2 text-xs text-secondary">
                <Switch checked={internal} onCheckedChange={setInternal} /> Internal note
              </label>
            </div>
            <textarea id="staff-reply" value={body} onChange={(e) => setBody(e.target.value)} rows={6} maxLength={10000} className={textareaClass} />
            <AttachmentPicker files={files} onChange={setFiles} />
            <div className="flex flex-wrap items-center justify-end gap-2">
              {!internal && (
                <div className="w-56">
                  <Select value={after} onValueChange={setAfter} options={AFTER_REPLY} size="sm" />
                </div>
              )}
              <Button variant="primary" onClick={send} loading={busy} disabled={!body.trim()} leftIcon={<Send className="h-4 w-4" />}>
                {internal ? 'Add note' : 'Send reply'}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      <aside className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Customer</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            <div className="font-medium text-primary">{t.customer.tenantName}</div>
            <div className="text-secondary">{t.createdByName}</div>
            {t.createdByEmail && <div className="break-all text-xs text-secondary">{t.createdByEmail}</div>}
            {t.customer.companyName && <div className="text-xs text-muted">Company: {t.customer.companyName}</div>}
            <div className="pt-2 text-xs text-muted">
              Plan: {t.customer.planName} ({t.customer.subscriptionStatus.toLowerCase()})
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Ticket</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div>
              <div className="mb-1 text-xs text-muted">Status</div>
              <Select value={t.status} onValueChange={(v) => update({ status: v })} options={STATUS_OPTIONS} size="sm" disabled={busy} />
            </div>
            <div>
              <div className="mb-1 text-xs text-muted">Priority</div>
              <Select value={t.priority} onValueChange={(v) => update({ priority: v })} options={PRIORITY_OPTIONS} size="sm" disabled={busy} />
            </div>
            <div>
              <div className="mb-1 text-xs text-muted">Assigned to</div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-secondary">{t.assignedToName || 'Unassigned'}</span>
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => update({ assign: t.assignedToUserId ? 'none' : 'me' })}>
                  {t.assignedToUserId ? 'Unassign' : 'Assign to me'}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {Object.keys(t.context || {}).length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Sent from</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 break-words text-xs text-secondary">
              {t.context.page && <div>Page: {t.context.page}</div>}
              {t.context.screen && <div>Screen: {t.context.screen}</div>}
              {t.context.userAgent && <div className="text-muted">{t.context.userAgent}</div>}
            </CardContent>
          </Card>
        )}
      </aside>
    </div>
  );
}
