import { EntityManager } from 'typeorm';
import { OutboxEventType, OutboxStatus } from '@platform/shared-types';
import { OutboxOrmEntity } from '../persistence/entities/outbox.orm-entity';

export type DeliveryKind = 'DISPATCH_LOG' | 'COLLECTION_REMINDER' | 'WHATSAPP_MESSAGE';

export interface MessageDeliveryPayload {
  kind: DeliveryKind;
  id: string;
}

/**
 * Records, in the caller's transaction, that a message row must be delivered.
 * The outbox relay picks it up after commit and hands it to the delivery
 * queue, so a message is queued if and only if its row was committed.
 */
export async function queueMessageDelivery(
  manager: EntityManager,
  tenantId: string,
  kind: DeliveryKind,
  id: string,
): Promise<void> {
  const event = manager.create(OutboxOrmEntity, {
    tenantId,
    aggregateType: kind,
    aggregateId: id,
    eventType: OutboxEventType.MESSAGE_DELIVERY_REQUESTED,
    payload: { kind, id } satisfies MessageDeliveryPayload as unknown as Record<string, unknown>,
    status: OutboxStatus.PENDING,
  });
  await manager.save(OutboxOrmEntity, event);
}
