# Backup and restore

Issue #10, ARCHITECTURE §9, D-015. Supabase's free plan has no backups, so GitHub Actions makes one every night.

## What runs

Workflow `.github/workflows/backup.yml` ("Database backup"), every day at 16:00 UTC (03:00 Sydney in summer):

1. **Export.** `pg_dump` of the `public` schema (all Orion tables, row-level security policies, triggers) and Drizzle's `drizzle` schema (which migrations are applied), plus the ids and emails from Supabase's `auth.users` (Orion's `users` table points at them), plus a row count per table.
2. **Encrypt.** The three files are packed and encrypted with AES-256 using the `BACKUP_PASSPHRASE` secret, and kept as a private workflow artifact for 30 days. Only people with access to the repository can download it, and it is useless without the passphrase.
3. **Restore rehearsal.** A second job downloads the backup, decrypts it, restores it into an empty Postgres 17 and checks every table has the same number of rows as at export. A local trial on 2026-12-16 also confirmed all 20 policies, 13 triggers and row-level security on all 14 tables survive the restore. A failed rehearsal fails the run, and GitHub emails the repository owner.

A hand run with source "self-test" does the same with a throwaway database of made-up rows, so the pipeline can be checked without secrets.

## Not covered

- Files in Supabase Storage (uploaded PDFs, bucket `sources`). None are stored yet; a file backup is needed before documents are relied on (B13).
- Supabase's own settings (Auth configuration, allow-listed users' passwords or passkeys). These are re-entered by hand.
- Artifacts older than 30 days. Keep a monthly copy elsewhere if longer history is wanted.

## Secrets it needs

| Secret | What |
| --- | --- |
| `SUPABASE_DEV_DATABASE_URL` | The database connection string (already used by "Migrate dev database"). Switch to the production one at B13. |
| `BACKUP_PASSPHRASE` | A long random passphrase. Store it in a password manager too: without it the backups cannot be opened. |

To create the passphrase: GitHub → the orion repository → Settings → Secrets and variables → Actions → New repository secret, name `BACKUP_PASSPHRASE`, value at least 32 random characters (a password manager's generator is ideal).

## How to restore

Needs a computer with Postgres 17 tools (`psql`, `pg_restore`) and `gpg`.

1. GitHub → Actions → "Database backup" → the run to restore from → Artifacts → download `orion-backup-dev-<time>` and unzip it to get the `.tar.gz.gpg` file.
2. Decrypt and unpack: `gpg --decrypt orion-backup-dev-<time>.tar.gz.gpg | tar xzf -` (asks for the passphrase). This gives `orion.dump`, `auth-users.csv` and `row-counts.csv`.
3. Into a new Supabase project: make sure the same email users exist in Authentication (the ids in `auth-users.csv` must match; Supabase can import users with given ids through its admin API, or recreate them and update `users.id`). Into a plain Postgres instead: first run `tests/integration/db/supabase-stub.sql`, then `\copy auth.users (id, email) FROM 'auth-users.csv' WITH CSV HEADER`.
4. Restore: `pg_restore --dbname="<connection string>" --clean --if-exists --no-owner --no-privileges --exit-on-error orion.dump`.
5. Check: run `scripts/backup/row-counts.sql` against the restored database and compare with `row-counts.csv`.
6. Apply any migrations added since the backup: `npm run db:migrate` with `DATABASE_URL` set to the restored database. The backup includes Drizzle's record of applied migrations, so only newer ones run.

Restore rehearsals run automatically every night; a by-hand rehearsal of the steps above is due before the MVP is relied on (B13).
