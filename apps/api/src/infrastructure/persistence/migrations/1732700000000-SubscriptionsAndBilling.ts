import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Subscriptions and billing (Cashfree one-time payment orders).
 *
 * Platform tables (no tenant_id, no RLS): billing_plans, billing_invoice_counters,
 * billing_webhook_events. Tenant tables (RLS, same policy as everything else):
 * subscriptions, billing_orders, billing_invoices.
 *
 * Money is stored in paise (integers). Plan prices exclude GST.
 * SECURITY DEFINER helpers give webhooks and background jobs the few
 * cross-tenant reads they need; they must be owned by the migration role.
 */
export class SubscriptionsAndBilling1732700000000 implements MigrationInterface {
  private readonly tenantTables = ['subscriptions', 'billing_orders', 'billing_invoices'];

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "billing_plans" (
        "code" varchar(32) PRIMARY KEY,
        "name" varchar(100) NOT NULL,
        "description" text NOT NULL DEFAULT '',
        "segment" varchar(32) NOT NULL,
        "price_monthly_paise" integer NOT NULL CHECK ("price_monthly_paise" >= 0),
        "price_yearly_paise" integer NOT NULL CHECK ("price_yearly_paise" >= 0),
        "limits" jsonb NOT NULL,
        "features" jsonb NOT NULL DEFAULT '[]',
        "is_public" boolean NOT NULL DEFAULT true,
        "is_active" boolean NOT NULL DEFAULT true,
        "sort_order" integer NOT NULL DEFAULT 0,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);

