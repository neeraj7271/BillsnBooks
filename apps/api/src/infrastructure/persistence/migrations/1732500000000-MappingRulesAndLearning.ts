import { MigrationInterface, QueryRunner } from 'typeorm';

export class MappingRulesAndLearning1732500000000 implements MigrationInterface {
  name = 'MappingRulesAndLearning1732500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS mapping_rules (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        scope varchar(50) NOT NULL,
        field_type varchar(50) NOT NULL DEFAULT 'ledger',
        match_type varchar(30) NOT NULL DEFAULT 'exact_norm',
        source_text text NOT NULL,
        source_norm varchar(300) NOT NULL,
        conditions jsonb NOT NULL DEFAULT '{}'::jsonb,
        actions jsonb NOT NULL DEFAULT '{}'::jsonb,
        priority int NOT NULL DEFAULT 100,
        origin varchar(30) NOT NULL DEFAULT 'learned',
        confidence_base numeric(4,2) NOT NULL DEFAULT 0.95,
        stats jsonb NOT NULL DEFAULT '{"hitCount":0,"confirmCount":0,"overrideCount":0,"lastHitAt":null,"lastLearnedAt":null}'::jsonb,
        status varchar(20) NOT NULL DEFAULT 'active',
        created_by uuid NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_mapping_rules_lookup
      ON mapping_rules (tenant_id, company_id, scope, status);
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_mapping_rules_norm
      ON mapping_rules (company_id, scope, field_type, source_norm);
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS rule_learning_events (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        scope varchar(50) NOT NULL,
        field_type varchar(50) NOT NULL DEFAULT 'ledger',
        reference_id uuid NULL,
        rule_id uuid NULL,
        raw_text text NOT NULL,
        extracted_key varchar(300) NOT NULL,
        suggested_actions jsonb NULL,
        suggested_source varchar(40) NULL,
        final_actions jsonb NULL,
        user_action varchar(30) NOT NULL,
        user_id uuid NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_rule_learning_events_lookup
      ON rule_learning_events (tenant_id, company_id, scope, created_at DESC);
    `);

    for (const table of ['mapping_rules', 'rule_learning_events']) {
      await queryRunner.query(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;`);
      await queryRunner.query(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;`);
      await queryRunner.query(`DROP POLICY IF EXISTS tenant_isolation_policy ON "${table}";`);
      await queryRunner.query(`
        CREATE POLICY tenant_isolation_policy ON "${table}"
        USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
        WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS rule_learning_events;`);
    await queryRunner.query(`DROP TABLE IF EXISTS mapping_rules;`);
  }
}
