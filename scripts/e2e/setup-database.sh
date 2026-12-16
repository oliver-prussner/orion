#!/usr/bin/env bash
# Prepares an empty Postgres for the end-to-end tests: the Supabase stand-in
# (roles, auth schema), every migration, and the fixed e2e user. Made-up data only.
# Usage: DATABASE_URL=postgres://... ORION_E2E_USER_ID=<uuid> scripts/e2e/setup-database.sh
set -euo pipefail
: "${DATABASE_URL:?DATABASE_URL is required}"
: "${ORION_E2E_USER_ID:?ORION_E2E_USER_ID is required}"

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f tests/integration/db/supabase-stub.sql
npm run --silent db:migrate
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q \
  -c "insert into auth.users (id, email) values ('$ORION_E2E_USER_ID', 'e2e@example.com') on conflict do nothing" \
  -c "insert into public.users (id, email) values ('$ORION_E2E_USER_ID', 'e2e@example.com') on conflict do nothing"
echo "E2E database ready."
