import { ForbiddenException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { UnitOfWorkService } from '../../infrastructure/persistence/unit-of-work/unit-of-work.service';
import {
  BillingPlanOrmEntity,
  PlanLimits,
  SubscriptionOrmEntity,
} from '../../infrastructure/persistence/entities/billing.orm-entity';
import { TenantOrmEntity } from '../../infrastructure/persistence/entities/tenant.orm-entity';
import { CompanyOrmEntity } from '../../infrastructure/persistence/entities/company.orm-entity';
import { UserOrmEntity } from '../../infrastructure/persistence/entities/user.orm-entity';
import { TeamInvitationOrmEntity } from '../../infrastructure/persistence/entities/team-and-review.orm-entity';
import { EffectiveStatus, effectiveStatus, istMonthStart } from './billing-math';

export interface EntitlementState {
  planCode: string;
  planName: string;
  limits: PlanLimits;
  features: string[];
  status: EffectiveStatus;
  /** True once the subscription has expired (after any grace period): writes are blocked. */
  readOnly: boolean;
  isSuspended: boolean;
  suspendedReason: string | null;
  periodEnd: Date;
  graceEndsAt: Date | null;
}

export type LimitedResource = 'companies' | 'users';

export class PlanLimitReachedException extends ForbiddenException {}

export class SubscriptionExpiredException extends HttpException {
  constructor() {
    super(
      'Your subscription has ended, so your data is read-only. Renew under Settings → Billing to continue editing.',
      HttpStatus.PAYMENT_REQUIRED,
    );
  }
}

export function trialDays(): number {
  const n = Number(process.env.TRIAL_DAYS);
  return Number.isFinite(n) && n > 0 ? n : 14;
}

/** The trial plan for a new tenant: businesses get Business, firms get CA Practice 100. */
export function trialPlanFor(practiceMode: string | null | undefined): string {
  return practiceMode === 'BUSINESS' ? 'BUSINESS' : 'CA_100';
}

const CACHE_TTL_MS = 30_000;

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 10 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

/**
 * Plan limits and subscription state for a tenant. Reads are cached for 30 s
 * per API instance; anything that changes a subscription calls invalidate().
 */
@Injectable()
export class EntitlementService {
  private readonly cache = new Map<string, { value: EntitlementState; expiresAt: number }>();

  constructor(private readonly uow: UnitOfWorkService) {}

  invalidate(tenantId: string): void {
    this.cache.delete(tenantId);
  }

  invalidateAll(): void {
    this.cache.clear();
  }

  async getState(tenantId: string): Promise<EntitlementState> {
    const hit = this.cache.get(tenantId);
    if (hit && hit.expiresAt > Date.now()) return hit.value;

    // Guards run before the tenant-context interceptor, so set the context here.
    const value = await UnitOfWorkService.runWithContext({ tenantId }, () =>
      this.uow.executeInTransaction(async (qr) => {
        const sub = await this.ensureSubscription(qr.manager, tenantId);
        const plan = await qr.manager.findOneOrFail(BillingPlanOrmEntity, { where: { code: sub.planCode } });
        const eff = effectiveStatus(sub);
        const [globalFlags, overrides, tenantRows] = await Promise.all([
          qr.manager.query(`SELECT feature_key, is_globally_enabled FROM platform_feature_flags`).catch(() => []),
          qr.manager.query(`SELECT feature_key, enabled FROM tenant_feature_overrides WHERE tenant_id = $1`, [tenantId]).catch(() => []),
          qr.manager.query(`SELECT is_suspended, suspended_reason FROM tenants WHERE id = $1 LIMIT 1`, [tenantId]).catch(() => []),
        ]);
        const tenantRow = tenantRows?.[0];
        const disabledGlobally = new Set<string>(
          (globalFlags || []).filter((f: any) => f.is_globally_enabled === false).map((f: any) => String(f.feature_key)),
        );
        const featureSet = new Set<string>((plan.features || []).filter((f) => !disabledGlobally.has(f)));
        for (const ov of overrides || []) {
          const key = String(ov.feature_key);
          if (ov.enabled) {
            if (!disabledGlobally.has(key)) featureSet.add(key);
          } else {
            featureSet.delete(key);
          }
        }
        return {
          planCode: plan.code,
          planName: plan.name,
          limits: plan.limits,
          features: Array.from(featureSet),
          status: eff.status,
          readOnly: eff.status === 'EXPIRED',
          isSuspended: Boolean(tenantRow?.is_suspended),
          suspendedReason: tenantRow?.suspended_reason || null,
          periodEnd: sub.currentPeriodEnd,
          graceEndsAt: eff.graceEndsAt,
        } satisfies EntitlementState;
      }),
    );
    this.cache.set(tenantId, { value, expiresAt: Date.now() + CACHE_TTL_MS });
    return value;
  }

  /**
   * Returns the tenant's subscription, creating a trial if it has none (for
   * tenants created by any path that did not create one).
   */
  async ensureSubscription(manager: EntityManager, tenantId: string): Promise<SubscriptionOrmEntity> {
    const existing = await manager.findOne(SubscriptionOrmEntity, { where: { tenantId } });
    if (existing) return existing;
    const tenant = await manager.findOne(TenantOrmEntity, { where: { id: tenantId } });
    return this.createTrial(manager, tenantId, tenant?.practiceMode);
  }

  async createTrial(manager: EntityManager, tenantId: string, practiceMode?: string | null): Promise<SubscriptionOrmEntity> {
    const now = new Date();
    await manager
      .createQueryBuilder()
      .insert()
      .into(SubscriptionOrmEntity)
      .values({
        tenantId,
        planCode: trialPlanFor(practiceMode),
        billingCycle: null,
        status: 'TRIALING',
        currentPeriodStart: now,
        currentPeriodEnd: new Date(now.getTime() + trialDays() * 86_400_000),
      })
      .orIgnore()
      .execute();
    return manager.findOneOrFail(SubscriptionOrmEntity, { where: { tenantId } });
  }

  /**
   * Current usage of the limited resources. Pending invitations count as users.
   * Storage is every stored file version that is not deleted; deleted files
   * stop counting immediately (they are purged after the retention period).
   */
  async usage(
    manager: EntityManager,
    tenantId: string,
  ): Promise<Record<LimitedResource, number> & { storageBytes: number; whatsappThisMonth: number }> {
    const [companies, users, invites, storageBytes, whatsappThisMonth] = await Promise.all([
      manager.count(CompanyOrmEntity, { where: { tenantId, isActive: true } }),
      manager.count(UserOrmEntity, { where: { tenantId, isActive: true } }),
      manager.count(TeamInvitationOrmEntity, { where: { tenantId, status: 'PENDING' } }),
      this.storageBytes(manager, tenantId),
      this.whatsappThisMonth(manager, tenantId),
    ]);
    return { companies, users: users + invites, storageBytes, whatsappThisMonth };
  }

  /** WhatsApp messages this IST month that count against the plan (queued ones too, so the limit can't be overshot). */
  async whatsappThisMonth(manager: EntityManager, tenantId: string): Promise<number> {
    const [row] = await manager.query(
      `SELECT count(*)::int AS n FROM whatsapp_messages
        WHERE tenant_id = $1 AND created_at >= $2 AND status IN ('QUEUED','SENT','DELIVERED','READ')`,
      [tenantId, istMonthStart()],
    );
    return Number(row?.n ?? 0);
  }

  async storageBytes(manager: EntityManager, tenantId: string): Promise<number> {
    const [row] = await manager.query(
      `SELECT COALESCE(SUM(size_bytes), 0)::bigint AS bytes FROM document_files WHERE tenant_id = $1 AND is_deleted = false`,
      [tenantId],
    );
    return Number(row?.bytes ?? 0);
  }

  /** Throws if storing `bytes` more would exceed the plan's storage, or if the account is read-only. */
  async assertCanStore(manager: EntityManager, tenantId: string, bytes: number): Promise<void> {
    const state = await this.getState(tenantId);
    if (state.readOnly) throw new SubscriptionExpiredException();
    await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`plan-limit:storage:${tenantId}`]);
    const used = await this.storageBytes(manager, tenantId);
    const limit = state.limits.storageGb * 1024 ** 3;
    if (used + bytes > limit) {
      throw new PlanLimitReachedException(
        `Storage full: your ${state.planName} plan includes ${state.limits.storageGb} GB and ${formatBytes(used)} is used, ` +
          `so this ${formatBytes(bytes)} file does not fit. Delete files you no longer need or upgrade under Settings → Billing.`,
      );
    }
  }

  /** Throws if adding `count` more of `resource` would exceed the plan, or if the account is read-only. */
  async assertCanAdd(manager: EntityManager, tenantId: string, resource: LimitedResource, count = 1): Promise<void> {
    const state = await this.getState(tenantId);
    if (state.readOnly) throw new SubscriptionExpiredException();
    // Serialise concurrent additions for this tenant so two requests can't both
    // pass the count check (held until the caller's transaction ends).
    await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`plan-limit:${resource}:${tenantId}`]);
    const used = (await this.usage(manager, tenantId))[resource];
    const limit = state.limits[resource];
    if (used + count > limit) {
      const noun = resource === 'companies' ? 'companies' : 'users (including pending invitations)';
      throw new PlanLimitReachedException(
        `Your ${state.planName} plan allows ${limit} ${noun}; you already have ${used}. Upgrade under Settings → Billing.`,
      );
    }
  }
}
