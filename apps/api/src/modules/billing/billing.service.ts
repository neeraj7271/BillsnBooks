import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { DataSource, EntityManager } from 'typeorm';
import { validateGstin, isValidStateCode, INDIAN_GST_STATES_LIST } from '@platform/gst-rules';
import { UnitOfWorkService } from '../../infrastructure/persistence/unit-of-work/unit-of-work.service';
import {
  BillingCycle,
  BillingInvoiceOrmEntity,
  BillingOrderOrmEntity,
  BillingPlanOrmEntity,
  BillingWebhookEventOrmEntity,
  InvoiceSeller,
  SubscriptionOrmEntity,
} from '../../infrastructure/persistence/entities/billing.orm-entity';
import { UserOrmEntity } from '../../infrastructure/persistence/entities/user.orm-entity';
import { EmailService } from '../email/email.service';
import { escapeHtml } from '../email/email-templates';
import { CashfreeApiError, CashfreeClient } from './cashfree.client';
import { EntitlementService, formatBytes } from './entitlement.service';
import { effectiveStatus, financialYear, istDate, nextPeriod, splitGst } from './billing-math';

export interface CheckoutRequest {
  planCode: string;
  billingCycle: BillingCycle;
  billingName: string;
  gstin?: string;
  stateCode?: string;
  phone: string;
}

const PAYER_ROLES = new Set(['FIRM_PARTNER', 'FIRM_ADMIN', 'SUPER_ADMIN']);

function rupees(paise: number): string {
  return (paise / 100).toLocaleString('en-IN', { style: 'currency', currency: 'INR' });
}

