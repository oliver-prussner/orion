# Deploying Orion to Vercel

Roadmap item B13 (issue #49). This guide is the checklist for the first production deploy and for checking later ones. Everything here uses free plans: Vercel Hobby (personal, non-commercial use) and the Supabase free tier (ARCHITECTURE §10, D-015).

Do not deploy real portfolio data to production until the nightly backup points at the production database and a restore has been rehearsed (see `docs/backup-and-restore.md`).

## Current setup (2026-12-19)

- **Production Supabase project `orion-prod`** exists since 2026-12-19 (review T2, D-034): project ref `cyvnfpqlsdossygwtkai`, Sydney (`ap-southeast-2`), free plan. Sign-ups off, Site URL and redirect URLs set, passkeys (RP ID `orion-wmoa.vercel.app`), OAuth server on with the manual "Claude" app (client ID `2d179fd6-a49c-45ae-8e92-29836eccc97a`). The GitHub secret `SUPABASE_PROD_DATABASE_URL` holds its Session pooler URI. **The live site runs on `orion-prod` since 2026-12-19** (ollie chose "Copy the data and switch"); `orion-dev` keeps the data as of the copy and serves the dev migration rehearsals and previews.

- Vercel team `wmoa` (Hobby), project `orion`, production branch `main`. Production address: **https://orion-wmoa.vercel.app** (Vercel also assigned `orion-nine-olive.vercel.app`; use `orion-wmoa` everywhere, because passkeys only work on the one address they are registered for).
- Production uses **orion-prod** (Sydney, ap-southeast-2); functions run in Vercel's Sydney region (`syd1` in `vercel.json`) next to the database. Before 2026-12-19 both were in Frankfurt on `orion-dev`.
- `DATABASE_URL` uses the production project's **Transaction pooler** URI (port 6543), which suits serverless functions; `createDb` already sets `prepare: false` for it. GitHub Actions keep using the Session pooler URI.
- Supabase Auth (same on orion-prod and orion-dev): Site URL `https://orion-wmoa.vercel.app`; Redirect URLs `https://orion-wmoa.vercel.app/**` and `http://localhost:3000/**`. Local magic links therefore land on production; for local sign-in, temporarily point the Site URL back at localhost.
- Passkeys (both projects): Relying Party ID `orion-wmoa.vercel.app`, origin `https://orion-wmoa.vercel.app`, display name `Orion`. Changing the RP ID invalidates every registered passkey, so do it only together with a domain change.
- Vercel environment (2026-12-19): Production has `DATABASE_URL`, `EODHD_API_KEY`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`; Production has the orion-prod Supabase URL and key and `NEXT_PUBLIC_APP_ORIGIN`; Preview keeps the orion-dev URL and key; both share `ORION_ALLOWED_EMAILS` and `CRON_SECRET`. Previews have no `DATABASE_URL`, so pages that read data fail there; add the dev URL for Preview only if previews need data. A new environment variable takes effect on the next deploy. Vercel asks for an emailed code before a manual Redeploy, so a merge to `main` is the easier way to pick one up.
- GitHub's default branch is still an old `claude/...` branch (changing it is a repository setting only ollie can make). Vercel tracks `main` explicitly, so this does not affect deploys.

## Moving the live site to `orion-prod` (done 2026-12-19; kept as the record)

1. Run the "Copy database dev to prod" workflow (type `COPY`). It copies every Orion table, the migration bookkeeping and the auth users, identities and passkeys from `orion-dev` into the empty `orion-prod`, and refuses if `orion-prod` already holds users. Documents in Supabase Storage are not copied.
2. In Vercel, Production environment: set `DATABASE_URL` to the `orion-prod` Transaction pooler URI (port 6543), `NEXT_PUBLIC_SUPABASE_URL` to `https://cyvnfpqlsdossygwtkai.supabase.co` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to its publishable key. Leave Preview on `orion-dev`.
3. Change `regions` in `vercel.json` to `syd1` and merge, which redeploys production.
4. Set the repository variable `BACKUP_SOURCE` to `prod` so the nightly backup follows the data; set the connector's client ID in Claude to the `orion-prod` one.
5. From then on, after each merge that changes `drizzle/`, the dev migration runs by itself; run "Migrate database" with target `prod` by hand once it has passed. The site's build waits for that (D-194): up to 20 minutes, with the old version staying live. If it gives up, apply the migration and press Redeploy on the failed deployment in Vercel.

## What production needs

| Setting | Where it comes from | Secret? |
| --- | --- | --- |
| `DATABASE_URL` | Production Supabase project: Connect, Session pooler URI, with the password filled in | Yes |
| `NEXT_PUBLIC_SUPABASE_URL` | Production Supabase project: Project Settings, API, Project URL | No (public by design) |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Production Supabase project: Project Settings, API Keys, publishable key | No (public by design) |
| `ORION_ALLOWED_EMAILS` | The email addresses allowed to sign in, comma-separated | Yes (keep private) |
| `NEXT_PUBLIC_APP_ORIGIN` | The address of the live site, `https://orion-wmoa.vercel.app`, shown in the connector and Gmail script links (#244) | No |
| `ORION_CONNECTOR_CLIENT_IDS` | Optional: the client ID of the "Claude" OAuth app in Supabase (Authentication, OAuth Apps), so the connector accepts no other client | No (client IDs are public) |
| `CRON_SECRET` | 32 or more random characters, for example from a password manager | Yes |
| `SEC_USER_AGENT` | `Orion` followed by a contact email, as SEC EDGAR asks. Needed for US statements: www.sec.gov refused a request without a contact ("Request Rate Threshold Exceeded", 403) on 2026-12-19 | Keep private |
| `FINANCIAL_FILINGS_API_KEY` | FinancialFilings free-plan API key (financialfilings.com, Developers, API keys; 500 credits a month, no card). Needed for ASX announcements (D-042); without it the job skips | Yes |

Never set `ORION_E2E_AUTH_BYPASS` or `ORION_E2E_USER_ID` in Vercel. The bypass refuses to work on Vercel anyway (`src/core/auth/config.ts`), and the app fails closed (every page returns 503) if sign-in settings are missing.

## One-time setup (ollie)

These steps need ollie's own accounts. Claude can do everything after them.

1. **Production Supabase project** (issue #7). Done 2026-12-19 by Claude: `orion-prod`, Sydney, sign-ups off, URLs, passkeys and OAuth server set (see "Current setup").
2. **Vercel account and project.** Done: on 2026-12-16 the repository was already connected to a Vercel project (Vercel builds every pull request and `main`). For reference: sign up at vercel.com with GitHub on the Hobby plan (no card), Add New, Project, pick `oliver-prussner/orion`, allow Vercel's GitHub app to see that one repository only, keep the Next.js defaults.
3. **Check the plan.** In the Vercel team's Settings, Billing, confirm it is Hobby (free) and not a Pro trial, so nothing is charged later.
4. **Environment variables.** Before the first deploy, add every setting in the table above for the Production environment. For Preview, use the dev Supabase project's values instead, so pull request previews never touch production data.
5. **Deploy**, then copy the production address (for example `https://orion-xxxx.vercel.app`).
6. **Tell Supabase the address.** In the production Supabase project, Authentication, URL Configuration: set Site URL to the production address and add `<production address>/**` to the Redirect URLs. Previews use the dev project, so their addresses go in the dev project's Redirect URLs (Vercel shows the preview address pattern on each deployment).
7. **Database secret for migrations and backups.** Done 2026-12-19: `SUPABASE_PROD_DATABASE_URL` is set; "Migrate database" (target `prod`), "Database backup" (source `prod` or the `BACKUP_SOURCE` variable) and "Copy database dev to prod" use it.

## After each deploy: checks

1. `https://<address>/login` shows the sign-in page; any other page redirects there when signed out.
2. Sign in with an allow-listed email; an email that is not on the list gets no link.
3. Response headers include `strict-transport-security`, `x-frame-options: DENY` and `content-security-policy` (tested in CI by `tests/e2e/security-headers.spec.ts`).
4. In Vercel, Settings, Cron Jobs: `/api/cron/run-jobs` is listed for 22:00 UTC (09:00 Sydney). Vercel sends `CRON_SECRET` with each call. Hobby runs it once a day, at some point within that hour.
5. The next morning, the Automations page (or the `job_runs` table) shows the daily jobs ran.

## Hourly jobs

Hourly jobs (ASX announcements, inbox emails, retries) need a call to `/api/cron/run-jobs` more often than Vercel Hobby's one a day. GitHub's schedule (`run-jobs.yml`, three times an hour) is free but GitHub drops most of those runs (twice in 13 hours on 2026-12-20). The reliable free option is a timer inside Supabase: pg_cron calls the runner through pg_net, with `CRON_SECRET` kept in Supabase Vault.

- Workflow "Supabase job timer" (`.github/workflows/supabase-cron.yml`, script `scripts/cron/supabase-cron.sh`): `rehearse` proves the SQL on a database with a timer that never fires and a placeholder secret, then removes it; `install`, `status` and `remove` act for real.
- Installing on `prod` is a production change and waits for ollie's approval. `remove` undoes it completely. The timer lives outside the `public` and `drizzle` schemas, so backups and migrations are unaffected.
- Calls are idempotent (jobs are keyed by day or hour), so the GitHub schedule and the daily Vercel cron can stay as extra triggers.

## Limits worth knowing

- Hobby allows one cron schedule per day per job and short function run times; the job runner is built for this (small idempotent steps, retried next run).
- Vercel Hobby is for non-commercial use. If Orion is ever used by others (Stage D4), move to Pro first.
- The Supabase free tier pauses a project after 7 days without activity. The daily FX sync writes to the database every day, which keeps it awake.
