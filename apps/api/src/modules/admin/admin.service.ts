import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';

@Injectable()
export class AdminService {
  constructor(private readonly dataSource: DataSource) {}

  async getOverview() {
    const [row] = await this.dataSource.query(`SELECT * FROM admin_overview_stats()`);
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
    };
  }

  async listTenants(opts: { search?: string; status?: string; page?: number; pageSize?: number }) {
    const page = Math.max(1, Number(opts.page || 1));
    const pageSize = Math.min(Math.max(1, Number(opts.pageSize || 25)), 200);
    const offset = (page - 1) * pageSize;
    const search = opts.search?.trim() || null;
    const status = opts.status?.trim() || null;

    const [rows, countRows] = await Promise.all([
      this.dataSource.query(`SELECT * FROM admin_list_tenants($1, $2, $3, $4)`, [
        search,
        status,
        pageSize,
        offset,
      ]),
      this.dataSource.query(`SELECT admin_count_tenants($1, $2) AS total`, [search, status]),
    ]);
    const total = Number(countRows?.[0]?.total || 0);

    return {
      items: rows.map((r: any) => ({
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
        createdAt: r.created_at ? new Date(r.created_at).toISOString() : null,
      })),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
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
        tenantName: r.tenant_name,
        email: r.email,
        firstName: r.first_name,
        lastName: r.last_name,
        role: r.role,
        userKind: r.user_kind,
        isActive: Boolean(r.is_active),
        lastActiveAt: r.last_active_at ? new Date(r.last_active_at).toISOString() : null,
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
      throw new BadRequestException('You cannot deactivate your own platform admin account.');
    }
    const rows = await this.dataSource.query(`SELECT * FROM admin_set_user_active($1, $2)`, [
      targetUserId,
      isActive,
    ]);
    if (!rows.length) {
      throw new NotFoundException(`User ${targetUserId} not found.`);
    }
    return {
      userId: rows[0].id,
      email: rows[0].email,
      isActive: Boolean(rows[0].is_active),
      role: rows[0].role,
    };
  }

  async getSystemHealth() {
    const [row] = await this.dataSource.query(`SELECT * FROM admin_system_health()`);
    const cashfreeConfigured = Boolean(
      process.env.CASHFREE_CLIENT_ID?.trim() && process.env.CASHFREE_CLIENT_SECRET?.trim(),
    );
    const sellerConfigured = Boolean(
      process.env.BILLING_SELLER_LEGAL_NAME?.trim() &&
        process.env.BILLING_SELLER_GSTIN?.trim() &&
        process.env.BILLING_SELLER_ADDRESS?.trim() &&
        process.env.BILLING_SELLER_STATE_CODE?.trim() &&
        process.env.BILLING_SAC_CODE?.trim(),
    );
    const whatsappConfigured = Boolean(
      process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() && process.env.WHATSAPP_ACCESS_TOKEN?.trim(),
    );
    const emailProvider = process.env.EMAIL_PROVIDER || 'log';
    const supportInboxConfigured = Boolean(process.env.SUPPORT_INBOX_EMAIL?.trim());

    return {
      integrations: {
        cashfree: {
          configured: cashfreeConfigured,
          env: process.env.CASHFREE_ENV || 'sandbox',
        },
        billingSeller: {
          configured: sellerConfigured,
          checkoutReady: cashfreeConfigured && sellerConfigured,
        },
        whatsapp: {
          configured: whatsappConfigured,
        },
        email: {
          provider: emailProvider,
          live: emailProvider !== 'log',
        },
        supportInbox: {
          configured: supportInboxConfigured,
          email: process.env.SUPPORT_INBOX_EMAIL || null,
        },
      },
      outbox: {
        pending: Number(row?.outbox_pending || 0),
        failed: Number(row?.outbox_failed || 0),
        published: Number(row?.outbox_published || 0),
        recentFailures: Array.isArray(row?.recent_failures) ? row.recent_failures : [],
      },
      whatsapp24h: {
        sent: Number(row?.whatsapp_sent_24h || 0),
        failed: Number(row?.whatsapp_failed_24h || 0),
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
        actorId: r.actor_id,
        actorEmail: r.actor_email || null,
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
