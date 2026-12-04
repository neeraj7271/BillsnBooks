/**
 * Grants or revokes the platform-admin role (SUPER_ADMIN) for one user.
 *
 * SUPER_ADMIN is BillsnBooks staff: it answers the support queue, manages
 * billing for every firm and can act on any tenant. It can't be given from the
 * app; only someone with database credentials can run this.
 *
 *   DATABASE_USER=<owner role> npx ts-node scripts/grant-platform-admin.ts staff@yourcompany.com
 *   DATABASE_USER=<owner role> npx ts-node scripts/grant-platform-admin.ts staff@yourcompany.com --revoke
 *
 * --revoke sets the user back to FIRM_PARTNER. The change is written to audit_logs.
 * The user must sign out and in again for a new role to take effect.
 */
import '../src/common/config/load-env';
import * as crypto from 'crypto';
import { Client } from 'pg';

async function main() {
  const email = String(process.argv[2] || '').trim().toLowerCase();
  const revoke = process.argv.includes('--revoke');
  if (!email || !email.includes('@')) {
    console.error('Usage: grant-platform-admin.ts <email> [--revoke]');
    process.exit(2);
  }

  const client = new Client({
    host: process.env.DATABASE_HOST || 'localhost',
    port: Number(process.env.DATABASE_PORT || 5432),
    user: process.env.DATABASE_USER || process.env.USER,
    password: process.env.DATABASE_PASSWORD || undefined,
    database: process.env.DATABASE_NAME || 'accounting_platform',
  });
  await client.connect();
  try {
    const { rows } = await client.query('SELECT id, tenant_id, role, is_active FROM auth_find_user_by_email($1)', [email]);
    const user = rows[0];
    if (!user) throw new Error(`No user with email ${email}.`);
    if (!user.is_active) throw new Error(`${email} is deactivated.`);

    const next = revoke ? 'FIRM_PARTNER' : 'SUPER_ADMIN';
    if (user.role === next) {
      console.log(`${email} is already ${next}. Nothing changed.`);
      return;
    }

    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [user.tenant_id]);
    const upd = await client.query('UPDATE users SET role = $1, refresh_token_hash = NULL, updated_at = now() WHERE id = $2', [
      next,
      user.id,
    ]);
    if (upd.rowCount !== 1) throw new Error('The user row could not be updated.');
    const payloadBefore = { role: user.role };
    const payloadAfter = { role: next, by: 'scripts/grant-platform-admin.ts', osUser: process.env.USER || null };
    await client.query(
      `INSERT INTO audit_logs (tenant_id, actor_id, entity_type, entity_id, action, payload_before, payload_after, record_hash)
       VALUES ($1, NULL, 'USER', $2, $3, $4, $5, $6)`,
      [
        user.tenant_id,
        user.id,
        revoke ? 'PLATFORM_ADMIN_REVOKED' : 'PLATFORM_ADMIN_GRANTED',
        payloadBefore,
        payloadAfter,
        crypto.createHash('sha256').update(JSON.stringify({ id: user.id, payloadBefore, payloadAfter, at: Date.now() })).digest('hex'),
      ],
    );
    await client.query('COMMIT');
    console.log(`${email}: ${user.role} -> ${next}. They must sign in again.`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error(`Failed: ${(err as Error).message}`);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}

void main();
