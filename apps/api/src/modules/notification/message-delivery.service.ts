import { Injectable, Logger } from '@nestjs/common';
import { NotificationType, ReminderStatus } from '@platform/shared-types';
import { UnitOfWorkService } from '../../infrastructure/persistence/unit-of-work/unit-of-work.service';
import { NotificationDispatchLogOrmEntity } from '../../infrastructure/persistence/entities/notification-dispatch-log.orm-entity';
import { CollectionReminderOrmEntity } from '../../infrastructure/persistence/entities/collection-reminder.orm-entity';
import { InvoiceOrmEntity } from '../../infrastructure/persistence/entities/invoice.orm-entity';
import { CompanyOrmEntity } from '../../infrastructure/persistence/entities/company.orm-entity';
import { DeliveryKind } from '../../infrastructure/outbox/message-outbox';
import { EmailService } from '../email/email.service';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import { EmailSendResult } from '../email/email.types';
import {
  collectionReminderEmail,
  genericNotificationEmail,
  invoiceReminderEmail,
  InvoiceReminderKind,
  testNotificationEmail,
} from '../email/email-templates';

export type DeliveryOutcome = 'SENT' | 'SKIPPED' | 'FAILED' | 'RETRY' | 'ALREADY_DONE';

interface Built {
  channel: string;
  to: string;
  subject: string;
  html: string;
}

/** Channels that have no provider yet. (WhatsApp is delivered by WhatsAppService.) */
export const UNAVAILABLE_CHANNEL_REASON: Record<string, string> = {
  SMS: 'SMS delivery is not set up yet.',
};

/**
 * Delivers one queued message (a notification dispatch log or a collection
 * reminder) and records what really happened. Runs in a background worker:
 * the tenant context is set from the job, so row-level security still applies.
 */
@Injectable()
export class MessageDeliveryService {
  private readonly logger = new Logger(MessageDeliveryService.name);

  constructor(
    private readonly uow: UnitOfWorkService,
    private readonly email: EmailService,
    private readonly whatsapp: WhatsAppService,
  ) {}

  async deliver(tenantId: string, kind: DeliveryKind, id: string, isFinalAttempt: boolean): Promise<DeliveryOutcome> {
    if (kind === 'WHATSAPP_MESSAGE') return this.whatsapp.deliver(tenantId, id, isFinalAttempt);
    return UnitOfWorkService.runWithContext({ tenantId }, async () => {
      const built = await this.uow.executeInTransaction((qr) =>
        kind === 'DISPATCH_LOG' ? this.buildDispatch(qr.manager, id) : this.buildReminder(qr.manager, id),
      );
      if (built === 'ALREADY_DONE') return 'ALREADY_DONE';
      if (typeof built === 'string') {
        await this.record(kind, id, { status: 'SKIPPED', error: built });
        return 'SKIPPED';
      }

      const result = await this.send(built);

      if (result.status === 'ACCEPTED') {
        await this.record(kind, id, { status: 'SENT', result });
        return 'SENT';
      }
      if (result.status === 'LOGGED') {
        await this.record(kind, id, {
          status: 'SKIPPED',
          error: 'Email provider is "log" (development): the message was written to the API log, not sent.',
          result,
        });
        return 'SKIPPED';
      }
      if (!isFinalAttempt) {
        this.logger.warn(`Delivery of ${kind} ${id} failed, will retry: ${result.error}`);
        return 'RETRY';
      }
      await this.record(kind, id, { status: 'FAILED', error: result.error || 'Delivery failed', result });
      return 'FAILED';
    });
  }

  private async send(built: Built): Promise<EmailSendResult> {
    if (built.channel !== 'EMAIL') {
      return { status: 'FAILED', provider: 'none', error: `Unsupported channel ${built.channel}` };
    }
    return this.email.send({ to: [built.to], subject: built.subject, html: built.html });
  }

