import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { TenantContextInterceptor } from './common/interceptors/tenant-context.interceptor';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppDataSource } from './infrastructure/persistence/data-source';
import { PersistenceModule } from './infrastructure/persistence/persistence.module';
import { StorageModule } from './modules/storage/storage.module';
import { AuthModule } from './modules/auth/auth.module';
import { EmailModule } from './modules/email/email.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { BillingModule } from './modules/billing/billing.module';
import { WhatsAppModule } from './modules/whatsapp/whatsapp.module';
import { SupportModule } from './modules/support/support.module';
import { AdminModule } from './modules/admin/admin.module';
import { SuperAdminModule } from './modules/super-admin/super-admin.module';
import { SubscriptionGuard } from './modules/billing/subscription.guard';
import { VoucherModule } from './modules/voucher/voucher.module';
import { IntelligenceModule } from './modules/intelligence/intelligence.module';
import { RuleEngineModule } from './modules/rule-engine/rule-engine.module';
import { ImportModule } from './modules/import/import.module';
import { TallyModule } from './modules/tally/tally.module';
import { CompanyModule } from './modules/company/company.module';
import { LedgerModule } from './modules/ledger/ledger.module';
import { PeriodModule } from './modules/period/period.module';
import { ReportsModule } from './modules/reports/reports.module';
import { PartyModule } from './modules/party/party.module';
import { ItemModule } from './modules/item/item.module';
import { InvoiceModule } from './modules/invoice/invoice.module';
import { NotificationModule } from './modules/notification/notification.module';
import { PracticeModule } from './modules/practice/practice.module';
import { TeamModule } from './modules/team/team.module';
import { CollectionsModule } from './modules/collections/collections.module';
import { MetricsModule } from './modules/metrics/metrics.module';
import { SettingsModule } from './modules/settings/settings.module';
import { NumberingModule } from './modules/numbering/numbering.module';
import { DevModule } from './modules/dev/dev.module';
import { HealthController } from './modules/health/health.controller';

@Module({
  imports: [
    TypeOrmModule.forRoot(AppDataSource.options),
    PersistenceModule,
    StorageModule,
    AuthModule,
    EmailModule,
    JobsModule.forRoot(),
    BillingModule,
    WhatsAppModule,
    SupportModule,
    AdminModule,
    SuperAdminModule,
    VoucherModule,
    IntelligenceModule,
    RuleEngineModule,
    ImportModule,
    TallyModule,
    CompanyModule,
    LedgerModule,
    PeriodModule,
    ReportsModule,
    PartyModule,
    ItemModule,
    InvoiceModule,
    NotificationModule,
    PracticeModule,
    TeamModule,
    CollectionsModule,
    MetricsModule,
    SettingsModule,
    NumberingModule,
    DevModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    // After auth and roles: blocks writes once a subscription has expired.
    { provide: APP_GUARD, useClass: SubscriptionGuard },
    { provide: APP_INTERCEPTOR, useClass: TenantContextInterceptor },
  ],
})
export class AppModule {}
