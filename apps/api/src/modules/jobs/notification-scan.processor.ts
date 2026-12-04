import { Logger } from '@nestjs/common';
import { SupportService } from '../support/support.service';
import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { UnitOfWorkService } from '../../infrastructure/persistence/unit-of-work/unit-of-work.service';
import { NotificationSchedulerService, istToday } from '../notification/notification-scheduler.service';
import { BillingService } from '../billing/billing.service';
import { FileStorageService } from '../storage/file-storage.service';
import { vaultTrashDays } from '../practice/document-vault.service';
import { QUEUE_NOTIFICATION_SCAN, intEnv } from './jobs.config';

export const FAN_OUT_JOB = 'fan-out';
export const SCAN_COMPANY_JOB = 'scan-company';
export const BILLING_REMINDERS_JOB = 'billing-reminders';
export const VAULT_PURGE_JOB = 'vault-purge';
export const SUPPORT_AUTO_CLOSE_JOB = 'support-auto-close';

interface ScanCompanyData {
  tenantId: string;
  companyId: string;
  scanDate: string;
}

/**
 * Daily notification scan. The scheduled "fan-out" job lists every active
 * company (across tenants, through a narrow SECURITY DEFINER helper) and adds
 * one small job per company, so a firm with 1,000 client companies becomes
 * 1,000 independent, retryable jobs rather than one long transaction.
 */
@Processor(QUEUE_NOTIFICATION_SCAN, { concurrency: intEnv('SCAN_CONCURRENCY', 3) })
export class NotificationScanProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationScanProcessor.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly scheduler: NotificationSchedulerService,
    private readonly billing: BillingService,
    private readonly storage: FileStorageService,
    private readonly uow: UnitOfWorkService,
    private readonly support: SupportService,
    @InjectQueue(QUEUE_NOTIFICATION_SCAN) private readonly scanQueue: Queue,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    if (job.name === FAN_OUT_JOB) return this.fanOut();
    if (job.name === SCAN_COMPANY_JOB) return this.scanCompany(job.data as ScanCompanyData);
    if (job.name === BILLING_REMINDERS_JOB) return this.billingReminders();
    if (job.name === VAULT_PURGE_JOB) return this.purgeDeletedFiles();
    if (job.name === SUPPORT_AUTO_CLOSE_JOB) return this.support.autoCloseResolved();
    throw new Error(`Unknown job ${job.name}`);
  }

  private async fanOut(): Promise<{ companies: number; scanDate: string }> {
    const scanDate = istToday();
    const rows: Array<{ tenant_id: string; company_id: string }> = await this.dataSource.query(
      `SELECT * FROM jobs_list_active_companies()`,
    );
    for (let i = 0; i < rows.length; i += 500) {
      await this.scanQueue.addBulk(
        rows.slice(i, i + 500).map((r) => ({
          name: SCAN_COMPANY_JOB,
          data: { tenantId: r.tenant_id, companyId: r.company_id, scanDate } satisfies ScanCompanyData,
          opts: {
            // One scan per company per day, even if the fan-out runs twice.
            jobId: `scan-${r.company_id}-${scanDate}`,
            attempts: 3,
            backoff: { type: 'exponential', delay: 60_000 },
            removeOnComplete: { age: 3 * 86400 },
            removeOnFail: { age: 14 * 86400 },
          },
        })),
      );
    }
    this.logger.log(`Notification scan ${scanDate}: queued ${rows.length} companies`);
    return { companies: rows.length, scanDate };
  }

  /**
   * Subscription renewal emails (7, 3 and 1 days before the end, on the day,
   * and during grace). Each tenant is handled on its own; one failure does not
   * stop the rest, and a tenant is never emailed twice for the same day.
   */
  private async billingReminders(): Promise<{ checked: number; sent: number; failed: number }> {
    const now = Date.now();
    const rows: Array<{ tenant_id: string }> = await this.dataSource.query(
      `SELECT * FROM billing_list_subscriptions_ending($1, $2)`,
      [new Date(now - 31 * 86_400_000), new Date(now + 8 * 86_400_000)],
    );
    let sent = 0;
    let failed = 0;
    for (const r of rows) {
      try {
        const result = await UnitOfWorkService.runWithContext({ tenantId: r.tenant_id }, () =>
          this.billing.sendRenewalReminderIfDue(r.tenant_id),
        );
        if (result) sent++;
      } catch (err) {
        failed++;
        this.logger.error(`Renewal reminder failed for tenant ${r.tenant_id}: ${(err as Error)?.message || err}`);
      }
    }
    this.logger.log(`Billing reminders: ${rows.length} subscriptions checked, ${sent} emailed, ${failed} failed`);
    return { checked: rows.length, sent, failed };
  }

  /**
   * Permanently removes the stored objects of vault files deleted more than
   * VAULT_TRASH_DAYS ago. The database rows stay (marked purged_at) so the audit
   * trail still shows what existed. Runs in batches until nothing is left.
   */
  private async purgeDeletedFiles(): Promise<{ purged: number; failed: number }> {
    const before = new Date(Date.now() - vaultTrashDays() * 86_400_000);
    let purged = 0;
    let failed = 0;
    const failedIds = new Set<string>();
    for (;;) {
      const rows: Array<{ tenant_id: string; id: string; storage_key: string }> = await this.dataSource.query(
        `SELECT * FROM vault_list_purgeable($1, $2)`,
        [before, 200],
      );
      const todo = rows.filter((r) => !failedIds.has(r.id));
      if (todo.length === 0) break;
      for (const r of todo) {
        try {
          await this.storage.delete(r.storage_key);
          await UnitOfWorkService.runWithContext({ tenantId: r.tenant_id }, () =>
            this.uow.executeInTransaction((qr) =>
              qr.query(`UPDATE document_files SET purged_at = now() WHERE id = $1 AND purged_at IS NULL`, [r.id]),
            ),
          );
          purged++;
        } catch (err) {
          failed++;
          failedIds.add(r.id);
          this.logger.error(`Purge failed for file ${r.id}: ${(err as Error)?.message || err}`);
        }
      }
    }
    this.logger.log(`Vault purge (deleted before ${before.toISOString()}): ${purged} purged, ${failed} failed`);
    return { purged, failed };
  }

  private scanCompany(data: ScanCompanyData) {
    return UnitOfWorkService.runWithContext({ tenantId: data.tenantId }, () =>
      this.scheduler.scanAndDispatchScheduledNotifications(data.tenantId, data.companyId, data.scanDate),
    );
  }
}
