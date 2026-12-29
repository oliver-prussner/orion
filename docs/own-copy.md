# Running your own copy of Orion

How someone else, starting with ollie's dad, runs Orion for themselves with their own Claude, on free plans (issue #118, `docs/data-licences.md`). Their copy is completely separate from ollie's. It has its own database, sign-in, keys and data, and every data licence stays personal to them.

Their own Claude, with Claude in Chrome, can click through every step. They do the sign-ups, passwords, emailed codes and the final Allow buttons themselves. Most of the setup is one workflow, "Set up my copy" (`.github/workflows/own-copy-setup.yml`).

## Accounts (free, no card)

| Account | Used for |
| --- | --- |
| GitHub | Their fork of `oliver-prussner/orion`. Actions run the setup, database migrations, backups and SEC loads. A fork of a public repository is public, and Orion's workflows print no data rows. |
| Supabase | Their database and sign-in. One free project (Sydney region). |
| Vercel (Hobby) | Hosts their site and deploys from their fork. |
| EODHD (free) | Prices and the ASX company list: 20 calls a day, so about 18 companies a day refresh. |
| FinancialFilings (free) | ASX announcements: 500 credits a month. Optional. |
| Claude (their own plan) | Uses Orion through the connector. |

## Steps

1. **Fork** `oliver-prussner/orion` into their GitHub account, keeping the name `orion`. On the fork's Actions tab, press the button that enables workflows.
2. **Supabase:** create a project in the Sydney region and keep the database password. Then copy these three values, which steps 3 and 5 use:
   - the project ref, the 20 letters in the project's address
   - the Session pooler connection string (Connect button), with the password filled in
   - the publishable key (Project Settings, API Keys)
   Also create an access token under Account, Access tokens, named "Orion setup".
3. **Vercel:** Add New, Project, import the fork, and before Deploy add these environment variables (meanings in `docs/deploy-vercel.md`, "What production needs"):
   - `DATABASE_URL`: the Session pooler string
   - `NEXT_PUBLIC_SUPABASE_URL`: `https://` followed by the project ref and `.supabase.co`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: the publishable key
   - `ORION_ALLOWED_EMAILS`: their own email
   - `CRON_SECRET`: 32 or more random characters from a password manager
   - `SEC_USER_AGENT`: `Orion` followed by their email
   - `EODHD_API_KEY` and, if they have one, `FINANCIAL_FILINGS_API_KEY` and `TIINGO_API_KEY` (free, daily US prices)
   After the first deploy, add `NEXT_PUBLIC_APP_ORIGIN` with the site's address (for example `https://orion-yourname.vercel.app`), then redeploy.
4. **GitHub variable** in the fork (Settings, Secrets and variables, Actions, Variables): `ORION_APP_URL` set to the site's address, so the scheduled workflows call their site and not ollie's.
5. **GitHub secrets** in the fork (same page, Secrets):
   - `SUPABASE_PROD_DATABASE_URL` and `SUPABASE_DEV_DATABASE_URL`: both the Session pooler string, because their copy has one database
   - `SUPABASE_ACCESS_TOKEN` and `SUPABASE_PROJECT_REF`
   - `CRON_SECRET`: the same value as in Vercel
   - `OWNER_EMAIL`: their email
   - `BACKUP_PASSPHRASE`: a long random passphrase, kept in their password manager, for nightly backups
   - `SEC_USER_AGENT`: the same value as in Vercel
6. **Run "Set up my copy"** on the Actions tab with the site's address. It creates Orion's tables, then sets up sign-in. That means sign-ups off, passkeys for their address, and the OAuth server with no dynamic registration. It creates the "Claude" OAuth app and their account, and starts the hourly job timer. It's safe to run again. The log ends with the connector client ID.
7. **Sign in** at the site's `/login` with their email, then add a passkey in Settings.
8. **Their data:**
   - import their CommSec transactions CSV on Portfolio
   - create an inbox key in Settings and install the Gmail script, so new contract notes arrive by themselves
9. **Their Claude:** in Settings, Connectors, add a custom connector with their site's address followed by `/api/mcp`. Under Advanced settings, choose their own OAuth client and paste the client ID from step 6. Connect, sign in and Allow.

## Keeping it up to date

Their fork receives Orion's changes when they press "Sync fork" on GitHub, or their Claude does it. Vercel then deploys, and the "Migrate database" workflow applies any new migration to their database, after rehearsing it on a copy. Nothing from their copy reaches ollie's.

As the licence holder of their own copy (the first account, D-053), they get its FinancialFilings data.
