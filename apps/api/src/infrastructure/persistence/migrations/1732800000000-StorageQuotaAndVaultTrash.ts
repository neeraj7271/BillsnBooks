import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Storage quotas and the vault's "recently deleted" retention.
 *
 * - document_files.purged_at: set once a deleted file's stored object has been
 *   permanently removed (the row stays, for the audit trail).
 * - A partial index so a tenant's storage usage (sum of live file sizes) is an
 *   index-only scan even with many thousands of files.
 * - vault_list_purgeable(): the daily purge job runs with no tenant context, so
 *   it lists expired deleted files across tenants through this narrow helper.
 */
export class StorageQuotaAndVaultTrash1732800000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "document_files" ADD COLUMN IF NOT EXISTS "purged_at" timestamptz NULL`);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_document_files_live_size"
      ON "document_files" ("tenant_id") INCLUDE ("size_bytes") WHERE "is_deleted" = false
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_document_files_trash"
      ON "document_files" ("deleted_at") WHERE "is_deleted" = true AND "purged_at" IS NULL
    `);
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION vault_list_purgeable(p_before timestamptz, p_limit int)
      RETURNS TABLE (tenant_id uuid, id uuid, storage_key varchar)
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
      AS $$
        SELECT f.tenant_id, f.id, f.storage_key FROM document_files f
        WHERE f.is_deleted = true AND f.purged_at IS NULL AND f.deleted_at < p_before
        ORDER BY f.deleted_at
        LIMIT p_limit;
      $$;
    `);
    await queryRunner.query(`REVOKE EXECUTE ON FUNCTION vault_list_purgeable(timestamptz, int) FROM PUBLIC`);
    await queryRunner.query(`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
          GRANT EXECUTE ON FUNCTION vault_list_purgeable(timestamptz, int) TO app_user;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP FUNCTION IF EXISTS vault_list_purgeable(timestamptz, int)`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_document_files_trash"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_document_files_live_size"`);
    await queryRunner.query(`ALTER TABLE "document_files" DROP COLUMN IF EXISTS "purged_at"`);
  }
}
