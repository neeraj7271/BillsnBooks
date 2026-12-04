/**
 * Creates or updates a standalone Super Admin operator account in `super_admins`.
 * Usage:
 *   DATABASE_USER=neeraj npx ts-node scripts/create-super-admin.ts owner@billsnbooks.in "Neeraj" "YourStrongPassword"
 */
import '../src/common/config/load-env';
import * as argon2 from 'argon2';
import { Client } from 'pg';

async function main() {
  const email = String(process.argv[2] || '').trim().toLowerCase();
  const name = String(process.argv[3] || 'Super Admin').trim();
  const password = String(process.argv[4] || '');

  if (!email || !email.includes('@') || password.length < 8) {
    console.error('Usage: create-super-admin.ts <email> <name> <password (min 8 chars)>');
    process.exit(2);
  }

  const passwordHash = await argon2.hash(password);
  const client = new Client({
    host: process.env.DATABASE_HOST || 'localhost',
    port: Number(process.env.DATABASE_PORT || 5432),
    user: process.env.DATABASE_USER || process.env.USER,
    password: process.env.DATABASE_PASSWORD || undefined,
    database: process.env.DATABASE_NAME || 'accounting_platform',
  });
  await client.connect();
  try {
    const { rows } = await client.query(
      `INSERT INTO super_admins (email, name, password_hash, is_active)
       VALUES ($1, $2, $3, true)
       ON CONFLICT (email) DO UPDATE SET
         name = EXCLUDED.name,
         password_hash = EXCLUDED.password_hash,
         is_active = true,
         updated_at = now()
       RETURNING id, email, name`,
      [email, name, passwordHash],
    );
    console.log(`Super Admin ready: ${rows[0].email} (${rows[0].name}) [${rows[0].id}]`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