/** Seller details printed on our GST invoices. All required before checkout is allowed. */
export function sellerConfig(): InvoiceSeller | null {
  const s: InvoiceSeller = {
    legalName: process.env.BILLING_SELLER_LEGAL_NAME || '',
    gstin: (process.env.BILLING_SELLER_GSTIN || '').toUpperCase(),
    address: process.env.BILLING_SELLER_ADDRESS || '',
    stateCode: process.env.BILLING_SELLER_STATE_CODE || '',
    sacCode: process.env.BILLING_SAC_CODE || '',
  };
  return s.legalName && s.gstin && s.address && isValidStateCode(s.stateCode) && s.sacCode ? s : null;
}

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private readonly uow: UnitOfWorkService,
    private readonly dataSource: DataSource,
    private readonly cashfree: CashfreeClient,
    private readonly entitlements: EntitlementService,
    private readonly email: EmailService,
  ) {}

  // ---------------------------------------------------------------- catalogue

  async catalog() {
    const plans = await this.dataSource.getRepository(BillingPlanOrmEntity).find({
      where: { isActive: true, isPublic: true },
      order: { sortOrder: 'ASC' },
    });
    return {
      plans: plans.map((p) => ({
        code: p.code,
        name: p.name,
        description: p.description,
        segment: p.segment,
        priceMonthlyPaise: p.priceMonthlyPaise,
        priceYearlyPaise: p.priceYearlyPaise,
        limits: p.limits,
        features: p.features,
      })),
      gstRatePercent: 18,
      pricesExcludeGst: true,
      states: INDIAN_GST_STATES_LIST,
      checkoutAvailable: this.cashfree.isConfigured() && sellerConfig() !== null,
      cashfreeMode: this.cashfree.mode(),
    };
  }

  // ------------------------------------------------------------- subscription

  async subscriptionView(tenantId: string) {
    const state = await this.entitlements.getState(tenantId);
    return this.uow.executeInTransaction(async (qr) => {
      const sub = await this.entitlements.ensureSubscription(qr.manager, tenantId);
      const usage = await this.entitlements.usage(qr.manager, tenantId);
      return {
        planCode: state.planCode,
        planName: state.planName,
        status: state.status,
        readOnly: state.readOnly,
        billingCycle: sub.billingCycle,
        currentPeriodStart: sub.currentPeriodStart.toISOString(),
        currentPeriodEnd: sub.currentPeriodEnd.toISOString(),
        graceEndsAt: state.graceEndsAt?.toISOString() ?? null,
        limits: state.limits,
        features: state.features,
        usage,
      };
    });
  }

  // ----------------------------------------------------------------- checkout

  async createCheckout(tenantId: string, userId: string, role: string, req: CheckoutRequest) {
    const seller = sellerConfig();
    if (!this.cashfree.isConfigured() || !seller) {
      throw new ServiceUnavailableException('Online payment is not set up yet. Please contact support to renew.');
    }
    if (req.billingCycle !== 'MONTHLY' && req.billingCycle !== 'YEARLY') {
      throw new BadRequestException('billingCycle must be MONTHLY or YEARLY.');
    }
    const billingName = (req.billingName || '').trim();
    if (billingName.length < 3 || billingName.length > 100) {
      throw new BadRequestException('Billing name must be 3–100 characters.');
    }
    const phone = normalisePhone(req.phone);
    if (!phone) throw new BadRequestException('Enter a valid 10-digit Indian mobile number.');

    let gstin: string | null = null;
    let stateCode = (req.stateCode || '').trim();
    if (req.gstin && req.gstin.trim()) {
      const v = validateGstin(req.gstin);
      if (!v.isValid) throw new BadRequestException(`Invalid GSTIN: ${v.error}`);
      gstin = req.gstin.trim().toUpperCase();
      stateCode = v.stateCode as string; // the GSTIN decides the place of supply
    }
    if (!isValidStateCode(stateCode)) throw new BadRequestException('Select the state for the GST invoice.');

    const { order, plan } = await this.uow.executeInTransaction(async (qr) => {
      const m = qr.manager;
      await this.assertCanPay(m, tenantId, userId, role);
      const plan = await m.findOne(BillingPlanOrmEntity, { where: { code: req.planCode, isActive: true } });
      if (!plan) throw new BadRequestException(`Unknown plan '${req.planCode}'.`);
      await this.assertFitsPlan(m, tenantId, plan);
      const user = await m.findOneOrFail(UserOrmEntity, { where: { id: userId, tenantId } });

      const taxable = req.billingCycle === 'YEARLY' ? plan.priceYearlyPaise : plan.priceMonthlyPaise;
      const gst = splitGst(taxable, seller.stateCode, stateCode);
      const orderId = `BB_${istDate(new Date()).replace(/-/g, '')}_${crypto.randomBytes(8).toString('hex')}`;
      const order = await m.save(
        BillingOrderOrmEntity,
        m.create(BillingOrderOrmEntity, {
          tenantId,
          orderId,
          planCode: plan.code,
          billingCycle: req.billingCycle,
          taxablePaise: gst.taxablePaise,
          taxPaise: gst.taxPaise,
          totalPaise: gst.totalPaise,
          billingName,
          gstin,
          stateCode,
          customerEmail: user.email,
          customerPhone: phone,
          status: 'CREATED',
          createdByUserId: userId,
        }),
      );
      return { order, plan };
    });

    const appUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '');
    const apiUrl = (process.env.API_PUBLIC_URL || '').replace(/\/$/, '');
    let cfOrder;
    try {
      cfOrder = await this.cashfree.createOrder(
        {
          order_id: order.orderId,
          order_amount: order.totalPaise / 100,
          order_currency: 'INR',
          customer_details: {
            customer_id: tenantId.replace(/-/g, ''),
            customer_name: billingName,
            customer_email: order.customerEmail,
            customer_phone: phone,
          },
          order_meta: {
            return_url: `${appUrl}/settings/billing?order_id=${order.orderId}`,
            // Cashfree requires https; without a public https API URL, rely on the
            // webhook configured in the Cashfree dashboard plus the return-page check.
            ...(apiUrl.startsWith('https://') ? { notify_url: `${apiUrl}/v1/billing/webhooks/cashfree` } : {}),
          },
          order_note: `${plan.name} (${order.billingCycle.toLowerCase()})`,
          order_tags: { plan_code: plan.code, billing_cycle: order.billingCycle },
        },
        order.id,
      );
    } catch (err) {
      await this.uow.executeInTransaction((qr) =>
        qr.manager.update(BillingOrderOrmEntity, { id: order.id }, { status: 'FAILED' }),
      );
      if (err instanceof CashfreeApiError) throw new BadRequestException(`Payment could not be started: ${err.message}`);
      throw err;
    }

    if (!cfOrder.payment_session_id) {
      throw new BadRequestException('Payment could not be started: Cashfree returned no payment session.');
    }
    await this.uow.executeInTransaction((qr) =>
      qr.manager.update(BillingOrderOrmEntity, { id: order.id }, { cfOrderId: String(cfOrder.cf_order_id ?? '') || null }),
    );

    return {
      orderId: order.orderId,
      paymentSessionId: cfOrder.payment_session_id,
      cashfreeMode: this.cashfree.mode(),
      amount: { taxablePaise: order.taxablePaise, taxPaise: order.taxPaise, totalPaise: order.totalPaise },
    };
  }

  private async assertCanPay(m: EntityManager, tenantId: string, userId: string, role: string) {
    if (PAYER_ROLES.has(role)) return;
    // The person who created the account can always pay, whatever their role.
    const owner = await m.findOne(UserOrmEntity, { where: { tenantId }, order: { createdAt: 'ASC' } });
    if (owner?.id !== userId) {
      throw new ForbiddenException('Only the account owner or a firm partner can manage billing.');
    }
  }

  /** Refuse a plan whose limits are below what the tenant already uses. */
  private async assertFitsPlan(m: EntityManager, tenantId: string, plan: BillingPlanOrmEntity) {
    const usage = await this.entitlements.usage(m, tenantId);
    if (usage.companies > plan.limits.companies) {
      throw new BadRequestException(
        `${plan.name} allows ${plan.limits.companies} companies and you have ${usage.companies}. Deactivate some first or choose a larger plan.`,
      );
    }
    if (usage.users > plan.limits.users) {
      throw new BadRequestException(
        `${plan.name} allows ${plan.limits.users} users and you have ${usage.users} (including pending invitations).`,
      );
    }
    if (usage.storageBytes > plan.limits.storageGb * 1024 ** 3) {
      throw new BadRequestException(
        `${plan.name} includes ${plan.limits.storageGb} GB of storage and you use ${formatBytes(usage.storageBytes)}. Delete files or choose a larger plan.`,
      );
    }
  }

  // ------------------------------------------------- verification / activation

  /**
   * Asks Cashfree for the order's real status and, if it is PAID, activates the
   * purchase. Safe to call any number of times (return page, webhook, retries).
   */
  async verifyOrder(tenantId: string, orderId: string) {
    const order = await this.uow.executeInTransaction((qr) =>
      qr.manager.findOne(BillingOrderOrmEntity, { where: { tenantId, orderId } }),
    );
    if (!order) throw new NotFoundException('Order not found.');
    if (order.appliedAt) return { status: 'PAID' as const, alreadyApplied: true };

    const cf = await this.cashfree.getOrder(orderId);
    if (cf.order_status === 'PAID') {
      const paidPaise = Math.round(Number(cf.order_amount) * 100);
      if (paidPaise !== order.totalPaise) {
        this.logger.error(`Order ${orderId}: Cashfree amount ${paidPaise} ≠ expected ${order.totalPaise}; not activating.`);
        throw new BadRequestException('Payment amount does not match the order. Our team has been alerted.');
      }
      const payments = await this.cashfree.getPayments(orderId).catch(() => []);
      const success = payments.find((p) => p.payment_status === 'SUCCESS');
      const applied = await this.applyPaidOrder(tenantId, order.id, success?.cf_payment_id ? String(success.cf_payment_id) : null);
      return { status: 'PAID' as const, alreadyApplied: !applied };
    }
    if (cf.order_status === 'EXPIRED' || cf.order_status === 'TERMINATED') {
      await this.uow.executeInTransaction((qr) =>
        qr.manager.update(BillingOrderOrmEntity, { id: order.id, status: 'CREATED' }, { status: 'EXPIRED' }),
      );
      return { status: 'EXPIRED' as const, alreadyApplied: false };
    }
    return { status: 'PENDING' as const, alreadyApplied: false };
  }

  /** Extends the subscription and issues the GST invoice exactly once per order. Returns false if already applied. */
  private async applyPaidOrder(tenantId: string, orderRowId: string, cfPaymentId: string | null): Promise<boolean> {
    const seller = sellerConfig();
    if (!seller) throw new ServiceUnavailableException('Billing seller details are not configured.');

    const result = await this.uow.executeInTransaction(async (qr) => {
      const m = qr.manager;
      const order = await m.findOne(BillingOrderOrmEntity, {
        where: { id: orderRowId, tenantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order || order.appliedAt) return null;

      const plan = await m.findOneOrFail(BillingPlanOrmEntity, { where: { code: order.planCode } });
      await this.entitlements.ensureSubscription(m, tenantId);
      const sub = await m.findOneOrFail(SubscriptionOrmEntity, {
        where: { tenantId },
        lock: { mode: 'pessimistic_write' },
      });
      const currentPlan = await m.findOne(BillingPlanOrmEntity, { where: { code: sub.planCode } });
      const currentPrice =
        sub.status === 'ACTIVE' && sub.billingCycle && currentPlan
          ? sub.billingCycle === 'YEARLY'
            ? currentPlan.priceYearlyPaise
            : currentPlan.priceMonthlyPaise
          : null;

      const now = new Date();
      const period = nextPeriod(
        now,
        {
          status: sub.status,
          planCode: sub.planCode,
          cycle: sub.billingCycle,
          start: sub.currentPeriodStart,
          end: sub.currentPeriodEnd,
          pricePaise: currentPrice,
        },
        { planCode: order.planCode, cycle: order.billingCycle, pricePaise: order.taxablePaise },
      );

      await m.update(
        SubscriptionOrmEntity,
        { id: sub.id },
        {
          planCode: order.planCode,
          billingCycle: order.billingCycle,
          status: 'ACTIVE',
          currentPeriodStart: period.start,
          currentPeriodEnd: period.end,
          lastReminderKey: null,
        },
      );
      await m.update(
        BillingOrderOrmEntity,
        { id: order.id },
        { status: 'PAID', paidAt: now, appliedAt: now, cfPaymentId },
      );

      const fy = financialYear(now);
      const [{ n }] = await m.query(`SELECT billing_next_invoice_number($1) AS n`, [fy]);
      const prefix = process.env.BILLING_INVOICE_PREFIX || 'BB';
      const gst = splitGst(order.taxablePaise, seller.stateCode, order.stateCode);
      const invoice = await m.save(
        BillingInvoiceOrmEntity,
        m.create(BillingInvoiceOrmEntity, {
          tenantId,
          billingOrderId: order.id,
          invoiceNumber: `${prefix}/${fy}/${String(n).padStart(5, '0')}`,
          invoiceDate: istDate(now),
          planCode: plan.code,
          planName: plan.name,
          billingCycle: order.billingCycle,
          periodStart: period.start,
          periodEnd: period.end,
          billingName: order.billingName,
          gstin: order.gstin,
          placeOfSupply: order.stateCode,
          seller,
          taxablePaise: gst.taxablePaise,
          cgstPaise: gst.cgstPaise,
          sgstPaise: gst.sgstPaise,
          igstPaise: gst.igstPaise,
          totalPaise: gst.totalPaise,
        }),
      );
      return { order, invoice, plan };
    });

    if (!result) return false;
    this.entitlements.invalidate(tenantId);
    this.logger.log(`Activated ${result.plan.code} for tenant ${tenantId} via order ${result.order.orderId}`);
    await this.sendReceipt(result.order.customerEmail, result.invoice).catch((err) =>
      this.logger.error(`Receipt email failed for ${result.order.orderId}: ${err?.message || err}`),
    );
    return true;
  }

  private async sendReceipt(to: string, inv: BillingInvoiceOrmEntity) {
    const rows = [
      ['Plan', `${inv.planName} (${inv.billingCycle.toLowerCase()})`],
      ['Period', `${istDate(inv.periodStart)} to ${istDate(inv.periodEnd)}`],
      ['Taxable value', rupees(inv.taxablePaise)],
      ...(inv.igstPaise
        ? [['IGST 18%', rupees(inv.igstPaise)]]
        : [
            ['CGST 9%', rupees(inv.cgstPaise)],
            ['SGST 9%', rupees(inv.sgstPaise)],
          ]),
      ['Total paid', rupees(inv.totalPaise)],
    ];
    await this.email.send({
      to: [to],
      subject: `Payment received – invoice ${inv.invoiceNumber}`,
      html: `<p>Thank you. Your payment was received and your ${escapeHtml(inv.planName)} plan is active until ${escapeHtml(istDate(inv.periodEnd))}.</p>
<table style="border-collapse:collapse">${rows
        .map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#57534e">${escapeHtml(k)}</td><td style="padding:4px 0"><strong>${escapeHtml(v)}</strong></td></tr>`)
        .join('')}</table>
<p>Invoice ${escapeHtml(inv.invoiceNumber)} is available under Settings → Billing.</p>`,
    });
  }

  // ------------------------------------------------------------------ webhook

  /**
   * Cashfree webhook. The signature proves it came from Cashfree; even so, the
   * payload is only used to learn which order changed: its real status is
   * fetched from Cashfree before anything is activated.
   */
  async handleCashfreeWebhook(rawBody: string, timestamp?: string, signature?: string): Promise<{ ok: boolean; note?: string }> {
    if (!this.cashfree.verifyWebhookSignature(rawBody, timestamp, signature)) {
      throw new ForbiddenException('Invalid webhook signature.');
    }
    let payload: any;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      throw new BadRequestException('Webhook body is not JSON.');
    }
    const orderId: string | null = payload?.data?.order?.order_id ?? null;
    const eventKey = crypto.createHash('sha256').update(rawBody).digest('hex');
    const repo = this.dataSource.getRepository(BillingWebhookEventOrmEntity);

    let event = await repo.findOne({ where: { eventKey } });
    if (event?.processedAt) return { ok: true, note: 'duplicate' };
    if (!event) {
      await repo
        .createQueryBuilder()
        .insert()
        .values({ provider: 'CASHFREE', eventKey, eventType: payload?.type ?? null, orderId, payload })
        .orIgnore()
        .execute();
      event = await repo.findOneOrFail({ where: { eventKey } });
    }

    if (!orderId) {
      await repo.update({ id: event.id }, { processedAt: new Date(), error: 'No data.order.order_id in payload' });
      return { ok: true, note: 'ignored' };
    }
    const [{ tenant_id: tenantId } = { tenant_id: null }] = await this.dataSource.query(
      `SELECT billing_find_order_tenant($1) AS tenant_id`,
      [orderId],
    );
    if (!tenantId) {
      await repo.update({ id: event.id }, { processedAt: new Date(), error: 'Unknown order' });
      return { ok: true, note: 'unknown order' };
    }

    try {
      await UnitOfWorkService.runWithContext({ tenantId }, () => this.verifyOrder(tenantId, orderId));
      await repo.update({ id: event.id }, { processedAt: new Date(), error: null });
      return { ok: true };
    } catch (err) {
      // Left unprocessed: Cashfree retries non-2xx deliveries, and the retry is reprocessed.
      await repo.update({ id: event.id }, { error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  }

  // ----------------------------------------------------------------- invoices

  async listInvoices(tenantId: string) {
    return this.uow.executeInTransaction((qr) =>
      qr.manager.find(BillingInvoiceOrmEntity, { where: { tenantId }, order: { invoiceDate: 'DESC', createdAt: 'DESC' } }),
    );
  }

  async getInvoice(tenantId: string, id: string) {
    const inv = await this.uow.executeInTransaction((qr) =>
      qr.manager.findOne(BillingInvoiceOrmEntity, { where: { tenantId, id } }),
    );
    if (!inv) throw new NotFoundException('Invoice not found.');
    return inv;
  }

  // ------------------------------------------------------- renewal reminders

  /** Called daily per tenant by the reminders job. Sends at most one email per (period end, day). */
  async sendRenewalReminderIfDue(tenantId: string): Promise<string | null> {
    const due = await this.uow.executeInTransaction(async (qr) => {
      const m = qr.manager;
      const sub = await m.findOne(SubscriptionOrmEntity, { where: { tenantId }, lock: { mode: 'pessimistic_write' } });
      if (!sub || sub.status === 'CANCELLED') return null;

      const daysLeft = Math.round(
        (Date.parse(istDate(sub.currentPeriodEnd)) - Date.parse(istDate(new Date()))) / 86_400_000,
      );
      const sendOn = new Set([7, 3, 1, 0, -1, -(sub.graceDays - 1)]);
      if (sub.status === 'TRIALING' && daysLeft < 0) return null; // trials don't nag after the end
      if (!sendOn.has(daysLeft)) return null;
      const key = `${istDate(sub.currentPeriodEnd)}:${daysLeft}`;
      if (sub.lastReminderKey === key) return null;
      await m.update(SubscriptionOrmEntity, { id: sub.id }, { lastReminderKey: key });

      const plan = await m.findOne(BillingPlanOrmEntity, { where: { code: sub.planCode } });
      const recipients = await m.find(UserOrmEntity, { where: { tenantId, isActive: true } });
      const payers = recipients.filter((u) => PAYER_ROLES.has(u.role)).map((u) => u.email);
      const owner = [...recipients].sort((a, b) => +a.createdAt - +b.createdAt)[0]?.email;
      const to = Array.from(new Set([...(payers.length ? payers : []), ...(owner ? [owner] : [])]));
      return { sub, plan, daysLeft, to, key };
    });
    if (!due || due.to.length === 0) return null;

    const { sub, plan, daysLeft } = due;
    const endDate = istDate(sub.currentPeriodEnd);
    const what = sub.status === 'TRIALING' ? 'free trial' : `${plan?.name ?? ''} subscription`;
    let subject: string;
    let line: string;
    if (daysLeft > 0) {
      subject = `Your BillsnBooks ${what} ends in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`;
      line = `Your ${what} ends on ${endDate}. Renew now to keep working without interruption.`;
    } else if (daysLeft === 0) {
      subject = `Your BillsnBooks ${what} ends today`;
      line = `Your ${what} ends today (${endDate}).`;
    } else {
      const graceEnd = istDate(new Date(sub.currentPeriodEnd.getTime() + sub.graceDays * 86_400_000));
      subject = `Action needed: your BillsnBooks subscription has ended`;
      line = `Your subscription ended on ${endDate}. Your account becomes read-only after ${graceEnd} unless you renew.`;
    }
    const appUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '');
    const result = await this.email.send({
      to: due.to,
      subject,
      html: `<p>${escapeHtml(line)}</p><p><a href="${escapeHtml(`${appUrl}/settings/billing`)}">Renew under Settings → Billing</a></p>
<p style="color:#57534e;font-size:13px">Your data is never deleted: after the grace period it stays available to view and export.</p>`,
    });
    return `${due.key}:${result.status}`;
  }

  // -------------------------------------------------------------------- admin

  async adminList() {
    const rows: any[] = await this.dataSource.query(`SELECT * FROM billing_admin_list_subscriptions()`);
    return rows.map((r) => ({
      tenantId: r.tenant_id,
      tenantName: r.tenant_name,
      planCode: r.plan_code,
      status: r.status,
      billingCycle: r.billing_cycle,
      currentPeriodEnd: new Date(r.current_period_end).toISOString(),
      effectiveStatus: effectiveStatus({
        status: r.status,
        currentPeriodEnd: new Date(r.current_period_end),
        graceDays: r.grace_days,
      }).status,
    }));
  }

  /** Platform admin: change plan / extend / comp a tenant (e.g. offline payment, goodwill). */
  async adminUpdate(
    tenantId: string,
    body: { planCode?: string; currentPeriodEnd?: string; status?: 'TRIALING' | 'ACTIVE' | 'CANCELLED'; graceDays?: number; notes?: string },
  ) {
    await UnitOfWorkService.runWithContext({ tenantId }, () =>
      this.uow.executeInTransaction(async (qr) => {
        const m = qr.manager;
        const sub = await this.entitlements.ensureSubscription(m, tenantId);
        const patch: Partial<SubscriptionOrmEntity> = {};
        if (body.planCode) {
          const plan = await m.findOne(BillingPlanOrmEntity, { where: { code: body.planCode } });
          if (!plan) throw new BadRequestException(`Unknown plan '${body.planCode}'.`);
          patch.planCode = plan.code;
        }
        if (body.currentPeriodEnd) {
          const d = new Date(body.currentPeriodEnd);
          if (Number.isNaN(d.getTime())) throw new BadRequestException('currentPeriodEnd must be an ISO date.');
          patch.currentPeriodEnd = d;
        }
        if (body.status) patch.status = body.status;
        if (body.graceDays !== undefined) patch.graceDays = Math.max(0, Math.floor(body.graceDays));
        if (body.notes !== undefined) patch.notes = body.notes;
        patch.lastReminderKey = null;
        await m.update(SubscriptionOrmEntity, { id: sub.id }, patch);
      }),
    );
    this.entitlements.invalidate(tenantId);
    return UnitOfWorkService.runWithContext({ tenantId }, () => this.subscriptionView(tenantId));
  }
}

/** Accepts 9876543210, +91 98765 43210, 919876543210 → "9876543210". */
export function normalisePhone(input: string): string | null {
  let digits = String(input || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}
