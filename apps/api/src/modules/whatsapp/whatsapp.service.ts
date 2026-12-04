import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { ReminderStatus } from '@platform/shared-types';
import { UnitOfWorkService } from '../../infrastructure/persistence/unit-of-work/unit-of-work.service';
import {
  WhatsAppMessageKind,
  WhatsAppMessageOrmEntity,
  WhatsAppMessageStatus,
  WhatsAppOptOutOrmEntity,
} from '../../infrastructure/persistence/entities/whatsapp.orm-entity';
import { InvoiceOrmEntity } from '../../infrastructure/persistence/entities/invoice.orm-entity';
import { CompanyOrmEntity } from '../../infrastructure/persistence/entities/company.orm-entity';
import { CollectionReminderOrmEntity } from '../../infrastructure/persistence/entities/collection-reminder.orm-entity';
import { NotificationDispatchLogOrmEntity } from '../../infrastructure/persistence/entities/notification-dispatch-log.orm-entity';
import { queueMessageDelivery } from '../../infrastructure/outbox/message-outbox';
import { EntitlementService, PlanLimitReachedException, SubscriptionExpiredException } from '../billing/entitlement.service';
import { WhatsAppCloudClient, toWhatsAppNumber } from './whatsapp-cloud.client';
import { InvoiceShareService } from './invoice-share.service';

export type WhatsAppDeliveryOutcome = 'SENT' | 'SKIPPED' | 'FAILED' | 'RETRY' | 'ALREADY_DONE';

/** Approved template names (WhatsApp Manager) and their language. See docs/whatsapp-templates.md. */
export function templateConfig() {
  return {
    invoice: process.env.WHATSAPP_TEMPLATE_INVOICE || 'invoice_with_pdf',
    reminder: process.env.WHATSAPP_TEMPLATE_REMINDER || 'payment_reminder',
    language: process.env.WHATSAPP_TEMPLATE_LANGUAGE || 'en',
    test: process.env.WHATSAPP_TEMPLATE_TEST || 'hello_world',
    testLanguage: process.env.WHATSAPP_TEMPLATE_TEST_LANGUAGE || 'en_US',
  };
}

const RANK: Record<WhatsAppMessageStatus, number> = { QUEUED: 0, SENT: 1, DELIVERED: 2, READ: 3, FAILED: 9, SKIPPED: 9 };

/** Template text parameters can't contain new lines, tabs or more than four spaces in a row. */
function param(v: unknown, fallback = '-'): string {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return (s || fallback).slice(0, 500);
}

function rupees(v: unknown): string {
  return Number(v || 0).toLocaleString('en-IN', { style: 'currency', currency: 'INR' });
}

