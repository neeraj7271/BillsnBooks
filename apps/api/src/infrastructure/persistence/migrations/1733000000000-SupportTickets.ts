import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Support tickets: customers (firm users) write to BillsnBooks support; platform
 * staff (SUPER_ADMIN) answer from a queue that spans every tenant.
 *
 * All three tables are tenant-isolated with RLS. Staff reach a ticket through
 * the SECURITY DEFINER functions below (queue listing and ticket -> tenant
 * lookup), then work inside that tenant's context like any other request.
 */
export class SupportTickets1733000000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE SEQUENCE IF NOT EXISTS support_ticket_number_seq START 1001`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "support_tickets" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
        "ticket_number" bigint NOT NULL UNIQUE DEFAULT nextval('support_ticket_number_seq'),
        "company_id" uuid NULL,
        "created_by_user_id" uuid NULL,
        "created_by_name" varchar(200) NOT NULL,
        "created_by_email" varchar(255) NULL,
        "subject" varchar(200) NOT NULL,
        "category" varchar(32) NOT NULL
          CHECK ("category" IN ('BILLING','TECHNICAL','GST_ACCOUNTING','DATA_IMPORT','ACCOUNT_ACCESS','FEATURE_REQUEST','OTHER')),
        "priority" varchar(16) NOT NULL DEFAULT 'NORMAL' CHECK ("priority" IN ('LOW','NORMAL','HIGH','URGENT')),
        "status" varchar(24) NOT NULL DEFAULT 'OPEN'
          CHECK ("status" IN ('OPEN','IN_PROGRESS','WAITING_ON_CUSTOMER','RESOLVED','CLOSED')),
        "assigned_to_user_id" uuid NULL,
        "assigned_to_name" varchar(200) NULL,
        "context" jsonb NOT NULL DEFAULT '{}',
        "customer_unread" boolean NOT NULL DEFAULT false,
        "staff_unread" boolean NOT NULL DEFAULT true,
        "last_message_at" timestamptz NOT NULL DEFAULT now(),
        "last_customer_message_at" timestamptz NULL,
        "first_staff_reply_at" timestamptz NULL,
        "last_staff_reply_at" timestamptz NULL,
        "resolved_at" timestamptz NULL,
        "closed_at" timestamptz NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`ALTER SEQUENCE support_ticket_number_seq OWNED BY support_tickets.ticket_number`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_support_tickets_tenant" ON "support_tickets" ("tenant_id", "last_message_at" DESC)`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_support_tickets_queue" ON "support_tickets" ("status", "last_message_at")`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "support_ticket_messages" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
        "ticket_id" uuid NOT NULL REFERENCES "support_tickets"("id") ON DELETE CASCADE,
        "author_type" varchar(16) NOT NULL CHECK ("author_type" IN ('CUSTOMER','STAFF','SYSTEM')),
        "author_user_id" uuid NULL,
        "author_name" varchar(200) NOT NULL,
        "body" text NOT NULL,
        "is_internal" boolean NOT NULL DEFAULT false,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_support_messages_ticket" ON "support_ticket_messages" ("ticket_id", "created_at")`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "support_ticket_attachments" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
        "ticket_id" uuid NOT NULL REFERENCES "support_tickets"("id") ON DELETE CASCADE,
        "message_id" uuid NOT NULL REFERENCES "support_ticket_messages"("id") ON DELETE CASCADE,
        "file_name" varchar(255) NOT NULL,
        "content_type" varchar(120) NOT NULL,
        "size_bytes" integer NOT NULL,
        "storage_key" varchar(500) NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_support_attachments_message" ON "support_ticket_attachments" ("message_id")`);

    for (const table of ['support_tickets', 'support_ticket_messages', 'support_ticket_attachments']) {
      await queryRunner.query(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`);
      await queryRunner.query(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`);
      await queryRunner.query(`DROP POLICY IF EXISTS tenant_isolation_policy ON "${table}"`);
      await queryRunner.query(`
        CREATE POLICY tenant_isolation_policy ON "${table}"
        USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
        WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      `);
    }

    // Staff queue across tenants. Callers must check the SUPER_ADMIN role.
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION support_admin_list(p_statuses text[], p_search text, p_limit int, p_offset int)
      RETURNS TABLE (
        id uuid, tenant_id uuid, tenant_name varchar, plan_code varchar, ticket_number bigint, subject varchar,
        category varchar, priority varchar, status varchar, created_by_name varchar, assigned_to_name varchar,
        staff_unread boolean, last_message_at timestamptz, last_customer_message_at timestamptz, created_at timestamptz,
        total_count bigint
      )
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
      AS $$
        SELECT t.id, t.tenant_id, tn.name, s.plan_code, t.ticket_number, t.subject, t.category, t.priority, t.status,
               t.created_by_name, t.assigned_to_name, t.staff_unread, t.last_message_at, t.last_customer_message_at,
               t.created_at, count(*) OVER () AS total_count
        FROM support_tickets t
        JOIN tenants tn ON tn.id = t.tenant_id
        LEFT JOIN subscriptions s ON s.tenant_id = t.tenant_id
        WHERE (p_statuses IS NULL OR t.status = ANY(p_statuses))
          AND (p_search IS NULL OR p_search = ''
               OR t.subject ILIKE '%' || p_search || '%'
               OR tn.name ILIKE '%' || p_search || '%'
               OR t.created_by_email ILIKE '%' || p_search || '%'
               OR t.ticket_number::text = regexp_replace(p_search, '[^0-9]', '', 'g'))
        ORDER BY
          CASE WHEN t.status IN ('OPEN','IN_PROGRESS') THEN 0 WHEN t.status = 'WAITING_ON_CUSTOMER' THEN 1 ELSE 2 END,
          CASE t.priority WHEN 'URGENT' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'NORMAL' THEN 2 ELSE 3 END,
          t.last_customer_message_at ASC NULLS LAST,
          t.created_at ASC
        LIMIT LEAST(GREATEST(p_limit, 1), 200) OFFSET GREATEST(p_offset, 0);
      $$;
    `);
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION support_admin_counts()
      RETURNS TABLE (status varchar, n bigint)
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
      AS $$ SELECT t.status, count(*) FROM support_tickets t GROUP BY t.status; $$;
    `);
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION support_find_ticket(p_id uuid)
      RETURNS TABLE (tenant_id uuid)
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
      AS $$ SELECT t.tenant_id FROM support_tickets t WHERE t.id = p_id; $$;
    `);
    // Auto-close: resolved tickets the customer hasn't reopened.
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION support_list_auto_close(p_before timestamptz, p_limit int)
      RETURNS TABLE (id uuid, tenant_id uuid)
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
      AS $$ SELECT t.id, t.tenant_id FROM support_tickets t
            WHERE t.status = 'RESOLVED' AND t.resolved_at < p_before
            ORDER BY t.resolved_at LIMIT p_limit; $$;
    `);

    const fns = [
      'support_admin_list(text[], text, int, int)',
      'support_admin_counts()',
      'support_find_ticket(uuid)',
      'support_list_auto_close(timestamptz, int)',
    ];
    for (const fn of fns) await queryRunner.query(`REVOKE EXECUTE ON FUNCTION ${fn} FROM PUBLIC`);
    await queryRunner.query(`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
          ${fns.map((f) => `GRANT EXECUTE ON FUNCTION ${f} TO app_user;`).join('\n          ')}
          GRANT SELECT, INSERT, UPDATE, DELETE ON support_tickets, support_ticket_messages, support_ticket_attachments TO app_user;
          GRANT USAGE, SELECT ON SEQUENCE support_ticket_number_seq TO app_user;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP FUNCTION IF EXISTS support_list_auto_close(timestamptz, int)`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS support_find_ticket(uuid)`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS support_admin_counts()`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS support_admin_list(text[], text, int, int)`);
    await queryRunner.query(`DROP TABLE IF EXISTS "support_ticket_attachments"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "support_ticket_messages"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "support_tickets"`);
    await queryRunner.query(`DROP SEQUENCE IF EXISTS support_ticket_number_seq`);
  }
}
