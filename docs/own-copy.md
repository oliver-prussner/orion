# Running your own copy of Orion

How someone else, starting with ollie's dad, runs Orion for themselves with their own Claude, on free plans (issue #118, `docs/data-licences.md`). Their copy is completely separate from ollie's. It has its own database, sign-in, keys and data, and every data licence stays personal to them.

Their Claude can do most of the steps. They do the sign-ups, passwords and emailed codes themselves.

## Accounts (free, no card)

| Account | Used for |
| --- | --- |
| GitHub | Their fork of `oliver-prussner/orion` (public). Actions run the database migrations, backups and SEC loads. |
| Supabase | Their database and sign-in. One free project (Sydney region). |
| Vercel (Hobby) | Hosts their site and deploys from their fork. |
| EODHD (free) | Prices: 20 calls a day, so about 15 companies a day refresh. |
| FinancialFilings (free) | ASX announcements: 500 credits a month. |
| Claude (their own plan) | Uses Orion through the connector. |

## Steps

1. **Fork** the repository into their GitHub account. Set its default branch to `main` and turn on Actions, including scheduled workflows, on the fork's Actions tab. Forks start with Actions off.
2. **Supabase:** create a project. Then, under Authentication:
   - turn off sign-ups
   - set the site URL to their Vercel address
   - turn on passkeys and the OAuth server
   - add the "Claude" OAuth app as in `docs/claude-connector.md`, One-time setup
3. **GitHub secrets** in their fork (Settings, Secrets and variables, Actions):
   - `SUPABASE_DEV_DATABASE_URL`, the Session pooler URI of their project, for migrations
   - `BACKUP_PASSPHRASE` for nightly backups
   - `SEC_USER_AGENT`, `Orion` followed by their email
4. **Migrate:** run the "Migrate database" workflow on `main` in their fork.
5. **Vercel:** import the fork as a new project and add the settings in `docs/deploy-vercel.md`, "What production needs", using their own project, email and keys. Put their own email in `ORION_ALLOWED_EMAILS`. Add `EODHD_API_KEY` too.
6. **Hourly jobs:** install the Supabase job timer (`scripts/cron/supabase-cron.sh`, "Supabase job timer" workflow) with their `CRON_SECRET`.
7. **Sign in:** invite themselves in Supabase (Authentication, Users, Invite user), sign in from the email, then add a passkey in Settings.
8. **Their data:**
   - import their CommSec transactions CSV on Portfolio
   - create an inbox key in Settings and install the Gmail script, so new contract notes arrive by themselves
9. **Their Claude:** in Settings > Connectors, add a custom connector with their site address followed by `/api/mcp` and their OAuth client ID. Connect, sign in and Allow.

## Keeping it up to date

Their fork receives Orion's changes when they press "Sync fork" on GitHub, or their Claude does it. Vercel then deploys, and the "Migrate database" workflow runs on any merge that changes the database. Nothing from their copy reaches ollie's.

As the licence holder of their own copy (the first account, D-053), they get its FinancialFilings data.