function niceDate(ymd: string | null | undefined): string {
  if (!ymd) return '-';
  const d = new Date(`${String(ymd).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime())
    ? String(ymd)
    : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export interface QueueResult {
  queued: boolean;
  messageId?: string;
  reason?: string;
}

/**
 * WhatsApp messages sent from the platform's WhatsApp Business number on behalf
 * of a business: invoices (PDF attached) and payment reminders. Every message
 * is a row in whatsapp_messages, queued through the outbox and sent by the
 * background worker; Meta's webhook then moves it to delivered / read / failed.
 */
@Injectable()
export class WhatsAppService {
  private readonly logger = new Logger(WhatsAppService.name);

  constructor(
    private readonly uow: UnitOfWorkService,
    private readonly dataSource: DataSource,
    private readonly client: WhatsAppCloudClient,
    private readonly entitlements: EntitlementService,
    private readonly shares: InvoiceShareService,
  ) {}

  // ------------------------------------------------------------ allowance

  monthlyUsage(manager: EntityManager, tenantId: string): Promise<number> {
    return this.entitlements.whatsappThisMonth(manager, tenantId);
  }

  /** Throws (or returns a reason) when the plan's monthly WhatsApp allowance is used up. */
  private async checkAllowance(manager: EntityManager, tenantId: string): Promise<string | null> {
    const state = await this.entitlements.getState(tenantId);
    if (state.readOnly) throw new SubscriptionExpiredException();
    await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`plan-limit:whatsapp:${tenantId}`]);
    const used = await this.monthlyUsage(manager, tenantId);
    const limit = state.limits.whatsappPerMonth;
    return used >= limit
      ? `Monthly WhatsApp limit reached: your ${state.planName} plan includes ${limit.toLocaleString('en-IN')} messages a month. Upgrade under Settings → Billing.`
      : null;
  }

  async isOptedOut(manager: EntityManager, phone: string): Promise<boolean> {
    return (await manager.count(WhatsAppOptOutOrmEntity, { where: { phone } })) > 0;
  }

  // -------------------------------------------------------------- queueing

  /** User action: send an invoice (PDF attached) to the customer on WhatsApp. */
  async queueInvoice(
    tenantId: string,
    companyId: string,
    invoiceId: string,
    userId: string,
    body: { phone?: string; name?: string },
  ) {
    const row = await this.uow.executeInTransaction(async (qr) => {
      const m = qr.manager;
      const inv = await m.findOne(InvoiceOrmEntity, { where: { id: invoiceId, tenantId, companyId }, relations: ['party'] });
      if (!inv) throw new NotFoundException('Invoice not found.');
      if (['DRAFT', 'CANCELLED'].includes(String(inv.status))) {
        throw new BadRequestException(`A ${String(inv.status).toLowerCase()} invoice can't be sent.`);
      }
      const to = toWhatsAppNumber(body.phone || inv.party?.phone);
      if (!to) {
        throw new BadRequestException(
          body.phone ? 'Enter a valid mobile number (10 digits, or + and country code).' : `${inv.party?.name || 'This customer'} has no valid mobile number. Enter one to send.`,
        );
      }
      if (await this.isOptedOut(m, to)) {
        throw new BadRequestException('This number has opted out of WhatsApp messages (replied STOP). It can opt back in by replying START.');
      }
      const limitReason = await this.checkAllowance(m, tenantId);
      if (limitReason) throw new PlanLimitReachedException(limitReason);

      const company = await m.findOne(CompanyOrmEntity, { where: { id: companyId, tenantId } });
      const recipientName = param(body.name || inv.party?.name || inv.partyNameSnapshot, 'Customer');
      const t = templateConfig();
      const saved = await m.save(
        WhatsAppMessageOrmEntity,
        m.create(WhatsAppMessageOrmEntity, {
          tenantId,
          companyId,
          kind: 'INVOICE',
          invoiceId,
          toPhone: to,
          recipientName,
          templateName: t.invoice,
          templateLanguage: t.language,
          params: [
            recipientName,
            param(company?.tradeName || company?.legalName, 'Your supplier'),
            param(inv.invoiceNumber),
            niceDate(inv.invoiceDate),
            rupees(inv.totalAmount),
          ],
          status: 'QUEUED',
          createdByUserId: userId,
        }),
      );
      await queueMessageDelivery(m, tenantId, 'WHATSAPP_MESSAGE', saved.id);
      return saved;
    });
    return this.toDto(row);
  }

  /**
   * A payment reminder delivered on WhatsApp for a collection reminder or a
   * scheduled notification row. Runs in the caller's transaction. Returns a
   * reason instead of queueing when it can't be sent (no number, opted out,
   * allowance used up), so the caller can record the source row as SKIPPED.
   */
  async queueReminder(
    manager: EntityManager,
    p: {
      tenantId: string;
      companyId: string;
      invoiceId: string;
      phone: string | null | undefined;
      sourceType: 'COLLECTION_REMINDER' | 'DISPATCH_LOG';
      sourceId: string;
      createdByUserId?: string | null;
      dueNote?: string;
    },
  ): Promise<QueueResult> {
    const to = toWhatsAppNumber(p.phone);
    if (!to) return { queued: false, reason: 'The customer has no valid mobile number for WhatsApp.' };
    if (await this.isOptedOut(manager, to)) return { queued: false, reason: 'The customer has opted out of WhatsApp messages (replied STOP).' };
    const limitReason = await this.checkAllowance(manager, p.tenantId);
    if (limitReason) return { queued: false, reason: limitReason };

    const [inv, company] = await Promise.all([
      manager.findOne(InvoiceOrmEntity, { where: { id: p.invoiceId, tenantId: p.tenantId }, relations: ['party'] }),
      manager.findOne(CompanyOrmEntity, { where: { id: p.companyId, tenantId: p.tenantId } }),
    ]);
    if (!inv) return { queued: false, reason: 'The invoice no longer exists.' };
    const t = templateConfig();
    const name = param(inv.party?.name || inv.partyNameSnapshot, 'Customer');
    const saved = await manager.save(
      WhatsAppMessageOrmEntity,
      manager.create(WhatsAppMessageOrmEntity, {
        tenantId: p.tenantId,
        companyId: p.companyId,
        kind: 'PAYMENT_REMINDER',
        sourceType: p.sourceType,
        sourceId: p.sourceId,
        invoiceId: p.invoiceId,
        toPhone: to,
        recipientName: name,
        templateName: t.reminder,
        templateLanguage: t.language,
        params: [
          name,
          param(company?.tradeName || company?.legalName, 'Your supplier'),
          param(inv.invoiceNumber),
          rupees(inv.totalAmount),
          param(`${niceDate(inv.dueDate)}${p.dueNote ? ` (${p.dueNote})` : ''}`),
        ],
        status: 'QUEUED',
        createdByUserId: p.createdByUserId ?? null,
      }),
    );
    await queueMessageDelivery(manager, p.tenantId, 'WHATSAPP_MESSAGE', saved.id);
    return { queued: true, messageId: saved.id };
  }

  /** Platform staff: send Meta's test template to check the setup end to end. */
  async sendTest(tenantId: string, userId: string, phone: string) {
    const to = toWhatsAppNumber(phone);
    if (!to) throw new BadRequestException('Enter a valid mobile number.');
    const t = templateConfig();
    const row = await this.uow.executeInTransaction(async (qr) => {
      const saved = await qr.manager.save(
        WhatsAppMessageOrmEntity,
        qr.manager.create(WhatsAppMessageOrmEntity, {
          tenantId,
          kind: 'TEST',
          toPhone: to,
          templateName: t.test,
          templateLanguage: t.testLanguage,
          params: [],
          status: 'QUEUED',
          createdByUserId: userId,
        }),
      );
      await queueMessageDelivery(qr.manager, tenantId, 'WHATSAPP_MESSAGE', saved.id);
      return saved;
    });
    return this.toDto(row);
  }

  // -------------------------------------------------------------- delivery

  /** Background worker: send one queued message. Safe to call more than once. */
  async deliver(tenantId: string, id: string, isFinalAttempt: boolean): Promise<WhatsAppDeliveryOutcome> {
    return UnitOfWorkService.runWithContext({ tenantId }, async () => {
      const row = await this.uow.executeInTransaction((qr) =>
        qr.manager.findOne(WhatsAppMessageOrmEntity, { where: { id, tenantId } }),
      );
      if (!row || row.status !== 'QUEUED') return 'ALREADY_DONE';

      const optedOut = await this.uow.executeInTransaction((qr) => this.isOptedOut(qr.manager, row.toPhone));
      if (optedOut) {
        await this.finish(row, { status: 'SKIPPED', errorMessage: 'The recipient has opted out of WhatsApp messages (replied STOP).' });
        return 'SKIPPED';
      }

      let headerDocumentId: string | undefined;
      if (row.kind === 'INVOICE' && row.invoiceId && row.companyId) {
        try {
          const { pdf, fileName } = await this.shares.renderPdf(tenantId, row.companyId, row.invoiceId);
          const up = await this.client.uploadDocument(pdf, fileName);
          if (!up.id) {
            if (up.retryable && !isFinalAttempt) return 'RETRY';
            await this.finish(row, { status: 'FAILED', errorCode: up.errorCode ?? null, errorMessage: `Invoice PDF upload failed: ${up.error}` });
            return 'FAILED';
          }
          headerDocumentId = up.id;
        } catch (err) {
          this.logger.warn(`Invoice PDF for WhatsApp message ${id} failed: ${(err as Error)?.message}`);
          if (!isFinalAttempt) return 'RETRY';
          await this.finish(row, {
            status: 'FAILED',
            errorCode: 'PDF',
            errorMessage: `Could not create the invoice PDF: ${(err as Error)?.message || err}`,
          });
          return 'FAILED';
        }
      }

      const result = await this.client.sendTemplate({
        to: row.toPhone,
        template: row.templateName,
        language: row.templateLanguage,
        bodyParams: row.params || [],
        headerDocumentId,
      });

      if (result.status === 'ACCEPTED') {
        await this.finish(row, { status: 'SENT', provider: 'meta', wamid: result.messageId, sentAt: new Date() });
        return 'SENT';
      }
      if (result.status === 'LOGGED') {
        await this.finish(row, {
          status: 'SKIPPED',
          provider: 'log',
          errorMessage: 'WhatsApp provider is "log" (development): the message was written to the API log, not sent.',
        });
        return 'SKIPPED';
      }
      if (result.retryable && !isFinalAttempt) return 'RETRY';
      await this.finish(row, {
        status: 'FAILED',
        provider: result.provider,
        errorCode: result.errorCode ?? null,
        errorMessage: result.error ?? 'WhatsApp send failed',
        failedAt: new Date(),
      });
      return 'FAILED';
    });
  }

  /** Records the outcome on the message (only if still QUEUED) and on its source row. */
  private async finish(row: WhatsAppMessageOrmEntity, patch: Partial<WhatsAppMessageOrmEntity>): Promise<void> {
    await this.uow.executeInTransaction(async (qr) => {
      const res = await qr.manager.update(WhatsAppMessageOrmEntity, { id: row.id, status: 'QUEUED' }, patch);
      if (!res.affected) return;
      await this.mirrorToSource(qr.manager, row, patch.status as WhatsAppMessageStatus, patch.errorMessage ?? null, patch.wamid ?? null);
    });
  }

  private async mirrorToSource(
    manager: EntityManager,
    row: Pick<WhatsAppMessageOrmEntity, 'sourceType' | 'sourceId'>,
    status: WhatsAppMessageStatus,
    error: string | null,
    wamid: string | null,
  ): Promise<void> {
    if (!row.sourceType || !row.sourceId) return;
    const mapped = status === 'SENT' ? 'SENT' : status === 'FAILED' ? 'FAILED' : status === 'SKIPPED' ? 'SKIPPED' : null;
    if (!mapped) return;
    const fields: Record<string, unknown> = {
      status: mapped === 'SENT' ? ReminderStatus.SENT : mapped === 'FAILED' ? ReminderStatus.FAILED : ReminderStatus.SKIPPED,
      errorMessage: error,
      provider: 'whatsapp',
      ...(wamid ? { providerMessageId: wamid } : {}),
      ...(mapped === 'SENT' ? { sentAt: new Date() } : {}),
    };
    const entity = row.sourceType === 'COLLECTION_REMINDER' ? CollectionReminderOrmEntity : NotificationDispatchLogOrmEntity;
    // A send can still fail after Meta accepted it, so SENT may move to FAILED.
    const from = mapped === 'FAILED' ? In(['QUEUED', 'SENT']) : 'QUEUED';
    await manager.update(entity as any, { id: row.sourceId, status: from }, fields);
  }

  // --------------------------------------------------------------- webhook

  /**
   * Meta webhook (field "messages"): status updates for messages we sent, and
   * incoming messages, of which only STOP / START are acted on. Meta retries for
   * up to 7 days, so everything here is idempotent.
   */
  async handleWebhook(payload: any): Promise<{ statuses: number; optOuts: number }> {
    let statuses = 0;
    let optOuts = 0;
    for (const entry of payload?.entry ?? []) {
      for (const change of entry?.changes ?? []) {
        const value = change?.value ?? {};
        for (const st of value.statuses ?? []) {
          if (await this.applyStatus(st)) statuses++;
        }
        for (const msg of value.messages ?? []) {
          if (await this.applyIncoming(msg)) optOuts++;
        }
      }
    }
    return { statuses, optOuts };
  }

  private async applyStatus(st: any): Promise<boolean> {
    const wamid = String(st?.id || '');
    const next = ({ sent: 'SENT', delivered: 'DELIVERED', read: 'READ', failed: 'FAILED' } as const)[
      String(st?.status) as 'sent' | 'delivered' | 'read' | 'failed'
    ];
    if (!wamid || !next) return false;
    const [found] = await this.dataSource.query(`SELECT * FROM whatsapp_find_message($1)`, [wamid]);
    if (!found) return false;

    const at = st.timestamp ? new Date(Number(st.timestamp) * 1000) : new Date();
    return UnitOfWorkService.runWithContext({ tenantId: found.tenant_id }, () =>
      this.uow.executeInTransaction(async (qr) => {
        const m = qr.manager;
        const row = await m.findOne(WhatsAppMessageOrmEntity, { where: { id: found.id }, lock: { mode: 'pessimistic_write' } });
        if (!row) return false;
        const canMove =
          next === 'FAILED' ? ['QUEUED', 'SENT'].includes(row.status) : RANK[next] > RANK[row.status] && row.status !== 'FAILED';
        const patch: Partial<WhatsAppMessageOrmEntity> = {};
        if (canMove) patch.status = next;
        if (next === 'SENT' && !row.sentAt) patch.sentAt = at;
        if (next === 'DELIVERED' && !row.deliveredAt) patch.deliveredAt = at;
        if (next === 'READ' && !row.readAt) patch.readAt = at;
        if (next === 'FAILED') {
          const e = st.errors?.[0];
          patch.failedAt = at;
          patch.errorCode = e?.code !== undefined ? String(e.code) : null;
          patch.errorMessage = [e?.title || e?.message || 'WhatsApp could not deliver the message', e?.error_data?.details]
            .filter(Boolean)
            .join(' — ');
        }
        if (st.pricing) {
          patch.pricingCategory = st.pricing.category ?? null;
          patch.billable = st.pricing.type ? st.pricing.type === 'regular' : (st.pricing.billable ?? null);
        }
        if (Object.keys(patch).length === 0) return false;
        await m.update(WhatsAppMessageOrmEntity, { id: row.id }, patch);
        if (canMove && next === 'FAILED') {
          await this.mirrorToSource(m, row, 'FAILED', patch.errorMessage ?? null, null);
        }
        return true;
      }),
    );
  }

  /** "STOP" / "UNSUBSCRIBE" opts the sender out of every message from our number; "START" opts back in. */
  private async applyIncoming(msg: any): Promise<boolean> {
    const from = toWhatsAppNumber(`+${String(msg?.from || '')}`);
    const text = String(msg?.text?.body ?? msg?.button?.text ?? '').trim();
    if (!from || !text) return false;
    const word = text.toUpperCase().replace(/[^A-Z]/g, '');
    const repo = this.dataSource.getRepository(WhatsAppOptOutOrmEntity);
    if (['STOP', 'UNSUBSCRIBE', 'STOPALL'].includes(word)) {
      await repo.upsert({ phone: from, optedOutAt: new Date(), lastMessage: text.slice(0, 200) }, ['phone']);
      this.logger.log(`WhatsApp opt-out recorded for ${from.slice(0, -4)}****`);
      return true;
    }
    if (['START', 'SUBSCRIBE'].includes(word)) {
      await repo.delete({ phone: from });
      return true;
    }
    return false;
  }

  // ----------------------------------------------------------------- reads

  async listForInvoice(tenantId: string, companyId: string, invoiceId: string) {
    const rows = await this.uow.executeInTransaction((qr) =>
      qr.manager.find(WhatsAppMessageOrmEntity, {
        where: { tenantId, companyId, invoiceId },
        order: { createdAt: 'DESC' },
        take: 50,
      }),
    );
    return rows.map((r) => this.toDto(r));
  }

  async status(tenantId: string) {
    const state = await this.entitlements.getState(tenantId);
    const used = await this.uow.executeInTransaction((qr) => this.monthlyUsage(qr.manager, tenantId));
    return {
      provider: this.client.provider(),
      live: this.client.isLive(),
      usedThisMonth: used,
      monthlyLimit: state.limits.whatsappPerMonth,
    };
  }

  toDto(r: WhatsAppMessageOrmEntity) {
    return {
      id: r.id,
      kind: r.kind as WhatsAppMessageKind,
      invoiceId: r.invoiceId,
      toPhone: `+${r.toPhone}`,
      recipientName: r.recipientName,
      status: r.status,
      errorCode: r.errorCode,
      errorMessage: r.errorMessage,
      createdAt: r.createdAt?.toISOString?.() ?? null,
      sentAt: r.sentAt?.toISOString() ?? null,
      deliveredAt: r.deliveredAt?.toISOString() ?? null,
      readAt: r.readAt?.toISOString() ?? null,
      failedAt: r.failedAt?.toISOString() ?? null,
    };
  }
}

