import { BadRequestException } from '@nestjs/common';
import { QueryRunner } from 'typeorm';
import { loadGroupIndex } from '../reports/report-helpers';

/**
 * Every party gets its own ledger under Sundry Debtors (customers) or Sundry
 * Creditors (vendors). Sharing one ledger between parties merges their
 * balances and breaks statements, ageing and payables.
 */
export async function createPartyLedger(
  qr: QueryRunner,
  tenantId: string,
  companyId: string,
  party: { name: string; partyCode?: string | null; partyType?: string | null },
): Promise<string> {
  const groups = await loadGroupIndex(qr, tenantId, companyId);
  const isVendor = party.partyType === 'VENDOR';
  const key = isVendor ? 'GRP_SUNDRY_CREDITORS' : 'GRP_SUNDRY_DEBTORS';
  const label = isVendor ? 'sundry creditors' : 'sundry debtors';
  const group = [...groups.values()].find((g) => g.keys.has(key) && g.name.toLowerCase() === label) ||
    [...groups.values()].find((g) => g.keys.has(key) || g.name.toLowerCase() === label);
  if (!group) {
    throw new BadRequestException(
      `The chart of accounts has no ${isVendor ? 'Sundry Creditors' : 'Sundry Debtors'} group, so a ledger cannot be created for '${party.name}'.`,
    );
  }

  let code = (party.partyCode || '').trim() || `P-${Date.now().toString(36).toUpperCase()}`;
  const [clash] = await qr.query(`SELECT 1 FROM ledgers WHERE tenant_id = $1 AND company_id = $2 AND code = $3 LIMIT 1`, [tenantId, companyId, code]);
  if (clash) code = `${code}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

  const [row] = await qr.query(
    `INSERT INTO ledgers (id, tenant_id, company_id, group_id, code, name, currency, opening_balance, current_balance, is_bank_or_cash, is_active)
     VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'INR', 0, 0, false, true) RETURNING id`,
    [tenantId, companyId, group.id, code.slice(0, 50), String(party.name).slice(0, 200)],
  );
  return row.id;
}

/**
 * Gives a ledger to existing parties that have none (parties created before
 * ledgers were made per party). Returns how many were repaired.
 */
export async function ensurePartyLedgers(qr: QueryRunner, tenantId: string, companyId: string, partyIds: string[]): Promise<number> {
  if (partyIds.length === 0) return 0;
  const parties: any[] = await qr.query(
    `SELECT id, name, party_code AS "partyCode", party_type AS "partyType" FROM parties
      WHERE tenant_id = $1 AND company_id = $2 AND id = ANY($3::uuid[]) AND ledger_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM party_ledger_links pl WHERE pl.party_id = parties.id)`,
    [tenantId, companyId, partyIds],
  );
  for (const p of parties) {
    const ledgerId = await createPartyLedger(qr, tenantId, companyId, p);
    await qr.query(`UPDATE parties SET ledger_id = $1, updated_at = now() WHERE id = $2 AND tenant_id = $3`, [ledgerId, p.id, tenantId]);
    await qr.query(
      `INSERT INTO party_ledger_links (id, tenant_id, company_id, party_id, ledger_id, link_type) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5)`,
      [tenantId, companyId, p.id, ledgerId, p.partyType === 'VENDOR' ? 'PAYABLE_CREDITOR' : 'RECEIVABLE_DEBTOR'],
    );
  }
  return parties.length;
}
