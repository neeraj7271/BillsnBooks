import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Credit notes (sales side) and debit notes (purchase returns) are stored in
 * `invoices` with document_type CREDIT_NOTE / DEBIT_NOTE. Each note points at
 * the posted voucher it adjusts (an app invoice's voucher or an imported
 * sales / purchase voucher), and at the app invoice when there is one. The
 * original document's number and date are kept for the GST CDN return.
 */
export class CreditDebitNotes1732400000000 implements MigrationInterface {
  name = 'CreditDebitNotes1732400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE invoices
        ADD COLUMN IF NOT EXISTS original_voucher_id uuid NULL REFERENCES vouchers(id) ON DELETE RESTRICT,
        ADD COLUMN IF NOT EXISTS original_invoice_id uuid NULL REFERENCES invoices(id) ON DELETE RESTRICT,
        ADD COLUMN IF NOT EXISTS original_document_number varchar(100) NULL,
        ADD COLUMN IF NOT EXISTS original_document_date date NULL,
        ADD COLUMN IF NOT EXISTS note_reason varchar(100) NULL;
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS idx_invoices_original_voucher ON invoices(original_voucher_id) WHERE original_voucher_id IS NOT NULL;`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS idx_invoices_original_invoice ON invoices(original_invoice_id) WHERE original_invoice_id IS NOT NULL;`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS idx_invoices_original_invoice;`);
    await queryRunner.query(`DROP INDEX IF EXISTS idx_invoices_original_voucher;`);
    await queryRunner.query(`
      ALTER TABLE invoices
        DROP COLUMN IF EXISTS note_reason,
        DROP COLUMN IF EXISTS original_document_date,
        DROP COLUMN IF EXISTS original_document_number,
        DROP COLUMN IF EXISTS original_invoice_id,
        DROP COLUMN IF EXISTS original_voucher_id;
    `);
  }
}
