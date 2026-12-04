import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { EntitlementService, SubscriptionExpiredException } from './entitlement.service';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
/** Always allowed, so an expired account can still sign in, pay and be managed. */
// Support stays open to expired accounts: they may need help to renew.
const ALWAYS_ALLOWED_PREFIXES = ['/v1/auth/', '/v1/billing/', '/v1/admin/', '/v1/super-admin/', '/v1/support/'];

/**
 * Read-only mode: once a subscription has expired (after the grace period),
 * every state-changing request is refused with 402. Reading and exporting
 * still work, so a customer can always get their data out.
 */
@Injectable()
export class SubscriptionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly entitlements: EntitlementService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest();
    const path: string = req.path || req.originalUrl || '';
    if (ALWAYS_ALLOWED_PREFIXES.some((p) => path.startsWith(p))) return true;

    const user = req.user;
    if (!user?.tenantId || user.role === 'SUPER_ADMIN') return true;

    const state = await this.entitlements.getState(user.tenantId);
    if (state.isSuspended) {
      throw new ForbiddenException(
        state.suspendedReason
          ? `Account suspended: ${state.suspendedReason}`
          : 'Your account has been suspended. Please contact support.',
      );
    }
    if (SAFE_METHODS.has(String(req.method).toUpperCase())) return true;
    if (state.readOnly) throw new SubscriptionExpiredException();
    return true;
  }
}
