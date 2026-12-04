import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { OutboxEventType, OutboxStatus } from '@platform/shared-types';
import { UnitOfWorkService } from '../../infrastructure/persistence/unit-of-work/unit-of-work.service';
import { OutboxOrmEntity } from '../../infrastructure/persistence/entities/outbox.orm-entity';
import { MessageDeliveryPayload } from '../../infrastructure/outbox/message-outbox';
import { DELIVERY_ATTEMPTS, QUEUE_MESSAGE_DELIVERY, intEnv } from './jobs.config';

export interface DeliveryJobData extends MessageDeliveryPayload {
  tenantId: string;
  outboxId: string;
}

/** Outbox event types this relay publishes. Others (voucher events) stay PENDING for future consumers. */
const RELAYED_EVENT_TYPES = [OutboxEventType.MESSAGE_DELIVERY_REQUESTED];
const MAX_RELAY_RETRIES = 10;

/**
 * Moves committed outbox events onto the delivery queue. Polls the database on
 * a short interval; several API instances can run it at once because events
 * are claimed with SKIP LOCKED. Delivery is at-least-once: the queue job id is
 * the outbox id, so a re-published event does not create a second job.
 */
@Injectable()
export class OutboxRelayService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(OutboxRelayService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private stopped = false;

  constructor(
    private readonly dataSource: DataSource,
    private readonly uow: UnitOfWorkService,
    @InjectQueue(QUEUE_MESSAGE_DELIVERY) private readonly deliveryQueue: Queue<DeliveryJobData>,
  ) {}

  onApplicationBootstrap(): void {
    const interval = intEnv('OUTBOX_POLL_INTERVAL_MS', 3000);
    this.timer = setInterval(() => void this.tick(), interval);
    this.logger.log(`Outbox relay polling every ${interval} ms`);
  }

  onApplicationShutdown(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
  }

  /** One relay pass. Public so tests and admin tooling can drive it directly. */
  async tick(): Promise<number> {
    if (this.running || this.stopped) return 0;
    this.running = true;
    let published = 0;
    try {
      const rows: Array<{ id: string; tenant_id: string; payload: MessageDeliveryPayload; retry_count: number }> =
        await this.dataSource.query(`SELECT * FROM outbox_claim_batch($1::text[], $2)`, [RELAYED_EVENT_TYPES, 100]);

      for (const row of rows) {
        try {
          await this.deliveryQueue.add(
            'deliver',
            { tenantId: row.tenant_id, outboxId: row.id, kind: row.payload.kind, id: row.payload.id },
            {
              jobId: `outbox-${row.id}`,
              attempts: DELIVERY_ATTEMPTS,
              backoff: { type: 'exponential', delay: 30_000 },
              removeOnComplete: { age: 7 * 86400 },
              removeOnFail: { age: 30 * 86400 },
            },
          );
          await this.mark(row.tenant_id, row.id, { status: OutboxStatus.PUBLISHED, publishedAt: new Date(), errorMessage: null });
          published++;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          const retries = (row.retry_count || 0) + 1;
          this.logger.error(`Outbox event ${row.id} could not be published (try ${retries}): ${message}`);
          await this.mark(row.tenant_id, row.id, {
            status: retries >= MAX_RELAY_RETRIES ? OutboxStatus.FAILED : OutboxStatus.PENDING,
            retryCount: retries,
            errorMessage: message,
          }).catch(() => undefined);
        }
      }
    } catch (err) {
      this.logger.error(`Outbox relay pass failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.running = false;
    }
    return published;
  }

  private mark(
    tenantId: string,
    id: string,
    fields: Pick<Partial<OutboxOrmEntity>, 'status' | 'publishedAt' | 'errorMessage' | 'retryCount'>,
  ): Promise<void> {
    return UnitOfWorkService.runWithContext({ tenantId }, () =>
      this.uow.executeInTransaction(async (qr) => {
        await qr.manager.update(OutboxOrmEntity, { id }, fields as any);
      }),
    );
  }
}
