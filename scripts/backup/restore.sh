#!/usr/bin/env bash
# Restores an Orion backup (docs/backup-and-restore.md) and checks it.
#
#   BACKUP_PASSPHRASE=... scripts/backup/restore.sh <backup.tar.gz.gpg> <target database URL> [--plain-postgres]
#
# 1. Decrypts and unpacks the backup (orion.dump, auth-users.csv, row-counts.csv).
# 2. With --plain-postgres (an empty Postgres, not Supabase), creates the
#    Supabase stand-ins (auth schema, roles) and loads the auth user ids and
#    emails. Into a Supabase project the same users must exist already.
# 3. pg_restore of the public and drizzle schemas.
# 4. Compares every table's row count with the counts taken at export; any
#    difference fails the restore.
#
# The nightly backup workflow runs this script on every backup (the restore
# rehearsal), so the steps here are the tested ones. Prints table names and
# counts only on a mismatch, and no data.
set -euo pipefail

if [ "$#" -lt 2 ]; then
  echo "Usage: BACKUP_PASSPHRASE=... $0 <backup.tar.gz.gpg> <target database URL> [--plain-postgres]" >&2
  exit 2
fi
backup=$1
target=$2
plain=${3:-}
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)

if [ ! -f "$backup" ]; then
  echo "No backup file at $backup" >&2
  exit 2
fi
for tool in gpg psql pg_restore tar; do
  command -v "$tool" >/dev/null || { echo "$tool is needed (Postgres 17 client tools and gpg)." >&2; exit 2; }
done

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

if [ -n "${BACKUP_PASSPHRASE:-}" ]; then
  printf '%s' "$BACKUP_PASSPHRASE" > "$work/passphrase"
  gpg --batch --yes --quiet --decrypt --pinentry-mode loopback --passphrase-file "$work/passphrase" "$backup" > "$work/backup.tar.gz" ||
    { echo "Could not decrypt the backup: wrong passphrase or not an Orion backup." >&2; exit 1; }
  rm -f "$work/passphrase"
else
  # Asks for the passphrase.
  gpg --quiet --decrypt "$backup" > "$work/backup.tar.gz" || { echo "Could not decrypt the backup." >&2; exit 1; }
fi
tar xzf "$work/backup.tar.gz" -C "$work"
rm -f "$work/backup.tar.gz"
for f in orion.dump auth-users.csv row-counts.csv; do
  [ -f "$work/$f" ] || { echo "The backup has no $f; is it an Orion backup?" >&2; exit 1; }
done

if [ "$plain" = "--plain-postgres" ]; then
  # Roles belong to the whole Postgres server; on one that already has them, skip creating them.
  if [ "$(psql "$target" -At -c "select count(*) from pg_roles where rolname in ('anon', 'authenticated', 'service_role')")" = "3" ]; then
    grep -v '^CREATE ROLE ' "$root/tests/integration/db/supabase-stub.sql" | psql "$target" -v ON_ERROR_STOP=1 -q
  else
    psql "$target" -v ON_ERROR_STOP=1 -q -f "$root/tests/integration/db/supabase-stub.sql"
  fi
  (cd "$work" && psql "$target" -v ON_ERROR_STOP=1 -q -c "\copy auth.users (id, email) FROM 'auth-users.csv' WITH CSV HEADER")
fi

pg_restore --dbname="$target" --clean --if-exists --no-owner --no-privileges --exit-on-error "$work/orion.dump"

psql "$target" -v ON_ERROR_STOP=1 -At -f "$here/row-counts.sql" > "$work/restored-counts.csv"
tables=$(wc -l < "$work/row-counts.csv" | tr -d ' ')
if diff -u "$work/row-counts.csv" "$work/restored-counts.csv" > "$work/diff.txt"; then
  echo "Restore checked: $tables tables, every row count matches the export."
else
  # Table names and counts only, never rows.
  cat "$work/diff.txt" >&2
  echo "Restored row counts differ from the export." >&2
  exit 1
fi
