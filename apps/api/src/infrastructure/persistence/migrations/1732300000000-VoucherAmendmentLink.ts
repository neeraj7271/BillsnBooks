import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Posted vouchers are immutable, so an "edit" is an amendment: the original is
 * reversed and a replacement is posted. `amended_from_id` ties the replacement
 * back to the voucher it supersedes so the audit trail reads end to end.
 */
export class VoucherAmendmentLink1732300000000 implements MigrationInterface {
  name = 'VoucherAmendmentLink1732300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE vouchers ADD COLUMN IF NOT EXISTS amended_from_id uuid NULL REFERENCES vouchers(id) ON DELETE SET NULL;`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_vouchers_amended_from ON vouchers(amended_from_id) WHERE amended_from_id IS NOT NULL;`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS idx_vouchers_amended_from;`);
    await queryRunner.query(`ALTER TABLE vouchers DROP COLUMN IF EXISTS amended_from_id;`);
  }
}
