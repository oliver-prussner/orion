#!/usr/bin/env bash
# Starts Orion's job runner from inside Supabase (pg_cron + pg_net), because
# GitHub's free scheduler drops most runs and Vercel Hobby allows one cron a day.
#
#   scripts/cron/supabase-cron.sh install|remove|status
#
# Needs DATABASE_URL (the Supabase database) and, for install, CRON_SECRET (the
# same value as in Vercel) and APP_URL (defaults to the production address).
# The secret is kept in Supabase Vault, never in the job's text. SCHEDULE
# overrides the cron expression (the rehearsal uses one that never fires).
# Prints no secrets and no rows of user data.
set -euo pipefail

action="${1:-}"
: "${DATABASE_URL:?DATABASE_URL is not set}"
JOB_NAME="orion-run-jobs"
SECRET_NAME="orion_cron_secret"
APP_URL="${APP_URL:-https://orion-wmoa.vercel.app}"
SCHEDULE="${SCHEDULE:-7,27,47 * * * *}"

psql_run() { psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -X -q "$@"; }

case "$action" in
  install)
    : "${CRON_SECRET:?CRON_SECRET is not set}"
    psql_run -v secret="$CRON_SECRET" -v app_url="${APP_URL%/}/api/cron/run-jobs" \
      -v schedule="$SCHEDULE" -v job="$JOB_NAME" -v secret_name="$SECRET_NAME" <<'SQL'
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
select vault.update_secret(id, :'secret') from vault.secrets where name = :'secret_name';
select vault.create_secret(:'secret', :'secret_name')
  where not exists (select 1 from vault.secrets where name = :'secret_name');
-- Same name replaces an existing schedule. pg_net calls asynchronously; the
-- app works through due jobs for up to four minutes, so allow five.
select cron.schedule(:'job', :'schedule', format(
  $cmd$select net.http_get(
    url := %L,
    headers := jsonb_build_object('Authorization', 'Bearer ' ||
      (select decrypted_secret from vault.decrypted_secrets where name = %L)),
    timeout_milliseconds := 300000)$cmd$, :'app_url', :'secret_name'));
SQL
    echo "Installed $JOB_NAME ($SCHEDULE)."
    ;;
  remove)
    psql_run -v job="$JOB_NAME" -v secret_name="$SECRET_NAME" <<'SQL'
select cron.unschedule(jobid) from cron.job where jobname = :'job';
delete from vault.secrets where name = :'secret_name';
SQL
    echo "Removed $JOB_NAME."
    ;;
  status)
    psql_run -v job="$JOB_NAME" <<'SQL'
\pset footer off
select jobname, schedule, active from cron.job where jobname = :'job';
select start_time, status from cron.job_run_details d join cron.job j using (jobid)
  where j.jobname = :'job' order by start_time desc limit 6;
select created, status_code, timed_out, left(error_msg, 120) as error
  from net._http_response order by created desc limit 6;
SQL
    ;;
  *)
    echo "usage: $0 install|remove|status" >&2
    exit 2
    ;;
esac
