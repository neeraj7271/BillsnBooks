import { DynamicModule, Injectable, Logger, Module, OnApplicationBootstrap } from '@nestjs/common';
import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { NotificationModule } from '../notification/notification.module';
import { OutboxRelayService } from './outbox-relay.service';
import { MessageDeliveryProcessor } from './message-delivery.processor';
import {
  BILLING_REMINDERS_JOB,
  FAN_OUT_JOB,
  NotificationScanProcessor,
  SUPPORT_AUTO_CLOSE_JOB,
  VAULT_PURGE_JOB,
} from './notification-scan.processor';
import { QUEUE_MESSAGE_DELIVERY, QUEUE_NOTIFICATION_SCAN, redisConnection, workersEnabled } from './jobs.config';

/** Registers the repeating schedules (idempotent: safe on every boot and on every instance). */
@Injectable()
class JobSchedules implements OnApplicationBootstrap {
  private readonly logger = new Logger('JobSchedules');

  constructor(@InjectQueue(QUEUE_NOTIFICATION_SCAN) private readonly scanQueue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    const pattern = process.env.NOTIFICATION_SCAN_CRON || '0 8 * * *';
    await this.scanQueue.upsertJobScheduler(
      'daily-notification-scan',
      { pattern, tz: 'Asia/Kolkata' },
      { name: FAN_OUT_JOB, opts: { removeOnComplete: { age: 30 * 86400 }, removeOnFail: { age: 30 * 86400 } } },
    );
    this.logger.log(`Daily notification scan scheduled: "${pattern}" (Asia/Kolkata)`);

    const billingPattern = process.env.BILLING_REMINDER_CRON || '30 9 * * *';
    await this.scanQueue.upsertJobScheduler(
      'daily-billing-reminders',
      { pattern: billingPattern, tz: 'Asia/Kolkata' },
      { name: BILLING_REMINDERS_JOB, opts: { removeOnComplete: { age: 30 * 86400 }, removeOnFail: { age: 30 * 86400 } } },
    );
    this.logger.log(`Daily subscription renewal reminders scheduled: "${billingPattern}" (Asia/Kolkata)`);

    const purgePattern = process.env.VAULT_PURGE_CRON || '0 3 * * *';
    await this.scanQueue.upsertJobScheduler(
      'daily-vault-purge',
      { pattern: purgePattern, tz: 'Asia/Kolkata' },
      { name: VAULT_PURGE_JOB, opts: { removeOnComplete: { age: 30 * 86400 }, removeOnFail: { age: 30 * 86400 } } },
    );
    this.logger.log(`Daily purge of deleted vault files scheduled: "${purgePattern}" (Asia/Kolkata)`);

    const supportPattern = process.env.SUPPORT_AUTO_CLOSE_CRON || '15 3 * * *';
    await this.scanQueue.upsertJobScheduler(
      'daily-support-auto-close',
      { pattern: supportPattern, tz: 'Asia/Kolkata' },
      { name: SUPPORT_AUTO_CLOSE_JOB, opts: { removeOnComplete: { age: 30 * 86400 }, removeOnFail: { age: 30 * 86400 } } },
    );
    this.logger.log(`Daily auto-close of resolved support tickets scheduled: "${supportPattern}" (Asia/Kolkata)`);
  }
}

/**
 * Background jobs on BullMQ (Redis). Workers, the outbox relay and the
 * schedules run only when JOB_WORKERS_ENABLED is not "false", so HTTP-only
 * instances can still be deployed separately from worker instances.
 */
@Module({})
export class JobsModule {
  static forRoot(): DynamicModule {
    const queues = BullModule.registerQueue({ name: QUEUE_MESSAGE_DELIVERY }, { name: QUEUE_NOTIFICATION_SCAN });
    const workers = workersEnabled()
      ? [OutboxRelayService, MessageDeliveryProcessor, NotificationScanProcessor, JobSchedules]
      : [];
    if (!workersEnabled()) {
      new Logger('JobsModule').warn('JOB_WORKERS_ENABLED=false: this instance runs no background jobs.');
    }
    return {
      module: JobsModule,
      imports: [BullModule.forRoot({ connection: redisConnection() }), queues, NotificationModule],
      providers: workers,
      exports: [queues],
    };
  }
}
