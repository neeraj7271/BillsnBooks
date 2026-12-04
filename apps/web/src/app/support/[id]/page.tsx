'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Button, Card, CardContent, ConfirmDialog, ErrorState, LoadingState, toast } from '@platform/ui';
import { ArrowLeft, CheckCircle2, Send } from 'lucide-react';
import { apiClient, type SupportTicketDetail } from '@/lib/api-client';
import {
  AttachmentPicker,
  PriorityBadge,
  StatusBadge,
  SupportThread,
  categoryLabel,
  textareaClass,
  when,
} from '@/components/support/support-ui';

export default function SupportTicketPage() {
  const params = useParams();
  const id = String(params?.id || '');
  const [ticket, setTicket] = useState<SupportTicketDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);

  const load = useCallback(async () => {
    try {
      setTicket(await apiClient.getSupportTicket(id));
      setError(null);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Could not load the ticket');
    }
  }, [id]);

  useEffect(() => {
    if (id) load();
  }, [id, load]);

  const send = async () => {
    setSending(true);
    try {
      const form = new FormData();
      form.append('body', body.trim());
      for (const f of files) form.append('files', f);
      await apiClient.replySupportTicket(id, form);
      setBody('');
      setFiles([]);
      await load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Could not send');
    } finally {
      setSending(false);
    }
  };

  const close = async () => {
    try {
      await apiClient.closeSupportTicket(id);
      toast.success('Ticket closed. Glad it’s sorted.');
      await load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Could not close the ticket');
    } finally {
      setConfirmClose(false);
    }
  };

  if (error) return <ErrorState error={error} onRetry={load} className="mx-auto max-w-3xl" />;
  if (!ticket) return <LoadingState rows={5} className="mx-auto max-w-3xl" />;

  const closed = ticket.status === 'CLOSED';

  return (
    <div className="mx-auto max-w-3xl space-y-5 pb-12">
      <Link href="/support" className="inline-flex items-center gap-1 text-xs text-secondary hover:text-primary">
        <ArrowLeft className="h-3.5 w-3.5" /> All tickets
      </Link>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-primary">{ticket.subject}</h1>
          <p className="mt-1 text-xs text-muted">
            {ticket.ref} · {categoryLabel(ticket.category)} · opened by {ticket.createdByName} on {when(ticket.createdAt)}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <PriorityBadge priority={ticket.priority} />
          <StatusBadge status={ticket.status} />
        </div>
      </div>

      <SupportThread messages={ticket.messages} attachmentPath={(a) => `/v1/support/tickets/${id}/attachments/${a}`} />

      {closed ? (
        <Card>
          <CardContent className="py-4 text-sm text-secondary">
            This ticket is closed. If you need more help, <Link href="/support?new=1" className="text-brand-text underline">open a new ticket</Link> and mention {ticket.ref}.
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="space-y-3 pt-5">
            <label htmlFor="reply" className="text-sm font-medium text-primary">
              {ticket.status === 'RESOLVED' ? 'Still need help? Reply to reopen' : 'Reply'}
            </label>
            <textarea
              id="reply"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={5}
              maxLength={10000}
              className={textareaClass}
            />
            <AttachmentPicker files={files} onChange={setFiles} />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setConfirmClose(true)}
                leftIcon={<CheckCircle2 className="h-4 w-4" />}
              >
                My issue is solved
              </Button>
              <Button variant="primary" onClick={send} loading={sending} disabled={!body.trim()} leftIcon={<Send className="h-4 w-4" />}>
                Send
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <ConfirmDialog
        open={confirmClose}
        onOpenChange={setConfirmClose}
        title="Close this ticket?"
        description="You won't be able to reply after it's closed, but you can always open a new ticket."
        confirmLabel="Close ticket"
        onConfirm={close}
      />
    </div>
  );
}
