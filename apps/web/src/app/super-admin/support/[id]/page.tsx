'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle, Button, Badge, toast } from '@platform/ui';
import { ArrowLeft, Send } from 'lucide-react';
import { superAdminApi } from '@/lib/super-admin-api';

export default function SuperAdminSupportTicketDetailPage() {
  const params = useParams<{ id: string }>();
  const ticketId = params?.id;

  const [ticket, setTicket] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [replyBody, setReplyBody] = useState('');
  const [internal, setInternal] = useState(false);
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    if (!ticketId) return;
    setLoading(true);
    try {
      const data = await superAdminApi.getSupportTicket(ticketId);
      setTicket(data);
    } catch (e: any) {
      toast.error(e?.message || 'Failed to load ticket');
    } finally {
      setLoading(false);
    }
  }, [ticketId]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyBody.trim() || !ticketId) return;
    setSending(true);
    try {
      await superAdminApi.replySupportTicket(ticketId, {
        body: replyBody.trim(),
        internal,
      });
      toast.success(internal ? 'Internal note added' : 'Reply sent to customer');
      setReplyBody('');
      setInternal(false);
      await load();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to send reply');
    } finally {
      setSending(false);
    }
  };

  const handleUpdate = async (patch: { status?: string; priority?: string; assign?: 'me' | 'none' }) => {
    if (!ticketId) return;
    try {
      await superAdminApi.updateSupportTicket(ticketId, patch);
      toast.success('Ticket updated');
      await load();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to update ticket');
    }
  };

  if (loading) {
    return <div className="py-12 text-center text-sm text-muted">Loading ticket...</div>;
  }

  if (!ticket) {
    return (
      <div className="space-y-4">
        <Link href="/super-admin/support" className="inline-flex items-center text-sm text-brand-text">
          <ArrowLeft className="h-4 w-4 mr-1" /> Back to Support Queue
        </Link>
        <div className="text-sm text-muted">Ticket not found.</div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <Link
          href="/super-admin/support"
          className="inline-flex items-center text-sm font-medium text-secondary hover:text-primary"
        >
          <ArrowLeft className="h-4 w-4 mr-1.5" />
          Back to Support Queue
        </Link>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => handleUpdate({ assign: 'me' })}>
            Assign to Me
          </Button>
          {ticket.status !== 'RESOLVED' && (
            <Button size="sm" variant="outline" onClick={() => handleUpdate({ status: 'RESOLVED' })}>
              Mark Resolved
            </Button>
          )}
          {ticket.status !== 'CLOSED' && (
            <Button size="sm" variant="outline" onClick={() => handleUpdate({ status: 'CLOSED' })}>
              Close Ticket
            </Button>
          )}
        </div>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono text-xs font-semibold text-brand-text">#{ticket.ticketNumber}</span>
            <CardTitle className="text-lg">{ticket.subject}</CardTitle>
            <Badge variant="info">{ticket.status}</Badge>
            <Badge variant="neutral">{ticket.priority}</Badge>
          </div>
          <div className="text-xs text-muted mt-1">
            Client: <span className="font-medium text-primary">{ticket.tenantName}</span> · From:{' '}
            {ticket.createdByEmail} · Assigned: {ticket.assignedToName || 'Unassigned'}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-3">
            {(ticket.messages || []).map((m: any) => (
              <div
                key={m.id}
                className={`p-3.5 rounded-lg border ${
                  m.isInternal
                    ? 'border-status-warning-border bg-status-warning-subtle'
                    : m.authorType === 'STAFF'
                    ? 'border-brand bg-brand-subtle/40'
                    : 'border-border bg-surface-subtle'
                }`}
              >
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-primary">{m.authorName}</span>
                    {m.isInternal && <Badge variant="warning">Internal Note</Badge>}
                    {!m.isInternal && m.authorType === 'STAFF' && <Badge variant="info">Super Admin</Badge>}
                  </div>
                  <span className="text-muted">{new Date(m.createdAt).toLocaleString('en-IN')}</span>
                </div>
                <div className="text-sm text-primary whitespace-pre-wrap">{m.body}</div>
              </div>
            ))}
          </div>

          <form onSubmit={handleSend} className="space-y-3 pt-2 border-t border-border">
            <textarea
              value={replyBody}
              onChange={(e) => setReplyBody(e.target.value)}
              rows={4}
              placeholder={internal ? 'Write an internal staff note (hidden from client)...' : 'Write a reply to the client...'}
              className="w-full rounded-lg border border-border bg-surface p-3 text-sm text-primary focus:outline-none focus:ring-2 focus:ring-brand"
            />
            <div className="flex items-center justify-between gap-4">
              <label className="flex items-center gap-2 text-xs text-secondary cursor-pointer">
                <input
                  type="checkbox"
                  checked={internal}
                  onChange={(e) => setInternal(e.target.checked)}
                />
                <span>Internal note (not visible to client)</span>
              </label>
              <Button type="submit" disabled={sending || !replyBody.trim()}>
                <Send className="h-3.5 w-3.5 mr-1.5" />
                {sending ? 'Sending...' : internal ? 'Add Internal Note' : 'Send Reply'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
