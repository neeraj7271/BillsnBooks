import type { ConnectionOptions } from 'bullmq';

export const QUEUE_MESSAGE_DELIVERY = 'message-delivery';
export const QUEUE_NOTIFICATION_SCAN = 'notification-scan';

/**
 * Env:
 *   REDIS_HOST / REDIS_PORT / REDIS_PASSWORD   queue backend
 *   JOB_WORKERS_ENABLED       default true. Set false on API instances that
 *                             should only serve HTTP (e.g. when running
 *                             dedicated worker instances).
 *   NOTIFICATION_SCAN_CRON    default "0 8 * * *" (08:00 India time, daily)
 *   OUTBOX_POLL_INTERVAL_MS   default 3000
 *   DELIVERY_CONCURRENCY      default 5
 *   SCAN_CONCURRENCY          default 3
 */
export function redisConnection(): ConnectionOptions {
  return {
    host: process.env.REDIS_HOST || 'localhost',
    port: Number(process.env.REDIS_PORT || 6379),
    password: process.env.REDIS_PASSWORD || undefined,
    // Separate Redis database index, e.g. to keep a test or staging instance's queues apart.
    db: Number(process.env.REDIS_DB || 0),
    // Required by BullMQ workers: commands wait for Redis instead of failing.
    maxRetriesPerRequest: null,
  };
}

export function workersEnabled(): boolean {
  return (process.env.JOB_WORKERS_ENABLED || 'true').toLowerCase() !== 'false';
}

export function intEnv(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export const DELIVERY_ATTEMPTS = 5;
