# Backup and restore

Issue #10, ARCHITECTURE §9, D-015. Supabase's free plan has no backups, so GitHub Actions makes one every night.

## What runs

Workflow `.github/workflows/backup.yml` ("Database backup"), every day at 15:41 UTC (02:41 Sydney in summer; off the hour because GitHub drops many scheduled runs at :00):

1. **Export.** `pg_dump` of the `public` schema (all Orion tables, row-level security policies, triggers) and Drizzle's `drizzle` schema (which migrations are applied), plus the ids and emails from Supabase's `auth.users` (Orion's `users` table points at them), plus a row count per table.
2. **Encrypt.** The three files are packed and encrypted with AES-256 using the `BACKUP_PASSPHRASE` secret, and kept as a workflow artifact: Sunday's (UTC) for 90 days, the others for 30. The repository is public since 2026-12-19, so anyone signed in to GitHub could download an artifact: the encryption is what protects it, and the logs show only how many tables were exported, never row counts or data.
3. **Restore rehearsal.** A second job downloads the backup and runs `scripts/backup/restore.sh` on it: decrypt, restore into an empty Postgres 17, and check every table has the same number of rows as at export. Because the nightly run uses the same script as a real restore, the restore steps are tested every night. A local trial on 2026-12-16 also confirmed policies, triggers and row-level security survive the restore. A failed rehearsal fails the run, and GitHub emails the repository owner.
4. **Record.** A last job writes a `database-backup` row (succeeded, or failed with a link to the run) into the backed-up database's `jobs` table. Orion's job health (`src/core/jobs/health.ts`) watches it like the scheduled jobs: two failed backups in a row, no successful backup for 48 hours, or none ever, shows on the dashboard's attention list, in the daily digest and in Settings > Data sources.

**Scheduled runs need `main` to be the repository's default branch.** GitHub runs `schedule` triggers only from the default branch. Until 2026-12-19 the default branch was an old `claude/` branch without this workflow, so the nightly backup never ran on its own (only push self-tests and one hand run on 2026-12-16); main has been the default since 2026-12-19. The hourly "Run jobs hourly" workflow has the same need.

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

1. GitHub → Actions → "Database backup" → the run to restore from → Artifacts → download `orion-backup-<source>-<time>` and unzip it to get the `.tar.gz.gpg` file.
2. Into a new Supabase project: first make sure the same email users exist in Authentication (the ids must match the backup's `auth-users.csv`; Supabase can import users with given ids through its admin API, or recreate them and update `users.id`).
3. Run the restore script from a checkout of the repository: `scripts/backup/restore.sh orion-backup-<source>-<time>.tar.gz.gpg "<connection string>"`. It asks for the passphrase (or reads `BACKUP_PASSPHRASE`), decrypts, restores with `pg_restore --clean --if-exists`, and checks every table's row count against the export; it fails loudly on any difference. Into a plain, empty Postgres instead, add `--plain-postgres`: the script then creates the Supabase stand-ins and loads the auth user ids and emails first.
4. Apply any migrations added since the backup: `npm run db:migrate` with `DATABASE_URL` set to the restored database. The backup includes Drizzle's record of applied migrations, so only newer ones run.

Restore rehearsals run automatically every night; a by-hand rehearsal of the steps above is due before the MVP is relied on (B13).
