'use client';

import React, { useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  Button,
  Input,
  FormField,
  Badge,
  toast,
} from '@platform/ui';
import { Copy, Link2, MessageCircle, RefreshCw, Ban } from 'lucide-react';
import { apiClient, type WhatsAppMessage, type WhatsAppStatus } from '@/lib/api-client';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companyId: string;
  invoice: any;
  /** Template shown in the app, used for the shared link. */
  templateId: string;
}

const STATUS_LABEL: Record<WhatsAppMessage['status'], { label: string; variant: 'neutral' | 'success' | 'danger' | 'warning' | 'info' }> = {
  QUEUED: { label: 'Sending', variant: 'neutral' },
  SENT: { label: 'Sent', variant: 'info' },
  DELIVERED: { label: 'Delivered', variant: 'success' },
  READ: { label: 'Read', variant: 'success' },
  FAILED: { label: 'Failed', variant: 'danger' },
  SKIPPED: { label: 'Not sent', variant: 'warning' },
};

function when(iso: string | null) {
  return iso
    ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : '';
}

export function ShareInvoiceDialog({ open, onOpenChange, companyId, invoice, templateId }: Props) {
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [sending, setSending] = useState(false);
  const [linkBusy, setLinkBusy] = useState(false);
  const [history, setHistory] = useState<WhatsAppMessage[]>([]);
  const [status, setStatus] = useState<WhatsAppStatus | null>(null);

  const load = async () => {
    try {
      const [h, s] = await Promise.all([
        apiClient.listInvoiceWhatsAppMessages(companyId, invoice.id),
        apiClient.getWhatsAppStatus(),
      ]);
      setHistory(h || []);
      setStatus(s);
    } catch {
      // History is informational; the dialog still works without it.
    }
  };

  useEffect(() => {
    if (!open) return;
    setPhone(invoice?.party?.phone || '');
    setName(invoice?.party?.name || invoice?.partyNameSnapshot || '');
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, invoice?.id]);

  const send = async () => {
    setSending(true);
    try {
      await apiClient.sendInvoiceOnWhatsApp(companyId, invoice.id, { phone: phone.trim(), name: name.trim() });
      toast.success('Queued. The invoice PDF will be sent on WhatsApp in a moment.');
      await load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Could not send on WhatsApp');
    } finally {
      setSending(false);
    }
  };

  const copyLink = async () => {
    setLinkBusy(true);
    try {
      const link = await apiClient.createInvoiceShareLink(companyId, invoice.id);
      const url = templateId && templateId !== 'TALLY_CLASSIC' ? `${link.url}?t=${templateId}` : link.url;
      await navigator.clipboard.writeText(url);
      toast.success(
        `Link copied. It works until ${new Date(link.expiresAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}.`,
      );
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Could not create a link');
    } finally {
      setLinkBusy(false);
    }
  };

  const revoke = async () => {
    setLinkBusy(true);
    try {
      const r = await apiClient.revokeInvoiceShareLinks(companyId, invoice.id);
      toast.success(r.revoked ? `${r.revoked} link${r.revoked === 1 ? '' : 's'} withdrawn.` : 'There were no active links.');
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Could not withdraw links');
    } finally {
      setLinkBusy(false);
    }
  };

  const notLive = status && !status.live;
  const limitReached = status ? status.usedThisMonth >= status.monthlyLimit : false;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Send invoice {invoice?.invoiceNumber}</DialogTitle>
          <DialogDescription>
            Send the invoice PDF on WhatsApp, or copy a private link to it.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <section className="space-y-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-primary">
              <MessageCircle className="h-4 w-4 text-brand-text" aria-hidden /> WhatsApp
            </h3>
            {notLive && (
              <p className="rounded-lg bg-status-warning-subtle px-3 py-2 text-xs text-status-warning-text">
                WhatsApp sending isn&apos;t switched on for this server yet, so messages are recorded but not sent.
              </p>
            )}
            <FormField label="Customer's mobile number" required hint="10-digit Indian mobile, or + and country code.">
              <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="e.g. 98765 43210" inputMode="tel" />
            </FormField>
            <FormField label="Name in the message">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Customer" />
            </FormField>
            <p className="text-xs text-muted">
              Send only to customers who expect invoices from you on WhatsApp. They can reply STOP to stop all messages
              from this number.
              {status && ` ${status.usedThisMonth.toLocaleString('en-IN')} of ${status.monthlyLimit.toLocaleString('en-IN')} WhatsApp messages used this month.`}
            </p>
            <Button
              variant="primary"
              onClick={send}
              loading={sending}
              disabled={!phone.trim() || limitReached}
              leftIcon={<MessageCircle className="h-4 w-4" />}
            >
              Send on WhatsApp
            </Button>
          </section>

          <section className="space-y-2 border-t border-subtle pt-4">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-primary">
              <Link2 className="h-4 w-4 text-brand-text" aria-hidden /> Private link
            </h3>
            <p className="text-xs text-muted">Anyone with the link can view and print this invoice until it expires.</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={copyLink} loading={linkBusy} leftIcon={<Copy className="h-3.5 w-3.5" />}>
                Copy link
              </Button>
              <Button variant="ghost" size="sm" onClick={revoke} disabled={linkBusy} leftIcon={<Ban className="h-3.5 w-3.5" />}>
                Withdraw all links
              </Button>
            </div>
          </section>

          {history.length > 0 && (
            <section className="space-y-2 border-t border-subtle pt-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-primary">Sent on WhatsApp</h3>
                <Button variant="ghost" size="sm" onClick={load} leftIcon={<RefreshCw className="h-3.5 w-3.5" />}>
                  Refresh
                </Button>
              </div>
              <ul className="space-y-2">
                {history.map((m) => {
                  const s = STATUS_LABEL[m.status];
                  return (
                    <li key={m.id} className="rounded-lg border border-subtle px-3 py-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-primary">
                          {m.kind === 'PAYMENT_REMINDER' ? 'Payment reminder' : 'Invoice'} to {m.toPhone}
                        </span>
                        <Badge variant={s.variant}>{s.label}</Badge>
                      </div>
                      <div className="mt-1 text-muted">
                        {when(m.readAt || m.deliveredAt || m.sentAt || m.failedAt || m.createdAt)}
                        {m.errorMessage && <span className="block text-status-danger-text">{m.errorMessage}</span>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
