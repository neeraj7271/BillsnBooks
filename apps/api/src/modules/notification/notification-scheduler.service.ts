import { Injectable, Logger } from '@nestjs/common';
import { EntityManager, In } from 'typeorm';
import { UnitOfWorkService } from '../../infrastructure/persistence/unit-of-work/unit-of-work.service';
import { NotificationSettingOrmEntity } from '../../infrastructure/persistence/entities/notification-setting.orm-entity';
import { NotificationOrmEntity } from '../../infrastructure/persistence/entities/notification.orm-entity';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import { NotificationDispatchLogOrmEntity } from '../../infrastructure/persistence/entities/notification-dispatch-log.orm-entity';
import { InvoiceOrmEntity } from '../../infrastructure/persistence/entities/invoice.orm-entity';
import { ComplianceTaskOrmEntity } from '../../infrastructure/persistence/entities/compliance-task.orm-entity';
import { AccountingPeriodOrmEntity } from '../../infrastructure/persistence/entities/accounting-period.orm-entity';
import { UserOrmEntity } from '../../infrastructure/persistence/entities/user.orm-entity';
import { DocumentType, NotificationType, InvoiceStatus, TaskStatus, UserRole } from '@platform/shared-types';
import { queueMessageDelivery } from '../../infrastructure/outbox/message-outbox';
import { UNAVAILABLE_CHANNEL_REASON } from './message-delivery.service';

export interface DispatchSummary {
  scanDate: string;
  scannedInvoices: number;
  scannedTasks: number;
  /** Alerts raised (one per invoice/task/period and rule match). */
  dispatchedAlerts: number;
  /** Messages handed to the delivery queue (email). Sent shortly after by a worker. */
  queuedMessages: number;
  /** Channel messages deliberately not sent (no recipient, channel not set up, auto-send off). */
  skippedMessages: number;
  skippedDuplicates: number;
  details: string[];
}

const IST = 'Asia/Kolkata';

/** Today's date in India as YYYY-MM-DD, independent of the server's timezone. */
export function istToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: IST, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

function toYmd(value: string | Date): string {
  return typeof value === 'string' ? value.slice(0, 10) : istToday(value);
}

/** Whole days from `fromYmd` to `toYmd` (positive when `toYmd` is later). */
function daysBetween(fromYmd: string, toYmd: string): number {
  const [fy, fm, fd] = fromYmd.split('-').map(Number);
  const [ty, tm, td] = toYmd.split('-').map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000);
}

/**
 * Automatic customer-facing messages (email to the invoice's party) are off
 * unless AUTO_CUSTOMER_REMINDERS=true. The default notification rules have
 * email switched on, so without this switch every company would start emailing
 * its customers the moment a real email provider is configured.
 */
export function autoCustomerRemindersEnabled(): boolean {
  return (process.env.AUTO_CUSTOMER_REMINDERS || '').toLowerCase() === 'true';
}

@Injectable()
export class NotificationSchedulerService {
  private readonly logger = new Logger(NotificationSchedulerService.name);

  constructor(
    private readonly uow: UnitOfWorkService,
    private readonly whatsapp: WhatsAppService,
  ) {}

