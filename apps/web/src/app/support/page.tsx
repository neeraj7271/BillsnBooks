'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Button,
  Card,
  CardContent,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  ErrorState,
  FormField,
  Input,
  LoadingState,
  PageHeader,
  Select,
  Tabs,
  TabsList,
  TabsTrigger,
  toast,
} from '@platform/ui';
import { LifeBuoy, Plus } from 'lucide-react';
import { apiClient, type SupportTicketSummary } from '@/lib/api-client';
import { useCompany } from '@/lib/company-context';
import {
  AttachmentPicker,
  CATEGORY_OPTIONS,
  PRIORITY_OPTIONS,
  PriorityBadge,
  StatusBadge,
  categoryLabel,
  textareaClass,
  when,
} from '@/components/support/support-ui';

export default function SupportPage() {
  return (
    <Suspense fallback={null}>
      <SupportList />
    </Suspense>
  );
}

function SupportList() {
  const router = useRouter();
  const search = useSearchParams();
  const [tab, setTab] = useState<'open' | 'closed'>('open');
  const [tickets, setTickets] = useState<SupportTicketSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(search.get('new') === '1');

  const load = useCallback(async () => {
    setError(null);
    setTickets(null);
    try {
      setTickets(await apiClient.listSupportTickets(tab));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Could not load tickets');
    }
  }, [tab]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="mx-auto max-w-5xl space-y-6 pb-12">
      <PageHeader
        title="Help & Support"
        subtitle="Ask the BillsnBooks team. We reply here and by email."
        actions={
          <Button variant="primary" onClick={() => setNewOpen(true)} leftIcon={<Plus className="h-4 w-4" />}>
            New ticket
          </Button>
        }
      />

      <Tabs value={tab} onValueChange={(v) => setTab(v as 'open' | 'closed')}>
        <TabsList>
          <TabsTrigger value="open">Open</TabsTrigger>
          <TabsTrigger value="closed">Resolved & closed</TabsTrigger>
        </TabsList>
      </Tabs>

      {error ? (
        <ErrorState error={error} onRetry={load} />
      ) : !tickets ? (
        <LoadingState rows={4} />
      ) : tickets.length === 0 ? (
        <EmptyState
          icon={<LifeBuoy className="h-8 w-8" />}
          title={tab === 'open' ? 'No open tickets' : 'Nothing here yet'}
          description={tab === 'open' ? 'Stuck on something? Open a ticket and we’ll help.' : 'Resolved and closed tickets appear here.'}
          action={
            tab === 'open' ? (
              <Button variant="primary" onClick={() => setNewOpen(true)} leftIcon={<Plus className="h-4 w-4" />}>
                New ticket
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Card>
          <CardContent className="p-0">
            <ul className="divide-y divide-subtle">
              {tickets.map((t) => (
                <li key={t.id}>
                  <Link href={`/support/${t.id}`} className="flex flex-col gap-1 px-5 py-4 hover:bg-surface-sunken sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        {t.unread && <span className="h-2 w-2 shrink-0 rounded-full bg-brand" aria-label="New reply" />}
                        <span className={`truncate text-sm ${t.unread ? 'font-bold' : 'font-medium'} text-primary`}>{t.subject}</span>
                      </div>
                      <div className="mt-0.5 text-xs text-muted">
                        {t.ref} · {categoryLabel(t.category)} · {t.createdByName} · updated {when(t.lastMessageAt)}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <PriorityBadge priority={t.priority} />
                      <StatusBadge status={t.status} />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <NewTicketDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        onCreated={(t) => {
          setNewOpen(false);
          router.push(`/support/${t.id}`);
        }}
      />
    </div>
  );
}

function NewTicketDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onCreated: (t: SupportTicketSummary) => void;
}) {
  const { activeCompanyId } = useCompany();
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState('TECHNICAL');
  const [priority, setPriority] = useState('NORMAL');
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const [attempted, setAttempted] = useState(false);

  useEffect(() => {
    if (open) {
      setSubject('');
      setBody('');
      setFiles([]);
      setCategory('TECHNICAL');
      setPriority('NORMAL');
      setAttempted(false);
    }
  }, [open]);

  const subjectError =
    attempted && subject.trim().length < 5
      ? `Subject must be at least 5 characters (${subject.trim().length}/5).`
      : undefined;
  const bodyError =
    attempted && body.trim().length < 10
      ? `Description must be at least 10 characters (${body.trim().length}/10).`
      : undefined;

  const submit = async () => {
    setAttempted(true);
    if (subject.trim().length < 5 || body.trim().length < 10) {
      return;
    }
    setSaving(true);
    try {
      const form = new FormData();
      form.append('subject', subject.trim());
      form.append('category', category);
      form.append('priority', priority);
      form.append('body', body.trim());
      if (activeCompanyId) form.append('companyId', activeCompanyId);
      form.append(
        'context',
        JSON.stringify({
          page: document.referrer ? new URL(document.referrer).pathname : '',
          userAgent: navigator.userAgent,
          screen: `${window.innerWidth}x${window.innerHeight}`,
        }),
      );
      for (const f of files) form.append('files', f);
      const t = await apiClient.createSupportTicket(form);
      toast.success(`Ticket ${t.ref} created. We’ll reply by email too.`);
      onCreated(t);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Could not create the ticket');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>New support ticket</DialogTitle>
          <DialogDescription>
            Tell us what happened and what you expected. Screenshots help us fix things faster.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <FormField label="Subject" required hint="Minimum 5 characters" error={subjectError}>
            <Input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} placeholder="e.g. GSTR-1 export shows wrong B2B total" />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Topic" required>
              <Select value={category} onValueChange={setCategory} options={CATEGORY_OPTIONS} />
            </FormField>
            <FormField label="How urgent is it?">
              <Select value={priority} onValueChange={setPriority} options={PRIORITY_OPTIONS} />
            </FormField>
          </div>
          <FormField label="Description" required hint="Minimum 10 characters. Steps you took, invoice or voucher numbers, and any error message." error={bodyError}>
            <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={7} maxLength={10000} className={textareaClass} />
          </FormField>
          <AttachmentPicker files={files} onChange={setFiles} />
          <p className="text-[11px] text-muted">
            Don’t include passwords or OTPs. Our team never asks for them.
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" onClick={submit} loading={saving} disabled={saving}>
            Send to support
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