  /** Returns the message to send, a reason to skip it, or ALREADY_DONE. */
  private async buildDispatch(manager: any, id: string): Promise<Built | string | 'ALREADY_DONE'> {
    const log = await manager.findOne(NotificationDispatchLogOrmEntity, { where: { id } });
    if (!log || log.status !== 'QUEUED') return 'ALREADY_DONE';
    if (UNAVAILABLE_CHANNEL_REASON[log.channel]) return UNAVAILABLE_CHANNEL_REASON[log.channel];
    // WhatsApp rows are delivered through whatsapp_messages (kind WHATSAPP_MESSAGE), never here.
    if (log.channel !== 'EMAIL') return `Channel ${log.channel} cannot be delivered.`;

    const company = await manager.findOne(CompanyOrmEntity, { where: { id: log.companyId } });
    const companyName = company?.tradeName || company?.legalName || 'Your supplier';

    if (log.eventType === NotificationType.TEST_NOTIFICATION) {
      return { channel: 'EMAIL', to: log.recipientAddress, ...testNotificationEmail({ companyName }) };
    }

    const invoiceKinds: Record<string, InvoiceReminderKind> = {
      [NotificationType.INVOICE_DUE_UPCOMING]: 'UPCOMING',
      [NotificationType.INVOICE_DUE_TODAY]: 'DUE_TODAY',
      [NotificationType.INVOICE_OVERDUE]: 'OVERDUE',
    };
    const invoiceKind = invoiceKinds[log.eventType];
    if (invoiceKind && log.entityType === 'INVOICE') {
      const inv = await manager.findOne(InvoiceOrmEntity, { where: { id: log.entityId }, relations: ['party'] });
      if (!inv) return 'The invoice no longer exists.';
      if (inv.status !== 'ISSUED') return `The invoice is now ${inv.status}; reminder not needed.`;
      return {
        channel: 'EMAIL',
        to: log.recipientAddress,
        ...invoiceReminderEmail({
          kind: invoiceKind,
          days: log.offsetDayTriggered,
          companyName,
          partyName: inv.party?.name || 'Customer',
          invoiceNumber: inv.invoiceNumber,
          invoiceDate: String(inv.invoiceDate),
          dueDate: String(inv.dueDate),
          amount: Number(inv.totalAmount || 0),
        }),
      };
    }

    return {
      channel: 'EMAIL',
      to: log.recipientAddress,
      ...genericNotificationEmail({ title: String(log.eventType).replace(/_/g, ' '), message: companyName }),
    };
  }

  private async buildReminder(manager: any, id: string): Promise<Built | string | 'ALREADY_DONE'> {
    const r = await manager.findOne(CollectionReminderOrmEntity, { where: { id } });
    if (!r || r.status !== ReminderStatus.QUEUED) return 'ALREADY_DONE';
    if (UNAVAILABLE_CHANNEL_REASON[r.channel]) return UNAVAILABLE_CHANNEL_REASON[r.channel];
    if (r.channel !== 'EMAIL') return `Channel ${r.channel} cannot be delivered here.`;

    const [company, inv] = await Promise.all([
      manager.findOne(CompanyOrmEntity, { where: { id: r.companyId } }),
      manager.findOne(InvoiceOrmEntity, { where: { id: r.invoiceId } }),
    ]);
    return {
      channel: 'EMAIL',
      to: r.recipient,
      ...collectionReminderEmail({
        companyName: company?.tradeName || company?.legalName || 'Your supplier',
        invoiceNumber: inv?.invoiceNumber || '',
        messageBody: r.messageBody,
      }),
    };
  }

  private async record(
    kind: DeliveryKind,
    id: string,
    o: { status: 'SENT' | 'SKIPPED' | 'FAILED'; error?: string; result?: EmailSendResult },
  ): Promise<void> {
    const provider = o.result && o.result.provider !== 'none' ? o.result.provider : null;
    const fields = {
      status: o.status,
      errorMessage: o.error ?? null,
      provider,
      providerMessageId: o.result?.providerMessageId ?? null,
      sentAt: o.status === 'SENT' ? new Date() : null,
    };
    await this.uow.executeInTransaction(async (qr) => {
      // Only a QUEUED row is updated, so a duplicate job can never overwrite a final state.
      const entity = kind === 'DISPATCH_LOG' ? NotificationDispatchLogOrmEntity : CollectionReminderOrmEntity;
      await qr.manager.update(entity as any, { id, status: 'QUEUED' }, fields);
    });
  }
}
