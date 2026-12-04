import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Isolated Super Admin portal schema:
 * - super_admins (separate brand/operator credentials, no tenant_id)
 * - platform_feature_flags & tenant_feature_overrides (feature management)
 * - tenants.is_suspended / suspended_reason (client suspension)
 * - SECURITY DEFINER functions for cross-tenant payments, offline payment recording,
 *   tenant suspension, and per-client feature overrides under PostgreSQL RLS.
 */
export class SuperAdminPortal1733200000000 implements MigrationInterface {
  name = 'SuperAdminPortal1733200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "super_admins" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "email" varchar(255) NOT NULL UNIQUE,
        "name" varchar(255) NOT NULL,
        "password_hash" text NOT NULL,
        "is_active" boolean NOT NULL DEFAULT true,
        "last_login_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "platform_feature_flags" (
        "feature_key" varchar(64) PRIMARY KEY,
        "label" varchar(120) NOT NULL,
        "description" text NOT NULL DEFAULT '',
        "is_globally_enabled" boolean NOT NULL DEFAULT true,
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      INSERT INTO "platform_feature_flags" ("feature_key", "label", "description", "is_globally_enabled") VALUES
        ('invoicing', 'Invoicing & E-Invoicing', 'GST sales & purchase invoices, credit/debit notes, and PDF branding', true),
        ('gst_reports', 'GST Reports & Returns', 'GSTR-1, GSTR-3B, HSN summary, and tax registers', true),
        ('accounting', 'Double-Entry Accounting', 'Vouchers, ledgers, trial balance, P&L, and balance sheet', true),
        ('collections', 'Collections & Ageing', 'Receivables ageing, payment links, and automated reminders', true),
        ('tally_import', 'Tally Bridge & Import', 'Tally XML sync and ledger/voucher import', true),
        ('practice', 'CA Practice Management', 'Clients, engagements, jobs, timesheets, capacity, and proposals', true),
        ('document_vault', 'Client Document Vault', 'Encrypted client document storage and sharing', true),
        ('whatsapp_notifications', 'WhatsApp Notifications', 'Automated WhatsApp invoice and reminder delivery', true),
        ('bank_import', 'Bank Statement Import', 'Excel/CSV/PDF bank statement parsing and rule matching', true)
      ON CONFLICT ("feature_key") DO NOTHING
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "tenant_feature_overrides" (
        "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
        "feature_key" varchar(64) NOT NULL,
        "enabled" boolean NOT NULL,
        "notes" text,
        "updated_by_super_admin_id" uuid,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("tenant_id", "feature_key")
      )
    `);

    await queryRunner.query(`
      ALTER TABLE "tenants"
        ADD COLUMN IF NOT EXISTS "is_suspended" boolean NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS "suspended_reason" text
    `);

    await queryRunner.query(`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON super_admins, platform_feature_flags, tenant_feature_overrides TO app_user;
        END IF;
      END $$
    `);

    // Cross-tenant payments listing
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION sa_list_payments(
        p_search text DEFAULT NULL,
        p_status text DEFAULT NULL,
        p_limit int DEFAULT 25,
        p_offset int DEFAULT 0
      )
      RETURNS TABLE (
        id uuid,
        order_id varchar,
        tenant_id uuid,
        tenant_name varchar,
        provider varchar,
        cf_order_id varchar,
        cf_payment_id varchar,
        plan_code varchar,
        billing_cycle varchar,
        taxable_paise int,
        tax_paise int,
        total_paise int,
        status varchar,
        billing_name varchar,
        customer_email varchar,
        gstin varchar,
        paid_at timestamptz,
        created_at timestamptz,
        invoice_number varchar
      )
      LANGUAGE sql SECURITY DEFINER STABLE AS $$
        SELECT
          bo.id,
          bo.order_id,
          bo.tenant_id,
          t.name AS tenant_name,
          bo.provider,
          bo.cf_order_id,
          bo.cf_payment_id,
          bo.plan_code,
          bo.billing_cycle,
          bo.taxable_paise,
          bo.tax_paise,
          bo.total_paise,
          bo.status,
          bo.billing_name,
          bo.customer_email,
          bo.gstin,
          bo.paid_at,
          bo.created_at,
          bi.invoice_number
        FROM billing_orders bo
        LEFT JOIN tenants t ON t.id = bo.tenant_id
        LEFT JOIN billing_invoices bi ON bi.billing_order_id = bo.id
        WHERE (
          p_search IS NULL OR p_search = '' OR
          bo.order_id ILIKE '%' || p_search || '%' OR
          t.name ILIKE '%' || p_search || '%' OR
          bo.customer_email ILIKE '%' || p_search || '%' OR
          bo.billing_name ILIKE '%' || p_search || '%' OR
          COALESCE(bo.cf_payment_id, '') ILIKE '%' || p_search || '%'
        )
        AND (
          p_status IS NULL OR p_status = '' OR p_status = 'ALL' OR bo.status = p_status
        )
        ORDER BY bo.created_at DESC
        LIMIT GREATEST(1, LEAST(p_limit, 200))
        OFFSET GREATEST(0, p_offset);
      $$;
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION sa_count_payments(
        p_search text DEFAULT NULL,
        p_status text DEFAULT NULL
      )
      RETURNS bigint
      LANGUAGE sql SECURITY DEFINER STABLE AS $$
        SELECT COUNT(*)
        FROM billing_orders bo
        LEFT JOIN tenants t ON t.id = bo.tenant_id
        WHERE (
          p_search IS NULL OR p_search = '' OR
          bo.order_id ILIKE '%' || p_search || '%' OR
          t.name ILIKE '%' || p_search || '%' OR
          bo.customer_email ILIKE '%' || p_search || '%' OR
          bo.billing_name ILIKE '%' || p_search || '%' OR
          COALESCE(bo.cf_payment_id, '') ILIKE '%' || p_search || '%'
        )
        AND (
          p_status IS NULL OR p_status = '' OR p_status = 'ALL' OR bo.status = p_status
        );
      $$;
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION sa_payment_summary()
      RETURNS TABLE (
        total_revenue_paise bigint,
        paid_count bigint,
        pending_count bigint,
        failed_count bigint,
        offline_count bigint
      )
      LANGUAGE sql SECURITY DEFINER STABLE AS $$
        SELECT
          COALESCE(SUM(CASE WHEN status = 'PAID' THEN total_paise ELSE 0 END), 0)::bigint AS total_revenue_paise,
          COUNT(*) FILTER (WHERE status = 'PAID') AS paid_count,
          COUNT(*) FILTER (WHERE status = 'CREATED') AS pending_count,
          COUNT(*) FILTER (WHERE status IN ('FAILED', 'EXPIRED')) AS failed_count,
          COUNT(*) FILTER (WHERE provider = 'OFFLINE' AND status = 'PAID') AS offline_count
        FROM billing_orders;
      $$;
    `);

    // Record manual / offline payment and activate/extend subscription
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION sa_record_offline_payment(
        p_tenant_id uuid,
        p_plan_code varchar,
        p_billing_cycle varchar,
        p_amount_paise int,
        p_reference varchar,
        p_notes text DEFAULT NULL
      )
      RETURNS TABLE (
        order_id varchar,
        subscription_period_end timestamptz
      )
      LANGUAGE plpgsql SECURITY DEFINER AS $$
      DECLARE
        v_tenant_name varchar;
        v_email varchar;
        v_order_id varchar;
        v_now timestamptz := now();
        v_period_end timestamptz;
        v_existing_end timestamptz;
        v_base_start timestamptz;
      BEGIN
        SELECT t.name INTO v_tenant_name FROM tenants t WHERE t.id = p_tenant_id;
        IF v_tenant_name IS NULL THEN
          RAISE EXCEPTION 'Tenant not found';
        END IF;

        SELECT u.email INTO v_email FROM users u
        WHERE u.tenant_id = p_tenant_id AND u.is_active = true
        ORDER BY (u.role IN ('FIRM_PARTNER', 'FIRM_ADMIN')) DESC, u.created_at ASC
        LIMIT 1;

        v_order_id := 'OFF-' || to_char(v_now, 'YYYYMMDDHH24MISS') || '-' || substr(md5(random()::text), 1, 6);

        INSERT INTO billing_orders (
          tenant_id, order_id, provider, cf_payment_id, plan_code, billing_cycle,
          taxable_paise, tax_paise, total_paise, billing_name, state_code,
          customer_email, customer_phone, status, paid_at, applied_at
        ) VALUES (
          p_tenant_id, v_order_id, 'OFFLINE', NULLIF(trim(p_reference), ''), p_plan_code, p_billing_cycle,
          p_amount_paise, 0, p_amount_paise, v_tenant_name, '27',
          COALESCE(v_email, 'billing@billsnbooks.in'), '0000000000', 'PAID', v_now, v_now
        );

        SELECT current_period_end INTO v_existing_end FROM subscriptions WHERE tenant_id = p_tenant_id;
        v_base_start := GREATEST(v_now, COALESCE(v_existing_end, v_now));
        IF p_billing_cycle = 'YEARLY' THEN
          v_period_end := v_base_start + interval '1 year';
        ELSE
          v_period_end := v_base_start + interval '1 month';
        END IF;

        INSERT INTO subscriptions (
          tenant_id, plan_code, billing_cycle, status,
          current_period_start, current_period_end, grace_days, notes
        ) VALUES (
          p_tenant_id, p_plan_code, p_billing_cycle, 'ACTIVE',
          v_now, v_period_end, 7, p_notes
        )
        ON CONFLICT (tenant_id) DO UPDATE SET
          plan_code = EXCLUDED.plan_code,
          billing_cycle = EXCLUDED.billing_cycle,
          status = 'ACTIVE',
          current_period_end = v_period_end,
          notes = COALESCE(EXCLUDED.notes, subscriptions.notes),
          updated_at = v_now;

        RETURN QUERY SELECT v_order_id, v_period_end;
      END;
      $$;
    `);

    // Suspend / reactivate tenant
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION sa_set_tenant_suspended(
        p_tenant_id uuid,
        p_suspended boolean,
        p_reason text DEFAULT NULL
      )
      RETURNS TABLE (id uuid, name varchar, is_suspended boolean, suspended_reason text)
      LANGUAGE sql SECURITY DEFINER AS $$
        UPDATE tenants
        SET is_suspended = p_suspended,
            suspended_reason = CASE WHEN p_suspended THEN NULLIF(trim(p_reason), '') ELSE NULL END,
            updated_at = now()
        WHERE id = p_tenant_id
        RETURNING id, name, is_suspended, suspended_reason;
      $$;
    `);

    // Tenant feature overrides
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION sa_list_tenant_feature_overrides(p_tenant_id uuid)
      RETURNS TABLE (
        tenant_id uuid,
        feature_key varchar,
        enabled boolean,
        notes text,
        updated_at timestamptz
      )
      LANGUAGE sql SECURITY DEFINER STABLE AS $$
        SELECT tenant_id, feature_key, enabled, notes, updated_at
        FROM tenant_feature_overrides
        WHERE tenant_id = p_tenant_id
        ORDER BY feature_key ASC;
      $$;
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION sa_set_tenant_feature_override(
        p_tenant_id uuid,
        p_feature_key varchar,
        p_enabled boolean,
        p_notes text DEFAULT NULL,
        p_admin_id uuid DEFAULT NULL
      )
      RETURNS TABLE (
        tenant_id uuid,
        feature_key varchar,
        enabled boolean,
        notes text,
        updated_at timestamptz
      )
      LANGUAGE sql SECURITY DEFINER AS $$
        INSERT INTO tenant_feature_overrides (tenant_id, feature_key, enabled, notes, updated_by_super_admin_id, updated_at)
        VALUES (p_tenant_id, p_feature_key, p_enabled, NULLIF(trim(p_notes), ''), p_admin_id, now())
        ON CONFLICT (tenant_id, feature_key) DO UPDATE SET
          enabled = EXCLUDED.enabled,
          notes = EXCLUDED.notes,
          updated_by_super_admin_id = EXCLUDED.updated_by_super_admin_id,
          updated_at = now()
        RETURNING tenant_id, feature_key, enabled, notes, updated_at;
      $$;
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION sa_delete_tenant_feature_override(
        p_tenant_id uuid,
        p_feature_key varchar
      )
      RETURNS void
      LANGUAGE sql SECURITY DEFINER AS $$
        DELETE FROM tenant_feature_overrides
        WHERE tenant_id = p_tenant_id AND feature_key = p_feature_key;
      $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP FUNCTION IF EXISTS sa_delete_tenant_feature_override(uuid, varchar)`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS sa_set_tenant_feature_override(uuid, varchar, boolean, text, uuid)`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS sa_list_tenant_feature_overrides(uuid)`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS sa_set_tenant_suspended(uuid, boolean, text)`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS sa_record_offline_payment(uuid, varchar, varchar, int, varchar, text)`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS sa_payment_summary()`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS sa_count_payments(text, text)`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS sa_list_payments(text, text, int, int)`);
    await queryRunner.query(`ALTER TABLE "tenants" DROP COLUMN IF EXISTS "suspended_reason"`);
    await queryRunner.query(`ALTER TABLE "tenants" DROP COLUMN IF EXISTS "is_suspended"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "tenant_feature_overrides"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "platform_feature_flags"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "super_admins"`);
  }
}
