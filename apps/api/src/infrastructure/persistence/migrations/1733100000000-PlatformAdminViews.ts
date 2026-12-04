import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Narrow SECURITY DEFINER helpers for the Platform Admin (SUPER_ADMIN) console.
 * All tenant tables enforce FORCE ROW LEVEL SECURITY, so cross-tenant admin
 * views and user-status toggles go through these audited functions.
 */
export class PlatformAdminViews1733100000000 implements MigrationInterface {
  name = 'PlatformAdminViews1733100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION admin_overview_stats()
      RETURNS TABLE (
        total_tenants bigint,
        active_subscriptions bigint,
        trialing_subscriptions bigint,
        expired_or_cancelled bigint,
        total_companies bigint,
        total_users bigint,
        open_support_tickets bigint,
        failed_outbox bigint,
        pending_outbox bigint
      )
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
      AS $$
        SELECT
          (SELECT COUNT(*) FROM tenants),
          (SELECT COUNT(*) FROM subscriptions WHERE status = 'ACTIVE'),
          (SELECT COUNT(*) FROM subscriptions WHERE status = 'TRIALING'),
          (SELECT COUNT(*) FROM subscriptions WHERE status IN ('EXPIRED', 'CANCELLED') OR (status = 'TRIALING' AND current_period_end < now())),
          (SELECT COUNT(*) FROM companies WHERE is_active = true),
          (SELECT COUNT(*) FROM users WHERE is_active = true),
          (SELECT COUNT(*) FROM support_tickets WHERE status IN ('OPEN', 'IN_PROGRESS', 'WAITING_ON_CUSTOMER')),
          (SELECT COUNT(*) FROM outbox WHERE status = 'FAILED'),
          (SELECT COUNT(*) FROM outbox WHERE status = 'PENDING');
      $$;
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION admin_list_tenants(
        p_search text DEFAULT NULL,
        p_status text DEFAULT NULL,
        p_limit int DEFAULT 25,
        p_offset int DEFAULT 0
      )
      RETURNS TABLE (
        tenant_id uuid,
        tenant_name varchar,
        slug varchar,
        practice_mode varchar,
        plan_code varchar,
        billing_cycle varchar,
        sub_status varchar,
        current_period_end timestamptz,
        grace_days int,
        notes text,
        company_count bigint,
        user_count bigint,
        owner_email varchar,
        created_at timestamptz
      )
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
      AS $$
        SELECT
          t.id AS tenant_id,
          t.name AS tenant_name,
          t.slug,
          t.practice_mode,
          COALESCE(s.plan_code, t.plan) AS plan_code,
          COALESCE(s.billing_cycle, 'MONTHLY') AS billing_cycle,
          COALESCE(s.status, 'TRIALING') AS sub_status,
          s.current_period_end,
          COALESCE(s.grace_days, 7) AS grace_days,
          s.notes,
          (SELECT COUNT(*) FROM companies c WHERE c.tenant_id = t.id AND c.is_active = true) AS company_count,
          (SELECT COUNT(*) FROM users u WHERE u.tenant_id = t.id AND u.is_active = true) AS user_count,
          (
            SELECT u.email FROM users u
            WHERE u.tenant_id = t.id AND u.is_active = true
            ORDER BY (u.role IN ('FIRM_PARTNER', 'FIRM_ADMIN')) DESC, u.created_at ASC
            LIMIT 1
          ) AS owner_email,
          t.created_at
        FROM tenants t
        LEFT JOIN subscriptions s ON s.tenant_id = t.id
        WHERE (
          p_search IS NULL OR p_search = '' OR
          t.name ILIKE '%' || p_search || '%' OR
          t.slug ILIKE '%' || p_search || '%' OR
          EXISTS (
            SELECT 1 FROM users u2
            WHERE u2.tenant_id = t.id AND u2.email ILIKE '%' || p_search || '%'
          )
        )
        AND (
          p_status IS NULL OR p_status = '' OR p_status = 'ALL' OR
          COALESCE(s.status, 'TRIALING') = p_status
        )
        ORDER BY t.created_at DESC
        LIMIT GREATEST(1, LEAST(p_limit, 200))
        OFFSET GREATEST(0, p_offset);
      $$;
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION admin_count_tenants(
        p_search text DEFAULT NULL,
        p_status text DEFAULT NULL
      )
      RETURNS bigint
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
      AS $$
        SELECT COUNT(*)
        FROM tenants t
        LEFT JOIN subscriptions s ON s.tenant_id = t.id
        WHERE (
          p_search IS NULL OR p_search = '' OR
          t.name ILIKE '%' || p_search || '%' OR
          t.slug ILIKE '%' || p_search || '%' OR
          EXISTS (
            SELECT 1 FROM users u2
            WHERE u2.tenant_id = t.id AND u2.email ILIKE '%' || p_search || '%'
          )
        )
        AND (
          p_status IS NULL OR p_status = '' OR p_status = 'ALL' OR
          COALESCE(s.status, 'TRIALING') = p_status
        );
      $$;
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION admin_list_users(
        p_search text DEFAULT NULL,
        p_role text DEFAULT NULL,
        p_limit int DEFAULT 25,
        p_offset int DEFAULT 0
      )
      RETURNS TABLE (
        user_id uuid,
        tenant_id uuid,
        tenant_name varchar,
        email varchar,
        first_name varchar,
        last_name varchar,
        role varchar,
        user_kind varchar,
        is_active boolean,
        last_active_at timestamptz,
        created_at timestamptz
      )
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
      AS $$
        SELECT
          u.id AS user_id,
          u.tenant_id,
          t.name AS tenant_name,
          u.email,
          u.first_name,
          u.last_name,
          u.role,
          u.user_kind,
          u.is_active,
          u.last_active_at,
          u.created_at
        FROM users u
        JOIN tenants t ON t.id = u.tenant_id
        WHERE (
          p_search IS NULL OR p_search = '' OR
          u.email ILIKE '%' || p_search || '%' OR
          u.first_name ILIKE '%' || p_search || '%' OR
          u.last_name ILIKE '%' || p_search || '%' OR
          t.name ILIKE '%' || p_search || '%'
        )
        AND (
          p_role IS NULL OR p_role = '' OR p_role = 'ALL' OR u.role = p_role
        )
        ORDER BY (u.role = 'SUPER_ADMIN') DESC, u.created_at DESC
        LIMIT GREATEST(1, LEAST(p_limit, 200))
        OFFSET GREATEST(0, p_offset);
      $$;
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION admin_count_users(
        p_search text DEFAULT NULL,
        p_role text DEFAULT NULL
      )
      RETURNS bigint
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
      AS $$
        SELECT COUNT(*)
        FROM users u
        JOIN tenants t ON t.id = u.tenant_id
        WHERE (
          p_search IS NULL OR p_search = '' OR
          u.email ILIKE '%' || p_search || '%' OR
          u.first_name ILIKE '%' || p_search || '%' OR
          u.last_name ILIKE '%' || p_search || '%' OR
          t.name ILIKE '%' || p_search || '%'
        )
        AND (
          p_role IS NULL OR p_role = '' OR p_role = 'ALL' OR u.role = p_role
        );
      $$;
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION admin_set_user_active(
        p_user_id uuid,
        p_active boolean
      )
      RETURNS TABLE (
        id uuid,
        email varchar,
        is_active boolean,
        role varchar
      )
      LANGUAGE sql SECURITY DEFINER SET search_path = public
      AS $$
        UPDATE users
        SET is_active = p_active, updated_at = now()
        WHERE id = p_user_id
        RETURNING id, email, is_active, role;
      $$;
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION admin_list_audit_logs(
        p_search text DEFAULT NULL,
        p_limit int DEFAULT 50,
        p_offset int DEFAULT 0
      )
      RETURNS TABLE (
        id uuid,
        tenant_id uuid,
        tenant_name varchar,
        actor_id uuid,
        actor_email varchar,
        entity_type varchar,
        entity_id uuid,
        action varchar,
        payload_after jsonb,
        created_at timestamptz
      )
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
      AS $$
        SELECT
          a.id,
          a.tenant_id,
          t.name AS tenant_name,
          a.actor_id,
          u.email AS actor_email,
          a.entity_type,
          a.entity_id,
          a.action,
          a.payload_after,
          a.created_at
        FROM audit_logs a
        LEFT JOIN tenants t ON t.id = a.tenant_id
        LEFT JOIN users u ON u.id = a.actor_id
        WHERE (
          p_search IS NULL OR p_search = '' OR
          a.action ILIKE '%' || p_search || '%' OR
          a.entity_type ILIKE '%' || p_search || '%' OR
          t.name ILIKE '%' || p_search || '%' OR
          u.email ILIKE '%' || p_search || '%'
        )
        ORDER BY a.created_at DESC
        LIMIT GREATEST(1, LEAST(p_limit, 200))
        OFFSET GREATEST(0, p_offset);
      $$;
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION admin_system_health()
      RETURNS TABLE (
        outbox_pending bigint,
        outbox_failed bigint,
        outbox_published bigint,
        whatsapp_sent_24h bigint,
        whatsapp_failed_24h bigint,
        recent_failures jsonb
      )
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
      AS $$
        SELECT
          (SELECT COUNT(*) FROM outbox WHERE status = 'PENDING'),
          (SELECT COUNT(*) FROM outbox WHERE status = 'FAILED'),
          (SELECT COUNT(*) FROM outbox WHERE status = 'PUBLISHED'),
          (SELECT COUNT(*) FROM whatsapp_messages WHERE status IN ('SENT', 'DELIVERED', 'READ') AND created_at > now() - interval '24 hours'),
          (SELECT COUNT(*) FROM whatsapp_messages WHERE status = 'FAILED' AND created_at > now() - interval '24 hours'),
          COALESCE(
            (
              SELECT jsonb_agg(row_to_json(f))
              FROM (
                SELECT o.id, o.event_type, o.error_message, o.retry_count, o.created_at
                FROM outbox o
                WHERE o.status = 'FAILED'
                ORDER BY o.created_at DESC
                LIMIT 20
              ) f
            ),
            '[]'::jsonb
          );
      $$;
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION admin_retry_failed_outbox()
      RETURNS integer
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
      AS $$
        DECLARE cnt integer;
        BEGIN
          UPDATE outbox
          SET status = 'PENDING', error_message = NULL
          WHERE status = 'FAILED';
          GET DIAGNOSTICS cnt = ROW_COUNT;
          RETURN cnt;
        END;
      $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP FUNCTION IF EXISTS admin_retry_failed_outbox();`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS admin_system_health();`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS admin_list_audit_logs(text, int, int);`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS admin_set_user_active(uuid, boolean);`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS admin_count_users(text, text);`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS admin_list_users(text, text, int, int);`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS admin_count_tenants(text, text);`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS admin_list_tenants(text, text, int, int);`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS admin_overview_stats();`);
  }
}
