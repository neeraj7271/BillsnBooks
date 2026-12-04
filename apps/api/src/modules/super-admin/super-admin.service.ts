import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { DataSource } from 'typeorm';
import * as argon2 from 'argon2';
import { getRequiredJwtSecret } from '../../common/config/secrets';
import { EntitlementService } from '../billing/entitlement.service';

@Injectable()
export class SuperAdminService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly jwtService: JwtService,
    private readonly entitlements: EntitlementService,
  ) {}

  async login(emailRaw: string, passwordRaw: string) {
    const email = String(emailRaw || '').trim().toLowerCase();
    const password = String(passwordRaw || '');
    if (!email || !password) {
      throw new BadRequestException('Email and password are required');
    }

    const rows = await this.dataSource.query(
      `SELECT id, email, name, password_hash, is_active FROM super_admins WHERE email = $1 LIMIT 1`,
      [email],
    );
    const sa = rows[0];
    if (!sa) {
      throw new UnauthorizedException('Invalid Super Admin credentials');
    }
    if (!sa.is_active) {
      throw new UnauthorizedException('Super Admin account is deactivated');
    }

    const valid = await argon2.verify(sa.password_hash, password).catch(() => false);
    if (!valid) {
      throw new UnauthorizedException('Invalid Super Admin credentials');
    }

    await this.dataSource.query(`UPDATE super_admins SET last_login_at = now() WHERE id = $1`, [sa.id]);

    const accessToken = await this.jwtService.signAsync(
      {
        sub: sa.id,
        email: sa.email,
        name: sa.name,
        role: 'SUPER_ADMIN',
        scope: 'SUPER_ADMIN',
        tenantId: null,
      },
      { secret: getRequiredJwtSecret(), expiresIn: '12h' },
    );

    return {
      accessToken,
      superAdmin: {
        id: sa.id,
        email: sa.email,
        name: sa.name,
        role: 'SUPER_ADMIN',
      },
    };
  }

  async getMe(superAdminId: string) {
    const rows = await this.dataSource.query(
      `SELECT id, email, name, is_active, last_login_at, created_at FROM super_admins WHERE id = $1 LIMIT 1`,
      [superAdminId],
    );
    const sa = rows[0];
    if (!sa || !sa.is_active) {
      throw new UnauthorizedException('Super Admin session is no longer active');
    }
    return {
      id: sa.id,
      email: sa.email,
      name: sa.name,
      role: 'SUPER_ADMIN',
      lastLoginAt: sa.last_login_at ? new Date(sa.last_login_at).toISOString() : null,
      createdAt: sa.created_at ? new Date(sa.created_at).toISOString() : null,
    };
  }

  async getOverview() {
    const [[row], [payRow]] = await Promise.all([
      this.dataSource.query(`SELECT * FROM admin_overview_stats()`),
      this.dataSource.query(`SELECT * FROM sa_payment_summary()`),
    ]);
    return {
      totalTenants: Number(row?.total_tenants || 0),
      activeSubscriptions: Number(row?.active_subscriptions || 0),
      trialingSubscriptions: Number(row?.trialing_subscriptions || 0),
      expiredOrCancelled: Number(row?.expired_or_cancelled || 0),
      totalCompanies: Number(row?.total_companies || 0),
      totalUsers: Number(row?.total_users || 0),
      openSupportTickets: Number(row?.open_support_tickets || 0),
      failedOutbox: Number(row?.failed_outbox || 0),
      pendingOutbox: Number(row?.pending_outbox || 0),
      totalRevenuePaise: Number(payRow?.total_revenue_paise || 0),
      paidOrdersCount: Number(payRow?.paid_count || 0),
      pendingOrdersCount: Number(payRow?.pending_count || 0),
      failedOrdersCount: Number(payRow?.failed_count || 0),
      offlineOrdersCount: Number(payRow?.offline_count || 0),
    };
  }

  async listClients(opts: { search?: string; status?: string; page?: number; pageSize?: number }) {
    const page = Math.max(1, Number(opts.page || 1));
    const pageSize = Math.min(Math.max(1, Number(opts.pageSize || 25)), 200);
    const offset = (page - 1) * pageSize;
    const search = opts.search?.trim() || null;
    const status = opts.status?.trim() || null;

    const [rows, countRows, suspRows] = await Promise.all([
      this.dataSource.query(`SELECT * FROM admin_list_tenants($1, $2, $3, $4)`, [
        search,
        status,
        pageSize,
        offset,
      ]),
      this.dataSource.query(`SELECT admin_count_tenants($1, $2) AS total`, [search, status]),
      this.dataSource.query(`SELECT id, is_suspended, suspended_reason FROM tenants`).catch(() => []),
    ]);
    const suspMap = new Map<string, { isSuspended: boolean; suspendedReason: string | null }>();
    for (const s of suspRows || []) {
      suspMap.set(s.id, { isSuspended: Boolean(s.is_suspended), suspendedReason: s.suspended_reason || null });
    }
    const total = Number(countRows?.[0]?.total || 0);

    return {
      items: rows.map((r: any) => {
        const susp = suspMap.get(r.tenant_id);
        return {
          tenantId: r.tenant_id,
          tenantName: r.tenant_name,
          slug: r.slug,
          practiceMode: r.practice_mode,
          planCode: r.plan_code,
          billingCycle: r.billing_cycle,
          status: r.sub_status,
          currentPeriodEnd: r.current_period_end ? new Date(r.current_period_end).toISOString() : null,
          graceDays: Number(r.grace_days ?? 7),
          notes: r.notes || null,
          companyCount: Number(r.company_count || 0),
          userCount: Number(r.user_count || 0),
          ownerEmail: r.owner_email || null,
          isSuspended: susp?.isSuspended ?? false,
          suspendedReason: susp?.suspendedReason ?? null,
          createdAt: r.created_at ? new Date(r.created_at).toISOString() : null,
        };
      }),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  async getClientDetail(tenantId: string) {
    const [tenantRows, overrides, state] = await Promise.all([
      this.dataSource.query(
        `SELECT t.id AS tenant_id, t.name AS tenant_name, t.slug, t.practice_mode,
                t.is_suspended, t.suspended_reason, t.created_at,
                s.plan_code, s.billing_cycle, s.status AS sub_status,
                s.current_period_end, s.grace_days, s.notes
         FROM tenants t
         LEFT JOIN subscriptions s ON s.tenant_id = t.id
         WHERE t.id = $1
         LIMIT 1`,
        [tenantId],
      ),
      this.dataSource.query(`SELECT * FROM sa_list_tenant_feature_overrides($1)`, [tenantId]),
      this.entitlements.getState(tenantId).catch(() => null),
    ]);
    const r = tenantRows[0];
    if (!r) throw new NotFoundException('Client not found');
    const client = {
      tenantId: r.tenant_id,
      tenantName: r.tenant_name,
      slug: r.slug,
      practiceMode: r.practice_mode,
      planCode: r.plan_code,
      billingCycle: r.billing_cycle,
      status: r.sub_status,
      currentPeriodEnd: r.current_period_end ? new Date(r.current_period_end).toISOString() : null,
      graceDays: Number(r.grace_days ?? 7),
      notes: r.notes || null,
      isSuspended: Boolean(r.is_suspended),
      suspendedReason: r.suspended_reason || null,
      createdAt: r.created_at ? new Date(r.created_at).toISOString() : null,
    };
    return {
      client,
      entitlements: state,
      featureOverrides: overrides.map((o: any) => ({
        featureKey: o.feature_key,
        enabled: Boolean(o.enabled),
        notes: o.notes || null,
        updatedAt: o.updated_at ? new Date(o.updated_at).toISOString() : null,
      })),
    };
  }

  async setClientSuspended(tenantId: string, suspended: boolean, reason?: string) {
    const rows = await this.dataSource.query(`SELECT * FROM sa_set_tenant_suspended($1, $2, $3)`, [
      tenantId,
      Boolean(suspended),
      reason || null,
    ]);
    const row = rows[0];
    if (!row) throw new NotFoundException('Client not found');
    this.entitlements.invalidate(tenantId);
    return {
      tenantId: row.id,
      name: row.name,
      isSuspended: Boolean(row.is_suspended),
      suspendedReason: row.suspended_reason || null,
    };
  }

  async listPlans() {
    const rows = await this.dataSource.query(
      `SELECT code, name, description, segment, price_monthly_paise, price_yearly_paise,
              limits, features, is_public, is_active, sort_order, updated_at
       FROM billing_plans
       ORDER BY sort_order ASC, code ASC`,
    );
    return rows.map((p: any) => ({
      code: p.code,
      name: p.name,
      description: p.description,
      segment: p.segment,
      priceMonthlyPaise: Number(p.price_monthly_paise),
      priceYearlyPaise: Number(p.price_yearly_paise),
      limits: p.limits,
      features: Array.isArray(p.features) ? p.features : [],
      isPublic: Boolean(p.is_public),
      isActive: Boolean(p.is_active),
      sortOrder: Number(p.sort_order),
      updatedAt: p.updated_at ? new Date(p.updated_at).toISOString() : null,
    }));
  }

  async updatePlan(
    code: string,
    body: {
      name?: string;
      description?: string;
      priceMonthlyPaise?: number;
      priceYearlyPaise?: number;
      limits?: Record<string, number>;
      features?: string[];
      isPublic?: boolean;
      isActive?: boolean;
    },
  ) {
    const existingRows = await this.dataSource.query(`SELECT * FROM billing_plans WHERE code = $1`, [code]);
    const existing = existingRows[0];
    if (!existing) throw new NotFoundException(`Plan '${code}' not found`);

    const name = body.name !== undefined ? String(body.name).trim() : existing.name;
    const description = body.description !== undefined ? String(body.description) : existing.description;
    const priceMonthlyPaise =
      body.priceMonthlyPaise !== undefined ? Math.max(0, Number(body.priceMonthlyPaise)) : existing.price_monthly_paise;
    const priceYearlyPaise =
      body.priceYearlyPaise !== undefined ? Math.max(0, Number(body.priceYearlyPaise)) : existing.price_yearly_paise;
    const limits = body.limits !== undefined ? body.limits : existing.limits;
    const features = body.features !== undefined ? body.features : existing.features;
    const isPublic = body.isPublic !== undefined ? Boolean(body.isPublic) : existing.is_public;
    const isActive = body.isActive !== undefined ? Boolean(body.isActive) : existing.is_active;

    await this.dataSource.query(
      `UPDATE billing_plans
       SET name = $2,
           description = $3,
           price_monthly_paise = $4,
           price_yearly_paise = $5,
           limits = $6::jsonb,
           features = $7::jsonb,
           is_public = $8,
           is_active = $9,
           updated_at = now()
       WHERE code = $1`,
      [
        code,
        name,
        description,
        priceMonthlyPaise,
        priceYearlyPaise,
        JSON.stringify(limits),
        JSON.stringify(features),
        isPublic,
        isActive,
      ],
    );

    this.entitlements.invalidateAll();
    const plans = await this.listPlans();
    return plans.find((p: any) => p.code === code);
  }

  async listFeatures() {
    const rows = await this.dataSource.query(
      `SELECT feature_key, label, description, is_globally_enabled, updated_at
       FROM platform_feature_flags
       ORDER BY feature_key ASC`,
    );
    return rows.map((r: any) => ({
      featureKey: r.feature_key,
      label: r.label,
      description: r.description,
      isGloballyEnabled: Boolean(r.is_globally_enabled),
      updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
    }));
  }

  async toggleGlobalFeature(featureKey: string, isGloballyEnabled: boolean) {
    const rows = await this.dataSource.query(
      `UPDATE platform_feature_flags
       SET is_globally_enabled = $2, updated_at = now()
       WHERE feature_key = $1
       RETURNING feature_key, label, description, is_globally_enabled, updated_at`,
      [featureKey, Boolean(isGloballyEnabled)],
    );
    const r = rows[0];
    if (!r) throw new NotFoundException(`Feature '${featureKey}' not found`);
    this.entitlements.invalidateAll();
    return {
      featureKey: r.feature_key,
      label: r.label,
      description: r.description,
      isGloballyEnabled: Boolean(r.is_globally_enabled),
      updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
    };
  }

  async setClientFeatureOverride(
    tenantId: string,
    featureKey: string,
    enabled: boolean,
    notes: string | undefined,
    adminId: string,
  ) {
    const rows = await this.dataSource.query(
      `SELECT * FROM sa_set_tenant_feature_override($1, $2, $3, $4, $5)`,
      [tenantId, featureKey, Boolean(enabled), notes || null, adminId],
    );
    this.entitlements.invalidate(tenantId);
    const o = rows[0];
    return {
      tenantId: o.tenant_id,
      featureKey: o.feature_key,
      enabled: Boolean(o.enabled),
      notes: o.notes || null,
      updatedAt: o.updated_at ? new Date(o.updated_at).toISOString() : null,
    };
  }

  async clearClientFeatureOverride(tenantId: string, featureKey: string) {
    await this.dataSource.query(`SELECT sa_delete_tenant_feature_override($1, $2)`, [tenantId, featureKey]);
    this.entitlements.invalidate(tenantId);
    return { cleared: true, tenantId, featureKey };
  }

  async listPayments(opts: { search?: string; status?: string; page?: number; pageSize?: number }) {
    const page = Math.max(1, Number(opts.page || 1));
    const pageSize = Math.min(Math.max(1, Number(opts.pageSize || 25)), 200);
    const offset = (page - 1) * pageSize;
    const search = opts.search?.trim() || null;
    const status = opts.status?.trim() || null;

    const [rows, countRows, summaryRows] = await Promise.all([
      this.dataSource.query(`SELECT * FROM sa_list_payments($1, $2, $3, $4)`, [
        search,
        status,
        pageSize,
        offset,
      ]),
      this.dataSource.query(`SELECT sa_count_payments($1, $2) AS total`, [search, status]),
      this.dataSource.query(`SELECT * FROM sa_payment_summary()`),
    ]);
    const total = Number(countRows?.[0]?.total || 0);
    const sum = summaryRows?.[0] || {};

    return {
      summary: {
        totalRevenuePaise: Number(sum.total_revenue_paise || 0),
        paidCount: Number(sum.paid_count || 0),
        pendingCount: Number(sum.pending_count || 0),
        failedCount: Number(sum.failed_count || 0),
        offlineCount: Number(sum.offline_count || 0),
      },
      items: rows.map((r: any) => ({
        id: r.id,
        orderId: r.order_id,
        tenantId: r.tenant_id,
        tenantName: r.tenant_name || 'Unknown Firm',
        provider: r.provider,
        cfOrderId: r.cf_order_id || null,
        cfPaymentId: r.cf_payment_id || null,
        planCode: r.plan_code,
        billingCycle: r.billing_cycle,
        taxablePaise: Number(r.taxable_paise || 0),
        taxPaise: Number(r.tax_paise || 0),
        totalPaise: Number(r.total_paise || 0),
        status: r.status,
        billingName: r.billing_name,
        customerEmail: r.customer_email,
        gstin: r.gstin || null,
        invoiceNumber: r.invoice_number || null,
        paidAt: r.paid_at ? new Date(r.paid_at).toISOString() : null,
        createdAt: r.created_at ? new Date(r.created_at).toISOString() : null,
      })),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  async recordOfflinePayment(body: {
    tenantId: string;
    planCode: string;
    billingCycle: 'MONTHLY' | 'YEARLY';
    amountPaise: number;
    reference: string;
    notes?: string;
  }) {
    if (!body.tenantId || !body.planCode) {
      throw new BadRequestException('tenantId and planCode are required');
    }
    const cycle = body.billingCycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
    const amountPaise = Math.max(0, Math.round(Number(body.amountPaise || 0)));
    const rows = await this.dataSource.query(
      `SELECT * FROM sa_record_offline_payment($1, $2, $3, $4, $5, $6)`,
      [body.tenantId, body.planCode, cycle, amountPaise, body.reference || 'OFFLINE', body.notes || null],
    );
    this.entitlements.invalidate(body.tenantId);
    const res = rows[0];
    return {
      orderId: res?.order_id,
      periodEnd: res?.subscription_period_end
        ? new Date(res.subscription_period_end).toISOString()
        : null,
    };
  }

  async listUsers(opts: { search?: string; role?: string; page?: number; pageSize?: number }) {
    const page = Math.max(1, Number(opts.page || 1));
    const pageSize = Math.min(Math.max(1, Number(opts.pageSize || 25)), 200);
    const offset = (page - 1) * pageSize;
    const search = opts.search?.trim() || null;
    const role = opts.role?.trim() || null;

    const [rows, countRows] = await Promise.all([
      this.dataSource.query(`SELECT * FROM admin_list_users($1, $2, $3, $4)`, [
        search,
        role,
        pageSize,
        offset,
      ]),
      this.dataSource.query(`SELECT admin_count_users($1, $2) AS total`, [search, role]),
    ]);
    const total = Number(countRows?.[0]?.total || 0);

    return {
      items: rows.map((r: any) => ({
        userId: r.user_id,
        tenantId: r.tenant_id,
        tenantName: r.tenant_name || 'Unknown Firm',
        email: r.email,
        firstName: r.first_name,
        lastName: r.last_name,
        role: r.role,
        isActive: Boolean(r.is_active),
        lastLoginAt: r.last_login_at ? new Date(r.last_login_at).toISOString() : null,
        createdAt: r.created_at ? new Date(r.created_at).toISOString() : null,
      })),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  async setUserActive(actorUserId: string, targetUserId: string, isActive: boolean) {
    if (actorUserId === targetUserId && !isActive) {
      throw new BadRequestException('You cannot deactivate your own account.');
    }
    const rows = await this.dataSource.query(`SELECT * FROM admin_set_user_active($1, $2)`, [
      targetUserId,
      isActive,
    ]);
    const updated = rows[0];
    if (!updated) throw new NotFoundException('User not found.');
    return {
      userId: updated.id,
      email: updated.email,
      isActive: Boolean(updated.is_active),
    };
  }

  async getSystemHealth() {
    const [row] = await this.dataSource.query(`SELECT * FROM admin_system_health()`);
    return {
      pendingOutbox: Number(row?.pending_outbox || 0),
      processingOutbox: Number(row?.processing_outbox || 0),
      failedOutbox: Number(row?.failed_outbox || 0),
      sentOutboxLast24h: Number(row?.sent_outbox_last_24h || 0),
      whatsappSentLast24h: Number(row?.whatsapp_sent_last_24h || 0),
      whatsappFailedLast24h: Number(row?.whatsapp_failed_last_24h || 0),
      recentFailedEvents: Array.isArray(row?.recent_failed_events) ? row.recent_failed_events : [],
      integrations: {
        cashfreeConfigured: Boolean(process.env.CASHFREE_APP_ID && process.env.CASHFREE_SECRET_KEY),
        whatsappConfigured: Boolean(process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_ACCESS_TOKEN),
        smtpConfigured: Boolean(process.env.SMTP_HOST || process.env.RESEND_API_KEY),
        supportInboxConfigured: Boolean(process.env.SUPPORT_INBOX_EMAIL),
      },
    };
  }

  async retryFailedOutbox() {
    const [row] = await this.dataSource.query(`SELECT admin_retry_failed_outbox() AS retried`);
    return { retried: Number(row?.retried || 0) };
  }

  async listAuditLogs(opts: { search?: string; page?: number; pageSize?: number }) {
    const page = Math.max(1, Number(opts.page || 1));
    const pageSize = Math.min(Math.max(1, Number(opts.pageSize || 50)), 200);
    const offset = (page - 1) * pageSize;
    const search = opts.search?.trim() || null;

    const rows = await this.dataSource.query(`SELECT * FROM admin_list_audit_logs($1, $2, $3)`, [
      search,
      pageSize,
      offset,
    ]);

    return {
      items: rows.map((r: any) => ({
        id: r.id,
        tenantId: r.tenant_id,
        tenantName: r.tenant_name || 'Platform',
        actorEmail: r.actor_email || 'System',
        entityType: r.entity_type,
        entityId: r.entity_id,
        action: r.action,
        payloadAfter: r.payload_after,
        createdAt: r.created_at ? new Date(r.created_at).toISOString() : null,
      })),
      page,
      pageSize,
    };
  }
}