    // Starting catalogue. ON CONFLICT DO NOTHING: re-running never overwrites
    // prices that have been edited since.
    await queryRunner.query(`
      INSERT INTO "billing_plans" ("code","name","description","segment","price_monthly_paise","price_yearly_paise","limits","features","sort_order") VALUES
      ('BILLING','Billing','GST billing for an individual or a single shop.','INDIVIDUAL',19900,199900,
        '{"companies":1,"users":1,"storageGb":1,"whatsappPerMonth":50}','["invoicing","gst_reports"]',10),
      ('BUSINESS','Business','Billing, accounting and GST for a growing business.','BUSINESS',59900,599900,
        '{"companies":3,"users":5,"storageGb":10,"whatsappPerMonth":300}','["invoicing","gst_reports","accounting","collections","tally_import"]',20),
      ('CA_100','CA Practice 100','For CA firms with up to 100 client companies.','CA_FIRM',499900,4999900,
        '{"companies":100,"users":10,"storageGb":100,"whatsappPerMonth":2000}','["invoicing","gst_reports","accounting","collections","tally_import","practice","document_vault"]',30),
      ('CA_1000','CA Practice 1000','For large firms with up to 1,000 client companies.','CA_FIRM',3999900,39999900,
        '{"companies":1000,"users":50,"storageGb":1024,"whatsappPerMonth":10000}','["invoicing","gst_reports","accounting","collections","tally_import","practice","document_vault"]',40)
      ON CONFLICT ("code") DO NOTHING
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "subscriptions" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "tenant_id" uuid NOT NULL UNIQUE REFERENCES "tenants"("id") ON DELETE CASCADE,
        "plan_code" varchar(32) NOT NULL REFERENCES "billing_plans"("code"),
        "billing_cycle" varchar(16) NULL CHECK ("billing_cycle" IN ('MONTHLY','YEARLY')),
        "status" varchar(16) NOT NULL CHECK ("status" IN ('TRIALING','ACTIVE','CANCELLED')),
        "current_period_start" timestamptz NOT NULL,
        "current_period_end" timestamptz NOT NULL,
        "grace_days" integer NOT NULL DEFAULT 7,
        "last_reminder_key" varchar(64) NULL,
        "notes" text NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "billing_orders" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
        "order_id" varchar(45) NOT NULL UNIQUE,
        "provider" varchar(16) NOT NULL DEFAULT 'CASHFREE',
        "cf_order_id" varchar(64) NULL,
        "plan_code" varchar(32) NOT NULL REFERENCES "billing_plans"("code"),
        "billing_cycle" varchar(16) NOT NULL CHECK ("billing_cycle" IN ('MONTHLY','YEARLY')),
        "taxable_paise" integer NOT NULL,
        "tax_paise" integer NOT NULL,
        "total_paise" integer NOT NULL,
        "billing_name" varchar(255) NOT NULL,
        "gstin" varchar(15) NULL,
        "state_code" varchar(2) NOT NULL,
        "customer_email" varchar(255) NOT NULL,
        "customer_phone" varchar(20) NOT NULL,
        "status" varchar(16) NOT NULL DEFAULT 'CREATED' CHECK ("status" IN ('CREATED','PAID','EXPIRED','FAILED')),
        "cf_payment_id" varchar(64) NULL,
        "paid_at" timestamptz NULL,
        "applied_at" timestamptz NULL,
        "created_by_user_id" uuid NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_billing_orders_tenant" ON "billing_orders" ("tenant_id", "created_at")`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "billing_invoices" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
        "billing_order_id" uuid NOT NULL UNIQUE REFERENCES "billing_orders"("id"),
        "invoice_number" varchar(40) NOT NULL UNIQUE,
        "invoice_date" date NOT NULL,
        "plan_code" varchar(32) NOT NULL,
        "plan_name" varchar(100) NOT NULL,
        "billing_cycle" varchar(16) NOT NULL,
        "period_start" timestamptz NOT NULL,
        "period_end" timestamptz NOT NULL,
        "billing_name" varchar(255) NOT NULL,
        "gstin" varchar(15) NULL,
        "place_of_supply" varchar(2) NOT NULL,
        "seller" jsonb NOT NULL,
        "taxable_paise" integer NOT NULL,
        "cgst_paise" integer NOT NULL DEFAULT 0,
        "sgst_paise" integer NOT NULL DEFAULT 0,
        "igst_paise" integer NOT NULL DEFAULT 0,
        "total_paise" integer NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_billing_invoices_tenant" ON "billing_invoices" ("tenant_id", "invoice_date")`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "billing_invoice_counters" (
        "financial_year" varchar(7) PRIMARY KEY,
        "last_number" integer NOT NULL DEFAULT 0
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "billing_webhook_events" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "provider" varchar(16) NOT NULL,
        "event_key" varchar(64) NOT NULL UNIQUE,
        "event_type" varchar(64) NULL,
        "order_id" varchar(45) NULL,
        "payload" jsonb NOT NULL,
        "received_at" timestamptz NOT NULL DEFAULT now(),
        "processed_at" timestamptz NULL,
        "error" text NULL
      )
    `);

    for (const table of this.tenantTables) {
      await queryRunner.query(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`);
      await queryRunner.query(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`);
      await queryRunner.query(`DROP POLICY IF EXISTS tenant_isolation_policy ON "${table}"`);
      await queryRunner.query(`
        CREATE POLICY tenant_isolation_policy ON "${table}"
        USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
        WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      `);
    }

    // Webhooks arrive with no tenant: find which tenant an order belongs to.
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION billing_find_order_tenant(p_order_id varchar)
      RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
      AS $$ SELECT tenant_id FROM billing_orders WHERE order_id = p_order_id LIMIT 1; $$;
    `);
    // Renewal reminders: subscriptions whose period ends within the window.
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION billing_list_subscriptions_ending(p_from timestamptz, p_to timestamptz)
      RETURNS TABLE (tenant_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
      AS $$ SELECT s.tenant_id FROM subscriptions s
            WHERE s.status <> 'CANCELLED' AND s.current_period_end BETWEEN p_from AND p_to; $$;
    `);
    // Platform admin overview (callers must check the SUPER_ADMIN role).
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION billing_admin_list_subscriptions()
      RETURNS TABLE (tenant_id uuid, tenant_name varchar, plan_code varchar, status varchar,
                     billing_cycle varchar, current_period_end timestamptz, grace_days int)
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
      AS $$ SELECT s.tenant_id, t.name, s.plan_code, s.status, s.billing_cycle, s.current_period_end, s.grace_days
            FROM subscriptions s JOIN tenants t ON t.id = s.tenant_id ORDER BY s.current_period_end; $$;
    `);
    // Next number in a financial year's invoice series, gap-free under concurrency.
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION billing_next_invoice_number(p_fy varchar)
      RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = public
      AS $$
        INSERT INTO billing_invoice_counters (financial_year, last_number) VALUES (p_fy, 1)
        ON CONFLICT (financial_year) DO UPDATE SET last_number = billing_invoice_counters.last_number + 1
        RETURNING last_number;
      $$;
    `);

    const fns = [
      'billing_find_order_tenant(varchar)',
      'billing_list_subscriptions_ending(timestamptz, timestamptz)',
      'billing_admin_list_subscriptions()',
      'billing_next_invoice_number(varchar)',
    ];
    for (const fn of fns) {
      await queryRunner.query(`REVOKE EXECUTE ON FUNCTION ${fn} FROM PUBLIC`);
    }
    await queryRunner.query(`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
          ${fns.map((f) => `GRANT EXECUTE ON FUNCTION ${f} TO app_user;`).join('\n          ')}
          GRANT SELECT, INSERT, UPDATE, DELETE ON billing_plans, billing_invoice_counters, billing_webhook_events,
            subscriptions, billing_orders, billing_invoices TO app_user;
        END IF;
      END $$;
    `);

    // Every existing tenant starts a 14-day trial on the plan that fits it.
    await queryRunner.query(`
      INSERT INTO "subscriptions" ("tenant_id","plan_code","status","current_period_start","current_period_end")
      SELECT t.id, CASE WHEN t.practice_mode = 'BUSINESS' THEN 'BUSINESS' ELSE 'CA_100' END, 'TRIALING', now(), now() + interval '14 days'
      FROM "tenants" t
      ON CONFLICT ("tenant_id") DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP FUNCTION IF EXISTS billing_next_invoice_number(varchar)`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS billing_admin_list_subscriptions()`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS billing_list_subscriptions_ending(timestamptz, timestamptz)`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS billing_find_order_tenant(varchar)`);
    await queryRunner.query(`DROP TABLE IF EXISTS "billing_webhook_events"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "billing_invoice_counters"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "billing_invoices"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "billing_orders"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "subscriptions"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "billing_plans"`);
  }
}
