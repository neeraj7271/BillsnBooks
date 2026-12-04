import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Background jobs and real message delivery.
 *
 * - Background workers run outside any request, so they have no tenant context
 *   and row-level security hides every row from them. A few narrow SECURITY
 *   DEFINER helpers give them exactly the cross-tenant reads they need (the
 *   list of companies to scan, and a batch of outbox events to publish) and
 *   nothing else. Like the auth helpers, they must be owned by a role that
 *   bypasses RLS (the role that runs migrations).
 * - Delivery rows start QUEUED and only become SENT when a provider accepts
 *   the message, so the defaults no longer claim SENT.
 */
export class BackgroundJobsAndMessageDelivery1732600000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    // ---- outbox: claim tracking --------------------------------------------
    await queryRunner.query(`ALTER TABLE "outbox" ADD COLUMN IF NOT EXISTS "claimed_at" timestamptz NULL`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_outbox_status_created" ON "outbox" ("status", "created_at")`,
    );

    // ---- notification_dispatch_logs: real delivery state ---------------------
    await queryRunner.query(`ALTER TABLE "notification_dispatch_logs" ALTER COLUMN "status" SET DEFAULT 'QUEUED'`);
    await queryRunner.query(`ALTER TABLE "notification_dispatch_logs" ADD COLUMN IF NOT EXISTS "provider" varchar(32) NULL`);
    await queryRunner.query(
      `ALTER TABLE "notification_dispatch_logs" ADD COLUMN IF NOT EXISTS "provider_message_id" varchar(255) NULL`,
    );
    await queryRunner.query(`ALTER TABLE "notification_dispatch_logs" ADD COLUMN IF NOT EXISTS "sent_at" timestamptz NULL`);

    // ---- collection_reminders: real delivery state ---------------------------
    await queryRunner.query(`ALTER TABLE "collection_reminders" ALTER COLUMN "status" SET DEFAULT 'QUEUED'`);
    await queryRunner.query(`ALTER TABLE "collection_reminders" ALTER COLUMN "sent_at" DROP NOT NULL`);
    await queryRunner.query(`ALTER TABLE "collection_reminders" ALTER COLUMN "sent_at" DROP DEFAULT`);
    await queryRunner.query(`ALTER TABLE "collection_reminders" ADD COLUMN IF NOT EXISTS "provider" varchar(32) NULL`);
    await queryRunner.query(
      `ALTER TABLE "collection_reminders" ADD COLUMN IF NOT EXISTS "provider_message_id" varchar(255) NULL`,
    );
    await queryRunner.query(`ALTER TABLE "collection_reminders" ADD COLUMN IF NOT EXISTS "error_message" text NULL`);

    // ---- cross-tenant helpers for background workers ------------------------
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION jobs_list_active_companies()
      RETURNS TABLE (tenant_id uuid, company_id uuid)
      LANGUAGE sql
      STABLE
      SECURITY DEFINER
      SET search_path = public
      AS $$
        SELECT c.tenant_id, c.id FROM companies c WHERE c.is_active = true ORDER BY c.tenant_id, c.id;
      $$;
    `);

    // Claims up to p_limit events of the given types. Rows stuck in PROCESSING
    // for over 5 minutes (a worker died mid-publish) are claimed again.
    // SKIP LOCKED lets several API instances relay in parallel safely.
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION outbox_claim_batch(p_event_types text[], p_limit int)
      RETURNS TABLE (
        id uuid, tenant_id uuid, event_type varchar, aggregate_type varchar,
        aggregate_id uuid, payload jsonb, retry_count int
      )
      LANGUAGE sql
      SECURITY DEFINER
      SET search_path = public
      AS $$
        UPDATE outbox o
           SET status = 'PROCESSING', claimed_at = now()
         WHERE o.id IN (
           SELECT i.id FROM outbox i
            WHERE i.event_type = ANY(p_event_types)
              AND (i.status = 'PENDING'
                   OR (i.status = 'PROCESSING' AND i.claimed_at < now() - interval '5 minutes'))
            ORDER BY i.created_at
            LIMIT GREATEST(1, LEAST(p_limit, 500))
            FOR UPDATE SKIP LOCKED
         )
        RETURNING o.id, o.tenant_id, o.event_type, o.aggregate_type, o.aggregate_id, o.payload, o.retry_count;
      $$;
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION outbox_pending_count()
      RETURNS bigint
      LANGUAGE sql
      STABLE
      SECURITY DEFINER
      SET search_path = public
      AS $$
        SELECT count(*) FROM outbox WHERE status IN ('PENDING', 'PROCESSING');
      $$;
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
          GRANT EXECUTE ON FUNCTION jobs_list_active_companies() TO app_user;
          GRANT EXECUTE ON FUNCTION outbox_claim_batch(text[], int) TO app_user;
          GRANT EXECUTE ON FUNCTION outbox_pending_count() TO app_user;
        END IF;
      END
      $$;
    `);
    // Functions are executable by PUBLIC by default; restrict them to app_user.
    await queryRunner.query(`REVOKE EXECUTE ON FUNCTION jobs_list_active_companies() FROM PUBLIC`);
    await queryRunner.query(`REVOKE EXECUTE ON FUNCTION outbox_claim_batch(text[], int) FROM PUBLIC`);
    await queryRunner.query(`REVOKE EXECUTE ON FUNCTION outbox_pending_count() FROM PUBLIC`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP FUNCTION IF EXISTS outbox_pending_count()`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS outbox_claim_batch(text[], int)`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS jobs_list_active_companies()`);

    await queryRunner.query(`ALTER TABLE "collection_reminders" DROP COLUMN IF EXISTS "error_message"`);
    await queryRunner.query(`ALTER TABLE "collection_reminders" DROP COLUMN IF EXISTS "provider_message_id"`);
    await queryRunner.query(`ALTER TABLE "collection_reminders" DROP COLUMN IF EXISTS "provider"`);
    await queryRunner.query(`UPDATE "collection_reminders" SET "sent_at" = "created_at" WHERE "sent_at" IS NULL`);
    await queryRunner.query(`ALTER TABLE "collection_reminders" ALTER COLUMN "sent_at" SET DEFAULT now()`);
    await queryRunner.query(`ALTER TABLE "collection_reminders" ALTER COLUMN "sent_at" SET NOT NULL`);
    await queryRunner.query(`ALTER TABLE "collection_reminders" ALTER COLUMN "status" SET DEFAULT 'SENT'`);

    await queryRunner.query(`ALTER TABLE "notification_dispatch_logs" DROP COLUMN IF EXISTS "sent_at"`);
    await queryRunner.query(`ALTER TABLE "notification_dispatch_logs" DROP COLUMN IF EXISTS "provider_message_id"`);
    await queryRunner.query(`ALTER TABLE "notification_dispatch_logs" DROP COLUMN IF EXISTS "provider"`);
    await queryRunner.query(`ALTER TABLE "notification_dispatch_logs" ALTER COLUMN "status" SET DEFAULT 'SENT'`);

    await queryRunner.query(`DROP INDEX IF EXISTS "idx_outbox_status_created"`);
    await queryRunner.query(`ALTER TABLE "outbox" DROP COLUMN IF EXISTS "claimed_at"`);
  }
}
