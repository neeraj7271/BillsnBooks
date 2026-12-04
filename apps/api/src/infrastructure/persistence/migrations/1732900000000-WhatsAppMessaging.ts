import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * WhatsApp (Meta Cloud API) messaging and shareable invoice links.
 *
 * - whatsapp_messages (RLS): one row per WhatsApp message a tenant sends. It
 *   drives the background send, the monthly plan limit and the
 *   sent/delivered/read/failed updates from Meta's webhook.
 * - whatsapp_opt_outs (platform): recipients who replied STOP to our
 *   business number. All tenants send from that number, so it is global.
 * - invoice_shares (RLS): private, expiring links to view one invoice. Only a
 *   SHA-256 of the token is stored.
 * - SECURITY DEFINER lookups for the two callers that arrive with no tenant:
 *   Meta's status webhook (by message id) and the public invoice link (by token).
 */
export class WhatsAppMessaging1732900000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "whatsapp_messages" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
        "company_id" uuid NULL,
        "kind" varchar(32) NOT NULL CHECK ("kind" IN ('INVOICE','PAYMENT_REMINDER','TEST')),
        "source_type" varchar(32) NULL CHECK ("source_type" IN ('COLLECTION_REMINDER','DISPATCH_LOG')),
        "source_id" uuid NULL,
        "invoice_id" uuid NULL,
        "to_phone" varchar(20) NOT NULL,
        "recipient_name" varchar(255) NULL,
        "template_name" varchar(100) NOT NULL,
        "template_language" varchar(10) NOT NULL,
        "params" jsonb NOT NULL DEFAULT '[]',
        "status" varchar(16) NOT NULL DEFAULT 'QUEUED'
          CHECK ("status" IN ('QUEUED','SENT','DELIVERED','READ','FAILED','SKIPPED')),
        "provider" varchar(16) NULL,
        "wamid" varchar(128) NULL UNIQUE,
        "error_code" varchar(16) NULL,
        "error_message" text NULL,
        "pricing_category" varchar(32) NULL,
        "billable" boolean NULL,
        "created_by_user_id" uuid NULL,
        "sent_at" timestamptz NULL,
        "delivered_at" timestamptz NULL,
        "read_at" timestamptz NULL,
        "failed_at" timestamptz NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_whatsapp_messages_tenant_created" ON "whatsapp_messages" ("tenant_id", "created_at")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_whatsapp_messages_invoice" ON "whatsapp_messages" ("tenant_id", "invoice_id")`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "whatsapp_opt_outs" (
        "phone" varchar(20) PRIMARY KEY,
        "opted_out_at" timestamptz NOT NULL DEFAULT now(),
        "last_message" text NULL
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "invoice_shares" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
        "company_id" uuid NOT NULL,
        "invoice_id" uuid NOT NULL,
        "token_hash" char(64) NOT NULL UNIQUE,
        "expires_at" timestamptz NOT NULL,
        "revoked_at" timestamptz NULL,
        "created_by_user_id" uuid NULL,
        "view_count" integer NOT NULL DEFAULT 0,
        "last_viewed_at" timestamptz NULL,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_invoice_shares_invoice" ON "invoice_shares" ("tenant_id", "invoice_id")`);

    for (const table of ['whatsapp_messages', 'invoice_shares']) {
      await queryRunner.query(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`);
      await queryRunner.query(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`);
      await queryRunner.query(`DROP POLICY IF EXISTS tenant_isolation_policy ON "${table}"`);
      await queryRunner.query(`
        CREATE POLICY tenant_isolation_policy ON "${table}"
        USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
        WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      `);
    }

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION whatsapp_find_message(p_wamid varchar)
      RETURNS TABLE (tenant_id uuid, id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
      AS $$ SELECT m.tenant_id, m.id FROM whatsapp_messages m WHERE m.wamid = p_wamid LIMIT 1; $$;
    `);
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION invoice_share_resolve(p_token_hash varchar)
      RETURNS TABLE (tenant_id uuid, company_id uuid, invoice_id uuid, expires_at timestamptz, revoked_at timestamptz)
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
      AS $$ SELECT s.tenant_id, s.company_id, s.invoice_id, s.expires_at, s.revoked_at
            FROM invoice_shares s WHERE s.token_hash = p_token_hash LIMIT 1; $$;
    `);
    const fns = ['whatsapp_find_message(varchar)', 'invoice_share_resolve(varchar)'];
    for (const fn of fns) await queryRunner.query(`REVOKE EXECUTE ON FUNCTION ${fn} FROM PUBLIC`);
    await queryRunner.query(`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
          ${fns.map((f) => `GRANT EXECUTE ON FUNCTION ${f} TO app_user;`).join('\n          ')}
          GRANT SELECT, INSERT, UPDATE, DELETE ON whatsapp_messages, whatsapp_opt_outs, invoice_shares TO app_user;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP FUNCTION IF EXISTS invoice_share_resolve(varchar)`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS whatsapp_find_message(varchar)`);
    await queryRunner.query(`DROP TABLE IF EXISTS "invoice_shares"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "whatsapp_opt_outs"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "whatsapp_messages"`);
  }
}
