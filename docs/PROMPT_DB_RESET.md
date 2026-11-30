# 🧹 Reset the database to a clean slate (for fresh manual testing)

Goal: wipe ALL business/test data so the platform can be tested from scratch, while keeping the schema, migrations, and RLS intact. **This is destructive and irreversible — run it ONLY against the local/dev database, never production.**

## 0. Safety check (do first)
- Print the target so it's unmistakable: `DATABASE_HOST`, `DATABASE_PORT`, `DATABASE_NAME` from `apps/api/.env`. Confirm it's the **local/dev** DB (e.g. localhost / the embedded-postgres instance), not a staging/prod host. If it looks remote or prod, STOP and ask.
- Optional backup (cheap insurance): `pg_dump "$DATABASE_URL" > /tmp/billsnbooks-backup-$(date +%s).sql` before wiping.

## Method A — Full reset (recommended: truly clean, rebuilds schema + RLS)
Run as the **owning / migration role** (the one in `DATABASE_*` that migrations use — NOT the restricted `app_user` runtime role, which can't DROP/CREATE schema):
1. Drop and recreate the schema:
   ```sql
   DROP SCHEMA public CASCADE;
   CREATE SCHEMA public;
   GRANT ALL ON SCHEMA public TO CURRENT_USER;
   GRANT USAGE ON SCHEMA public TO app_user;   -- keep the runtime role usable
   ```
2. Re-run all migrations (recreates every table, the `tenant_isolation_policy`, FORCE ROW LEVEL SECURITY, SECURITY DEFINER helpers, and the `app_user` grants that live in migrations):
   ```
   pnpm --filter api migration:run
   ```
3. If `app_user` table/sequence grants are applied by a separate bootstrap step (not inside migrations), re-run that step now so `app_user` can read/write the new tables.

## Method B — Keep schema, wipe data only (faster, keeps migration history untouched)
Run as the owner role. Truncate every table except the TypeORM migrations table, then reseed:
```sql
DO $$
DECLARE r RECORD;
BEGIN
  EXECUTE 'SET session_replication_role = replica';  -- bypass FK order
  FOR r IN
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> 'migrations'
  LOOP
    EXECUTE format('TRUNCATE TABLE public.%I RESTART IDENTITY CASCADE;', r.tablename);
  END LOOP;
  EXECUTE 'SET session_replication_role = origin';
END $$;
```
(TRUNCATE must run as the table owner/superuser, not `app_user`. Keep the `migrations` table so migration state is preserved.)

## Then choose a starting state
- **Ready-to-login base (recommended for quick testing):** `pnpm --filter api seed`
  Creates tenant "Acme", user **admin@acme.com / Password@123** (FIRM_PARTNER), one company + branch + financial year + chart-of-accounts + voucher sequences. Log in and start.
- **Fully empty (to test signup/onboarding from zero):** skip the seed. Then register a brand-new user via the app's signup flow and create the company yourself.

## Post-reset verification (prove it's clean AND safe)
1. Restart the API (and worker) so they reconnect to the fresh DB.
2. **Clear the browser** for the app origin: remove localStorage/sessionStorage and cookies (stale auth token, `activeCompanyId`, tenant id) — otherwise the frontend shows "Verifying session…" against a user that no longer exists. Then hard-refresh.
3. Log in (seed creds) or sign up (empty). Confirm every list is empty: Invoices, Parties, Items, Imports, Vouchers, Practice (clients/jobs/proposals), Banking.
4. **RLS still enforced:** register/sign in as a second tenant and confirm it sees none of the first tenant's data (cross-tenant list returns empty; spoofing `x-tenant-id` → 403). The reset must not have weakened isolation.
5. Confirm `app_user` (runtime role) can SELECT/INSERT on the new tables (the API works end-to-end).

## Report back
State which method you ran, the target DB name/host you confirmed, whether you seeded or left it empty, the login credentials to use, and the results of the verification steps (lists empty, login works, RLS holds). Do not run this against anything other than the confirmed local/dev database.