  /**
   * Scans one company's invoices, compliance tasks and periods against its
   * notification rules. In-app alerts are stored immediately; email messages
   * and WhatsApp messages are queued (via the outbox) and sent by a background
   * worker; SMS is recorded as SKIPPED until that channel exists.
   *
   * @param simulatedDateStr optional YYYY-MM-DD to scan "as of" another day.
   */
  async scanAndDispatchScheduledNotifications(
    tenantId: string,
    companyId: string,
    simulatedDateStr?: string,
  ): Promise<DispatchSummary> {
    const today = simulatedDateStr ? toYmd(simulatedDateStr) : istToday();
    const autoCustomer = autoCustomerRemindersEnabled();

    return this.uow.executeInTransaction(async (qr) => {
      const manager = qr.manager;
      const summary: DispatchSummary = {
        scanDate: today,
        scannedInvoices: 0,
        scannedTasks: 0,
        dispatchedAlerts: 0,
        queuedMessages: 0,
        skippedMessages: 0,
        skippedDuplicates: 0,
        details: [],
      };

      const settings = await manager.find(NotificationSettingOrmEntity, {
        where: { tenantId, companyId, isEnabled: true },
      });
      const settingsMap = new Map<string, NotificationSettingOrmEntity>();
      for (const s of settings) settingsMap.set(s.eventType, s);

      const defaultUserId = await this.pickDefaultUser(manager, tenantId);
      if (!defaultUserId) {
        summary.details.push('No active users found to notify.');
        return summary;
      }

      // An alert is identified by (record, rule, day offset): "invoice X, 3 days
      // overdue" fires once, however many times or on whatever date the scan
      // runs (including simulated dates). Matches idx_dispatch_dedupe.
      const alreadyAlerted = async (entityId: string, eventType: string, offset: number) =>
        Boolean(
          await manager.findOne(NotificationDispatchLogOrmEntity, {
            where: { tenantId, companyId, entityId, eventType, offsetDayTriggered: offset },
          }),
        );

      // ---- 1. Invoices: pre-due, due today, overdue --------------------------
      const openInvoices = await manager.find(InvoiceOrmEntity, {
        where: {
          tenantId,
          companyId,
          status: InvoiceStatus.ISSUED,
          // Only tax invoices are owed; proformas, challans and credit/debit notes are not chased.
          documentType: DocumentType.TAX_INVOICE,
        },
        relations: ['party'],
      });
      summary.scannedInvoices = openInvoices.length;

      const upcomingRule = settingsMap.get(NotificationType.INVOICE_DUE_UPCOMING);
      const dueTodayRule = settingsMap.get(NotificationType.INVOICE_DUE_TODAY);
      const overdueRule = settingsMap.get(NotificationType.INVOICE_OVERDUE);

      for (const inv of openInvoices) {
        if (!inv.dueDate) continue;
        const diffDays = daysBetween(today, toYmd(inv.dueDate as any));

        let matchedRule: NotificationSettingOrmEntity | undefined;
        let matchedOffset: number | null = null;
        let eventType: NotificationType | null = null;

        if (diffDays > 0 && upcomingRule?.offsetsDays?.includes(diffDays)) {
          matchedRule = upcomingRule;
          matchedOffset = diffDays;
          eventType = NotificationType.INVOICE_DUE_UPCOMING;
        } else if (diffDays === 0 && dueTodayRule?.offsetsDays?.includes(0)) {
          matchedRule = dueTodayRule;
          matchedOffset = 0;
          eventType = NotificationType.INVOICE_DUE_TODAY;
        } else if (diffDays < 0 && overdueRule?.offsetsDays?.includes(-diffDays)) {
          matchedRule = overdueRule;
          matchedOffset = -diffDays;
          eventType = NotificationType.INVOICE_OVERDUE;
        }
        if (!matchedRule || !eventType || matchedOffset === null) continue;

        if (await alreadyAlerted(inv.id, eventType, matchedOffset)) {
          summary.skippedDuplicates++;
          continue;
        }

        const partyName = inv.party?.name || 'Customer';
        const formattedAmount = `₹${Number(inv.totalAmount || 0).toLocaleString('en-IN')}`;
        let title: string;
        let msg: string;
        if (eventType === NotificationType.INVOICE_DUE_UPCOMING) {
          title = `Invoice #${inv.invoiceNumber} due in ${matchedOffset} days`;
          msg = `Invoice #${inv.invoiceNumber} for ${partyName} (${formattedAmount}) is due on ${inv.dueDate}.`;
        } else if (eventType === NotificationType.INVOICE_DUE_TODAY) {
          title = `Invoice #${inv.invoiceNumber} is due today`;
          msg = `Invoice #${inv.invoiceNumber} for ${partyName} (${formattedAmount}) is due today.`;
        } else {
          title = `Invoice #${inv.invoiceNumber} is ${matchedOffset} days overdue`;
          msg = `Invoice #${inv.invoiceNumber} for ${partyName} (${formattedAmount}) is ${matchedOffset} days overdue.`;
        }

        const base = {
          tenantId,
          companyId,
          eventType,
          entityType: 'INVOICE',
          entityId: inv.id,
          offsetDayTriggered: matchedOffset,
        };

        // In-app alert for the business itself.
        if (matchedRule.enableInApp) {
          await manager.save(
            NotificationOrmEntity,
            manager.create(NotificationOrmEntity, {
              tenantId, userId: defaultUserId, title, message: msg, type: eventType,
              entityType: 'INVOICE', entityId: inv.id, isRead: false,
            }),
          );
          await this.saveLog(manager, { ...base, recipientType: 'USER', recipientAddress: defaultUserId, channel: 'IN_APP', status: 'SENT', sentAt: new Date() });
        }

        // Customer-facing channels.
        const external: Array<{ channel: 'EMAIL' | 'WHATSAPP' | 'SMS'; address?: string | null }> = [];
        if (matchedRule.enableEmail) external.push({ channel: 'EMAIL', address: inv.party?.email });
        if (matchedRule.enableWhatsapp) external.push({ channel: 'WHATSAPP', address: inv.party?.phone });
        if (matchedRule.enableSms) external.push({ channel: 'SMS', address: inv.party?.phone });

        for (const { channel, address } of external) {
          const recipientAddress = (address || '').trim();
          let skipReason: string | null = null;
          if (UNAVAILABLE_CHANNEL_REASON[channel]) skipReason = UNAVAILABLE_CHANNEL_REASON[channel];
          else if (!autoCustomer) skipReason = 'Automatic customer reminders are turned off (AUTO_CUSTOMER_REMINDERS).';
          else if (!recipientAddress) skipReason = `The customer has no ${channel === 'EMAIL' ? 'email address' : 'phone number'}.`;

          const log = await this.saveLog(manager, {
            ...base,
            recipientType: 'PARTY',
            recipientAddress: recipientAddress || '(none)',
            channel,
            status: skipReason ? 'SKIPPED' : 'QUEUED',
            errorMessage: skipReason,
          });
          if (skipReason) {
            summary.skippedMessages++;
          } else if (channel === 'WHATSAPP') {
            const q = await this.whatsapp.queueReminder(manager, {
              tenantId,
              companyId,
              invoiceId: inv.id,
              phone: recipientAddress,
              sourceType: 'DISPATCH_LOG',
              sourceId: log.id,
              dueNote: eventType === NotificationType.INVOICE_OVERDUE ? 'overdue' : eventType === NotificationType.INVOICE_DUE_TODAY ? 'due today' : undefined,
            });
            if (q.queued) summary.queuedMessages++;
            else {
              await manager.update(NotificationDispatchLogOrmEntity, { id: log.id }, { status: 'SKIPPED', errorMessage: q.reason ?? 'Not sent' });
              summary.skippedMessages++;
            }
          } else {
            await queueMessageDelivery(manager, tenantId, 'DISPATCH_LOG', log.id);
            summary.queuedMessages++;
          }
        }

        summary.dispatchedAlerts++;
        summary.details.push(`${eventType} for invoice ${inv.invoiceNumber} (offset ${matchedOffset}d)`);
      }

      // ---- 2. Compliance tasks (in-app only) ----------------------------------
      const pendingTasks = await manager.find(ComplianceTaskOrmEntity, {
        where: { tenantId, status: In([TaskStatus.NOT_STARTED, TaskStatus.IN_PROGRESS]) },
      });
      summary.scannedTasks = pendingTasks.length;

      const taskUpcomingRule = settingsMap.get(NotificationType.COMPLIANCE_TASK_UPCOMING);
      const taskOverdueRule = settingsMap.get(NotificationType.COMPLIANCE_TASK_OVERDUE);

      for (const task of pendingTasks) {
        if (!task.dueDate) continue;
        const diffDays = daysBetween(today, toYmd(task.dueDate));

        let matchedOffset: number | null = null;
        let eventType: NotificationType | null = null;
        if (diffDays > 0 && taskUpcomingRule?.offsetsDays?.includes(diffDays)) {
          matchedOffset = diffDays;
          eventType = NotificationType.COMPLIANCE_TASK_UPCOMING;
        } else if (diffDays < 0 && taskOverdueRule?.offsetsDays?.includes(-diffDays)) {
          matchedOffset = -diffDays;
          eventType = NotificationType.COMPLIANCE_TASK_OVERDUE;
        }
        if (!eventType || matchedOffset === null) continue;
        const rule = settingsMap.get(eventType)!;

        if (await alreadyAlerted(task.id, eventType, matchedOffset)) {
          summary.skippedDuplicates++;
          continue;
        }

        const targetUser = task.assignedToUserId || defaultUserId;
        const title =
          eventType === NotificationType.COMPLIANCE_TASK_UPCOMING
            ? `Compliance task due in ${matchedOffset} days: ${task.title}`
            : `Overdue task: ${task.title} (${matchedOffset} days late)`;
        const msg = `Task '${task.title}' is due on ${task.dueDate}.`;

        if (rule.enableInApp) {
          await manager.save(
            NotificationOrmEntity,
            manager.create(NotificationOrmEntity, {
              tenantId, userId: targetUser, title, message: msg, type: eventType,
              entityType: 'COMPLIANCE_TASK', entityId: task.id, isRead: false,
            }),
          );
        }
        await this.saveLog(manager, {
          tenantId, companyId, eventType, entityType: 'COMPLIANCE_TASK', entityId: task.id,
          recipientType: 'USER', recipientAddress: targetUser, channel: 'IN_APP',
          offsetDayTriggered: matchedOffset,
          status: rule.enableInApp ? 'SENT' : 'SKIPPED',
          sentAt: rule.enableInApp ? new Date() : null,
          errorMessage: rule.enableInApp ? null : 'In-app alerts are turned off for this rule.',
        });

        summary.dispatchedAlerts++;
        summary.details.push(`${eventType} for task '${task.title}' (offset ${matchedOffset}d)`);
      }

      // ---- 3. Accounting periods approaching lock (in-app only) ---------------
      const periodRule = settingsMap.get(NotificationType.PERIOD_LOCK_APPROACHING);
      if (periodRule) {
        const periods = await manager.find(AccountingPeriodOrmEntity, {
          where: { tenantId, companyId, isLocked: false },
        });

        for (const p of periods) {
          if (!p.endDate) continue;
          const diffDays = daysBetween(today, toYmd(p.endDate));
          if (!(diffDays > 0 && periodRule.offsetsDays?.includes(diffDays))) continue;
          if (await alreadyAlerted(p.id, NotificationType.PERIOD_LOCK_APPROACHING, diffDays)) {
            summary.skippedDuplicates++;
            continue;
          }

          await manager.save(
            NotificationOrmEntity,
            manager.create(NotificationOrmEntity, {
              tenantId,
              userId: defaultUserId,
              title: `Period close approaching (${diffDays} days left)`,
              message: `Financial period ${p.periodName || p.id} ends on ${p.endDate}. Complete draft adjustments before closing.`,
              type: NotificationType.PERIOD_LOCK_APPROACHING,
              entityType: 'ACCOUNTING_PERIOD',
              entityId: p.id,
              isRead: false,
            }),
          );
          await this.saveLog(manager, {
            tenantId, companyId, eventType: NotificationType.PERIOD_LOCK_APPROACHING,
            entityType: 'ACCOUNTING_PERIOD', entityId: p.id, recipientType: 'USER',
            recipientAddress: defaultUserId, channel: 'IN_APP', offsetDayTriggered: diffDays,
            status: 'SENT', sentAt: new Date(),
          });

          summary.dispatchedAlerts++;
          summary.details.push(`PERIOD_LOCK_APPROACHING for period ${p.periodName} (${diffDays}d)`);
        }
      }

      if (summary.dispatchedAlerts > 0) {
        this.logger.log(
          `Scan ${today} company=${companyId}: ${summary.dispatchedAlerts} alerts, ` +
            `${summary.queuedMessages} queued, ${summary.skippedMessages} skipped`,
        );
      }
      return summary;
    });
  }

  /** The firm partner who joined first, else the first active user. */
  private async pickDefaultUser(manager: EntityManager, tenantId: string): Promise<string | null> {
    const partner = await manager.findOne(UserOrmEntity, {
      where: { tenantId, isActive: true, role: UserRole.FIRM_PARTNER },
      order: { createdAt: 'ASC' },
    });
    if (partner) return partner.id;
    const anyUser = await manager.findOne(UserOrmEntity, { where: { tenantId, isActive: true }, order: { createdAt: 'ASC' } });
    return anyUser?.id ?? null;
  }

  private async saveLog(
    manager: EntityManager,
    fields: Partial<NotificationDispatchLogOrmEntity>,
  ): Promise<NotificationDispatchLogOrmEntity> {
    return manager.save(NotificationDispatchLogOrmEntity, manager.create(NotificationDispatchLogOrmEntity, fields));
  }
}
