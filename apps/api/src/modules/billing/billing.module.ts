import { Global, Module } from '@nestjs/common';
import { BillingAdminController, BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { CashfreeClient } from './cashfree.client';
import { EntitlementService } from './entitlement.service';
import { SubscriptionGuard } from './subscription.guard';

/** Global so any module can check plan limits through EntitlementService. */
@Global()
@Module({
  controllers: [BillingController, BillingAdminController],
  providers: [BillingService, CashfreeClient, EntitlementService, SubscriptionGuard],
  exports: [BillingService, EntitlementService, SubscriptionGuard],
})
export class BillingModule {}
