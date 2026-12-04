'use client';

import React, { useRef, useState } from 'react';
import { Badge, Button, toast } from '@platform/ui';
import { Paperclip, X, FileText, Lock } from 'lucide-react';
import { apiClient, type SupportMessage, type SupportStatus, type SupportTicketSummary } from '@/lib/api-client';

export const CATEGORY_OPTIONS = [
  { value: 'TECHNICAL', label: 'Something isn’t working' },
  { value: 'GST_ACCOUNTING', label: 'GST or accounting question' },
  { value: 'DATA_IMPORT', label: 'Importing data / Tally' },
  { value: 'BILLING', label: 'Plan, payment or invoice' },
  { value: 'ACCOUNT_ACCESS', label: 'Login or team access' },
  { value: 'FEATURE_REQUEST', label: 'Suggest a feature' },
  { value: 'OTHER', label: 'Something else' },
];

export const PRIORITY_OPTIONS = [
  { value: 'LOW', label: 'Low: a question, no rush' },
  { value: 'NORMAL', label: 'Normal' },
  { value: 'HIGH', label: 'High: blocking my work' },
  { value: 'URGENT', label: 'Urgent: nothing works / filing deadline today' },
];

export function categoryLabel(c: string) {
  return CATEGORY_OPTIONS.find((o) => o.value === c)?.label ?? c;
}

const STATUS: Record<SupportStatus, { label: string; staffLabel?: string; variant: 'info' | 'warning' | 'success' | 'neutral' | 'brand' }> = {
  OPEN: { label: 'Waiting for support', staffLabel: 'Open', variant: 'info' },
  IN_PROGRESS: { label: 'Support is working on it', staffLabel: 'In progress', variant: 'brand' },
  WAITING_ON_CUSTOMER: { label: 'Waiting for your reply', staffLabel: 'Waiting on customer', variant: 'warning' },
  RESOLVED: { label: 'Resolved', variant: 'success' },
  CLOSED: { label: 'Closed', variant: 'neutral' },
};

export function StatusBadge({ status, staff = false }: { status: SupportStatus; staff?: boolean }) {
  const s = STATUS[status];
  return <Badge variant={s.variant}>{(staff && s.staffLabel) || s.label}</Badge>;
}

export function PriorityBadge({ priority }: { priority: SupportTicketSummary['priority'] }) {
  if (priority === 'NORMAL') return null;
  const variant = priority === 'URGENT' ? 'danger' : priority === 'HIGH' ? 'warning' : 'neutral';
  return <Badge variant={variant}>{priority === 'LOW' ? 'Low' : priority === 'HIGH' ? 'High' : 'Urgent'}</Badge>;
}

export function when(iso: string | null | undefined) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function size(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** The conversation. `attachmentPath` builds the download URL for an attachment. */
export function SupportThread({
  messages,
  attachmentPath,
}: {
  messages: SupportMessage[];
  attachmentPath: (attachmentId: string) => string;
}) {
  return (
    <ol className="space-y-3">
      {messages.map((m) => {
        if (m.authorType === 'SYSTEM') {
          return (
            <li key={m.id} className="text-center text-xs text-muted py-1">
              {m.body} · {when(m.createdAt)}
            </li>
          );
        }
        const staff = m.authorType === 'STAFF';
        return (
          <li
            key={m.id}
            className={
              m.isInternal
                ? 'rounded-xl border border-dashed border-status-warning bg-status-warning-subtle p-4'
                : staff
                  ? 'rounded-xl border border-subtle bg-brand-subtle p-4'
                  : 'rounded-xl border border-subtle bg-surface p-4'
            }
          >
            <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-primary">{m.authorName}</span>
              {m.isInternal && (
                <span className="inline-flex items-center gap-1 font-medium text-status-warning-text">
                  <Lock className="h-3 w-3" aria-hidden /> Internal note (customer can’t see this)
                </span>
              )}
              <span className="text-muted">{when(m.createdAt)}</span>
            </div>
            <p className="whitespace-pre-wrap break-words text-sm text-primary">{m.body}</p>
            {m.attachments.length > 0 && (
              <ul className="mt-3 flex flex-wrap gap-2">
                {m.attachments.map((a) => (
                  <li key={a.id}>
                    <button
                      type="button"
                      onClick={() =>
                        apiClient
                          .downloadSupportAttachment(attachmentPath(a.id), a.fileName)
                          .catch((e) => toast.error(e instanceof Error ? e.message : 'Download failed'))
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-default bg-surface px-2.5 py-1 text-xs text-primary hover:bg-surface-sunken"
                    >
                      <FileText className="h-3.5 w-3.5 text-brand-text" aria-hidden />
                      {a.fileName} <span className="text-muted">({size(a.sizeBytes)})</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ol>
  );
}

const ACCEPT = '.pdf,.png,.jpg,.jpeg,.xlsx,.docx,.csv,.txt';
const MAX_FILES = 5;
const MAX_BYTES = 10 * 1024 * 1024;

/** File picker with the same limits the server enforces. */
export function AttachmentPicker({ files, onChange }: { files: File[]; onChange: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const add = (list: FileList | null) => {
    if (!list) return;
    const next = [...files];
    for (const f of Array.from(list)) {
      if (f.size > MAX_BYTES) {
        toast.error(`${f.name} is larger than 10 MB.`);
        continue;
      }
      if (next.length >= MAX_FILES) {
        toast.error(`You can attach up to ${MAX_FILES} files.`);
        break;
      }
      next.push(f);
    }
    onChange(next);
    if (input.current) input.current.value = '';
  };
  return (
    <div className="space-y-2">
      <input ref={input} type="file" multiple accept={ACCEPT} className="hidden" onChange={(e) => add(e.target.files)} />
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => input.current?.click()}
        leftIcon={<Paperclip className="h-3.5 w-3.5" />}
        disabled={files.length >= MAX_FILES}
      >
        Attach files
      </Button>
      <span className="ml-2 text-[11px] text-muted">Screenshots, PDF, Excel, Word, CSV · up to 5 files, 10 MB each</span>
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="inline-flex items-center gap-1 rounded-lg bg-surface-sunken px-2 py-1 text-xs">
              {f.name} <span className="text-muted">({size(f.size)})</span>
              <button
                type="button"
                aria-label={`Remove ${f.name}`}
                onClick={() => onChange(files.filter((_, j) => j !== i))}
                className="ml-1 text-muted hover:text-primary"
              >
                <X className="h-3 w-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export const textareaClass =
  'w-full rounded-lg border border-strong bg-surface p-3 text-sm text-primary focus:outline-hidden focus:ring-2 focus:ring-focus-ring';
