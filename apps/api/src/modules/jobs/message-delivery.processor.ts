import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { MessageDeliveryService } from '../notification/message-delivery.service';
import { DeliveryJobData } from './outbox-relay.service';
import { QUEUE_MESSAGE_DELIVERY, intEnv } from './jobs.config';

@Processor(QUEUE_MESSAGE_DELIVERY, { concurrency: intEnv('DELIVERY_CONCURRENCY', 5) })
export class MessageDeliveryProcessor extends WorkerHost {
  private readonly logger = new Logger(MessageDeliveryProcessor.name);

  constructor(private readonly delivery: MessageDeliveryService) {
    super();
  }

  async process(job: Job<DeliveryJobData>): Promise<string> {
    const { tenantId, kind, id } = job.data;
    const isFinalAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    const outcome = await this.delivery.deliver(tenantId, kind, id, isFinalAttempt);
    if (outcome === 'RETRY') {
      // Throwing hands the job back to BullMQ, which retries with backoff.
      throw new Error(`Delivery of ${kind} ${id} failed; retrying`);
    }
    if (outcome === 'FAILED') {
      this.logger.warn(`Delivery of ${kind} ${id} failed permanently`);
    }
    return outcome;
  }
}
