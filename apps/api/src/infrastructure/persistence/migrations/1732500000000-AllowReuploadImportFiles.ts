import { MigrationInterface, QueryRunner } from 'typeorm';

export class AllowReuploadImportFiles1732500000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "import_batches" DROP CONSTRAINT IF EXISTS "uq_import_batches_hash"`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_import_batches_hash" ON "import_batches" ("tenant_id", "company_id", "file_hash_sha256")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_import_batches_hash"`);
    await queryRunner.query(
      `ALTER TABLE "import_batches" ADD CONSTRAINT "uq_import_batches_hash" UNIQUE ("tenant_id", "company_id", "file_hash_sha256")`,
    );
  }
}
