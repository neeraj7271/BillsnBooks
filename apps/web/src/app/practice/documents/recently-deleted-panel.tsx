'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import { Button, toast } from '@platform/ui';
import { apiClient, type RecentlyDeletedFile } from '@/lib/api-client';

function size(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}

function daysLeft(iso: string | null): number {
  return iso ? Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000)) : 0;
}

/**
 * Deleted vault files that can still be restored. Collapsed by default; shows
 * nothing at all when the bin is empty.
 */
export function RecentlyDeletedPanel({
  clientId,
  refreshKey,
  onRestored,
}: {
  clientId: string;
  /** Change it to reload (e.g. after a delete). */
  refreshKey: number;
  onRestored: () => void;
}) {
  const [items, setItems] = useState<RecentlyDeletedFile[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    apiClient
      .listRecentlyDeletedVaultFiles(clientId)
      .then(setItems)
      .catch(() => setItems([]));
  }, [clientId]);

  useEffect(load, [load, refreshKey]);

  if (items.length === 0) return null;

  const restore = async (f: RecentlyDeletedFile) => {
    setBusy(f.id);
    try {
      await apiClient.restoreDeletedVaultFile(f.id);
      toast.success(`Restored ${f.fileName}`);
      load();
      onRestored();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not restore the file');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-xl border border-subtle bg-surface shadow-card">
      <button
        type="button"
        className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-semibold text-secondary"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <span className="flex items-center gap-2">
          <Trash2 className="h-3.5 w-3.5" /> Recently deleted ({items.length})
        </span>
        <span className="font-normal text-muted">
          Deleted files can be restored for a limited time and don&apos;t count towards your storage. {open ? 'Hide' : 'Show'}
        </span>
      </button>
      {open && (
        <ul className="divide-y divide-subtle border-t border-subtle">
          {items.map((f) => {
            const left = daysLeft(f.purgeAfter);
            return (
              <li key={f.id} className="flex items-center justify-between gap-3 px-4 py-2 text-xs">
                <div className="min-w-0">
                  <div className="truncate font-medium text-primary">{f.fileName}</div>
                  <div className="text-muted">
                    {f.folderName ? `${f.folderName} · ` : ''}
                    {size(f.sizeBytes)}
                    {f.versions > 1 ? ` · ${f.versions} versions` : ''} · permanently deleted in {left} day
                    {left === 1 ? '' : 's'}
                  </div>
                </div>
                <Button size="sm" variant="outline" loading={busy === f.id} disabled={busy !== null} onClick={() => restore(f)}>
                  <RotateCcw className="mr-1 h-3.5 w-3.5" /> Restore
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
