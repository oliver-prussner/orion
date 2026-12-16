# Orion progress

Last updated: 2026-12-16

## Current stage

**Stage A — Essential foundations.** ollie approved the specification, architecture and roadmap on 2026-12-13 (PR 1 merged). A1 (repository scaffold) is done (PR 50 merged 2026-12-13). A4 (finance library core) is in review. A2 (database foundations) is merged; ollie created the Supabase dev project on 2026-12-16. A5 (market data) is in progress; A7, A8 and A9 are merged; A3 (sign-in) is in review.

## Completed

- 2026-12-09 First tracker-style spec drafted, then superseded by ollie's master directive.
- 2026-12-09 Decided: single user first, multi-user later (D-001).
- 2026-12-09 Provider and stack research done (see ARCHITECTURE §6 and §11).
- 2026-12-09 Six project documents drafted (this set).
- 2026-12-10 ollie answered the open decisions (D-012 to D-017): ASX + US, AUD, stocks and ETFs, automatic CommSec import, parcel cost basis, free-first spending, stack approved.
- 2026-12-10 Received a CommSec Holdings CSV sample. It is a point-in-time snapshot (units, average purchase price, last price) with no trade dates, so it serves as a reconciliation check, not a transaction source.

- 2026-12-13 ollie approved PRODUCT_SPEC, ARCHITECTURE, ROADMAP and DECISIONS; documents merged to `main` (PR 1). Stage 0 complete.
- 2026-12-13 GitHub issues created for Stage A and Stage B.
- 2026-12-13 A1 scaffold built (issues #2 to #6): Next.js 16, TypeScript strict, Tailwind 4, module folders and navigation for the nine modules, lint rules for module boundaries, Vitest and Playwright with smoke tests, GitHub Actions CI, Dependabot, installable PWA shell.
- 2026-12-13 A1 merged (PR 50); issues #2 to #6 closed 2026-12-16.
- 2026-12-16 A4 finance library core built (issues #13, #14): decimal money with currency checks, rounding, storage shape, FX conversion (direct, inverse, cross rates), plain dates and the 1M, 3M, YTD, 1Y and ALL periods, all with hand-checked golden tests.
- 2026-12-16 A2 database foundations built (issues #7, #8, #9): Drizzle schema and migrations for users, audit log, exchanges, securities, provider identifiers, daily prices and FX rates; row-level security on every table; append-only audit log; tests run in an in-process Postgres; CI checks migrations match the schema; a workflow applies migrations to Supabase dev when they reach `main`.
- 2026-12-16 A4 (PR 51) and A2 (PR 52) merged. First migration run failed because the saved secret still contained `[YOUR-PASSWORD]`; ollie asked to correct it. PR 53 makes the workflow explain such problems.
- 2026-12-16 A5 market data interfaces (issue #15): price, FX, statements and corporate-action provider interfaces, typed provider errors, validation of adapter output, and an in-memory fake provider.
- 2026-12-16 A5 raw-response store (issue #16): `provider_responses` table and `fetchRawFirst` read-through cache.
- 2026-12-16 A7 job runner (issue #17): `jobs`, `job_steps`, `job_runs` tables; claim with `FOR UPDATE SKIP LOCKED`, retries with backoff (1, 4, 16 minutes), saved steps skipped on retry, abandoned jobs reclaimed after 15 minutes, daily jobs keyed by Sydney date; `/api/cron/run-jobs` protected by `CRON_SECRET`; `vercel.json` cron at 22:00 UTC (09:00 Sydney, after the US close and before the ASX open).
- 2026-12-16 A9 evidence store (issue #22): `sources` and `claims` tables with the eight evidence categories, document validation (type, size, real PDF signature), de-duplication by SHA-256 and a user-scoped repository.
- 2026-12-16 A8 AI gateway skeleton (issue #21): `ai_runs` log (append-only), versioned prompt definitions with Zod output schemas, cost table for Claude Opus 5.5 and Haiku 5.5, per-run and monthly budget caps (zero while D-018 applies), a disabled model client, and a manual-import path for research produced in Claude subscription sessions.
- 2026-12-16 A3 sign-in (issues #11, #12): email magic link through Supabase Auth with `shouldCreateUser: false`, server-side allow-list (`ORION_ALLOWED_EMAILS`), Orion user row and audit entry on first sign-in, every page behind a verified session (`src/proxy.ts`), fails closed when not configured. User-scope test covers every table with `user_id`. Passkeys deferred: Supabase passkeys are experimental (API may change), so they follow once ollie enables them.
- 2026-12-16 A6 provider evaluation started (issue #19): evaluation runner and a hand-run "Provider evaluation" workflow (providers are called from GitHub's servers because the build environment cannot reach them). Method and results in `docs/provider-evaluation.md`.
- 2026-12-16 A5 first real adapters (issue #20, part): Reserve Bank of Australia exchange rates and SEC EDGAR US annual statements, both tested against responses recorded from the live sources (D-021, proposed). EODHD (ASX prices) waits for the free-plan runs.
- 2026-12-16 Nightly FX sync (issue #18, FX part): daily `sync-fx` job stores AUD rates for USD, EUR, GBP, NZD, CAD, CHF, HKD, SGD, CNY and JPY from the RBA into `fx_rates_daily`, re-reading the last 10 days so missed runs and corrections are picked up. The daily database write also keeps the free Supabase project active. Price sync follows the price provider decision.
- 2026-12-16 Nightly backup (issue #10): "Database backup" workflow exports, encrypts (AES-256, `BACKUP_PASSPHRASE`) and keeps 30 days of private artifacts, then restores each backup into an empty Postgres and compares row counts. Restore guide in `docs/backup-and-restore.md`. Needs the database secret fixed and `BACKUP_PASSPHRASE` added.
- 2026-12-16 Supabase dev database migrated (all migrations) and first real backup with restore rehearsal passed. Database passwords with symbols are percent-encoded automatically; `npm run db:migrate` reports the database's own error.
- 2026-12-16 Stage B started (ollie asked to keep going while EODHD's daily quota limits A6). B2 ledger schema (issue #25): `accounts`, `import_batches`, `transactions` with per-type shape checks (buy, sell, deposit, withdrawal, dividend with franking, fee, interest, split, scrip takeover), duplicate broker references refused, same-user triggers, row-level security, and audit entries for every change.
- 2026-12-16 B4 portfolio engine core (issue #32): `replayLedger` in the finance library derives parcels (oldest first, D-014), cost base with brokerage, realised gains with days held, dividend income with franking, cash per currency, splits and scrip-for-scrip takeovers (cost and dates carried over); fails loudly on overselling, missing FX rates, partial or cash takeovers. Golden tests with hand-worked values; `accountState` runs it on an account's stored transactions.
- 2026-12-16 B3 CommSec trade confirmation reader (issue #30, parser part): reads the PDF contract note CommSec emails after each trade (the email body itself only summarises it). Text is extracted with positions (`src/core/sources/pdf-text.ts`, unpdf, D-022 proposed) and parsed into a buy or sell with fills, consideration, brokerage, GST and settlement date; numbers are cross-checked and any mismatch or unknown layout fails loudly. Checked against three of ollie's real buy notes (March and October 2026) without committing them; tests use made-up values. Sell notes are untested (none exist yet). Still to do: matching the code to the security master, the import preview, and fetching notes from Gmail.
- 2026-12-16 B3 CommSec statement history reader (issue #29, parser part): reads the Transaction Summary of CommSec's Financial Year statement PDF (every buy and sell of the year with its contract note number) and checks each row, every subtotal and the year's Total Buys and Total Sells. Both of ollie's statements (FY2025: 4 trades, FY2026: 12 trades) parse and reconcile with the 30 June holdings once the WA8 to CMM takeover is added. Statement and contract-note imports share one duplicate key (`commsec:<confirmation no>`), so a trade arriving both ways is stored once. Takeovers and other corporate actions are not on the statement and need entering separately.
- 2026-12-16 B3 import service (issues #29, #30): preview then commit for CommSec statement and contract-note PDFs. The preview writes nothing and marks trades the account already has; commit stores new trades, their import batch and audit entries in one database transaction, refuses a file imported before (SHA-256), and adds missing ASX securities to the security master with a provisional name and type. Migration 0007 adds the `commsec_statement_pdf` import source and seeds the ASX exchange row.
- 2026-12-16 Portfolio screen (B2/B3): accounts, CommSec PDF import with a preview table and a confirm step, holdings (units, cost base, average cost, held since) and the transaction list. When the ledger cannot be replayed (for example a sell before any recorded buy, or a takeover not yet entered) the page names the transaction instead of showing wrong holdings. CI's end-to-end tests now run against a throwaway Postgres (`scripts/e2e/setup-database.sh`) as a fixed made-up user.
- 2026-12-16 B2 manual entry (issues #26, #27, #28): one form for buys, sells, deposits, withdrawals, interest, fees, dividends with franking and withholding tax, splits and consolidations, and scrip-for-scrip takeovers (cost base and dates carried over). Input is validated with plain-language messages; buys and sells take the consideration as units x price to the cent; an optional contract note number blocks double entry; unknown ASX codes need a company name. Transactions can be deleted (the audit log keeps a copy).

## Outstanding tasks

1. A6: EODHD dividend and split runs (one a day, 20-call limit), ASX checks, then the price provider decision.
2. EODHD price adapter (#20) and nightly price sync (#18) after the decision.
3. Stage B: Holdings CSV reconciliation (#31), then gains and daily AUD valuations (#33, #34, need prices). ollie can now load real history: import the FY2025 and FY2026 statements and recent contract notes, then add the WA8 to CMM takeover by hand.
4. Passkeys (#11) once ollie enables Supabase passkeys.

## Blockers

- None for Stage A. A2 will need ollie to create Supabase dev and production projects (free tier).
- None for B3: full trade history is now available (FY2025 and FY2026 statements plus confirmation emails).

## Known problems and risks

- Automated ASX announcement monitoring needs a licensed source; the ASX website forbids automated scraping.
- Fundamentals quality for ASX small caps from low-cost providers is unverified.
- AI research cost per company is unmeasured; budget cap proposed.
- Any future multi-user use needs business data licences and a legal check on financial advice rules.

## Next steps

Finish the A6 provider evaluation, then the first real adapter (#20) and nightly sync (#18).

## Implementation notes

- A1 scaffold: Node 24 (`.nvmrc`), Next.js 16.5 with Cache Components on (create-next-app default). Module boundaries are enforced by `no-restricted-imports` rules in `eslint.config.mjs` and checked by `tests/unit/lint-boundaries.test.ts`; when a module is added, add it to the list there and in `src/app/_shell/modules.ts`. The service worker in `public/sw.js` deliberately caches nothing (stale prices would mislead); offline caching needs a decision first.
- A4 finance library (`src/core/finance`): every value goes through `toDecimal`, which rejects fractional JavaScript numbers (pass strings). Arithmetic keeps 40 significant digits; nothing is rounded until `roundMoney` (half-up by default, D-019). FX rates read "1 base = rate quote"; `convert` divides when the rate is quoted the other way round, so round trips are exact. Period start dates are base dates: a return runs from the close on `start` to the close on `end` (YTD starts 31 December).
- A2 database (`src/core/db`, migrations in `drizzle/`): change the schema in `src/core/db/schema`, run `npm run db:generate`, commit the new migration; never edit an applied migration. Custom SQL (triggers) goes in `drizzle-kit generate --custom` migrations. Supabase owns the `auth` schema and roles, so drizzle-kit only manages `public`. `tests/integration/db/supabase-stub.sql` imitates Supabase's roles and `auth.uid()` so RLS tests run in PGlite. Reference tables are readable by signed-in users and writable only by server code. `audit_log` rejects update, delete and truncate, and its user foreign key is RESTRICT. Use the Supabase Session pooler URI from GitHub Actions (runners have no IPv6 for the direct connection).
- A7 jobs (`src/core/jobs`): register handlers and daily jobs in `registry.ts`. Use `ctx.step(key, fn)` for each unit of work; step results must be JSON and steps idempotent. Throw `PermanentJobError` for failures a retry cannot fix. When Vercel is set up, add a `CRON_SECRET` of at least 32 random characters to its environment; the route refuses to run without one. Vercel Hobby allows one cron run per day.
- A9 evidence store: `sources` and `claims` are user-owned. Factual categories (1-5) must cite a source (database check); a claim cannot cite another user's source (trigger). Documents go in the private Supabase Storage bucket `sources` at `<user_id>/<sha256>.<ext>` (bucket and policies created by migration 0004 only where Supabase Storage exists). The Supabase Storage adapter for `DocumentStorage` comes with the Supabase client in A3. `sha256Hex` lives in `src/lib/sha256.ts`.
- A8 AI gateway (`src/core/ai`): no Anthropic SDK installed yet. When API spend is approved, add `@anthropic-ai/sdk`, implement `ModelClient` with it (structured outputs via `output_config.format`, refusal handling), set real budget caps, and re-check prices in `models.ts` (recorded 2026-11-03). Every run, including blocked and invalid ones, is written to `ai_runs`; manual imports have cost 0 by database check.
- A3 sign-in: settings in `.env.example`. Supabase dashboard must have sign-ups off, the Magic Link email template pointing at `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email`, and the site URL and redirect URLs set. Use `getClaims()` on the server, never `getSession()`. E2E tests set `ORION_E2E_AUTH_BYPASS=1`, which only works off Vercel and without a Supabase URL; CI also runs a second server without it to prove pages return 503. New user-owned repositories must add a case to `tests/integration/db/user-scope.test.ts`.

- Repository `oliver-prussner/orion` was empty on 2026-12-09. Local folder `C:\Claude\Projects\Orion` contained only an empty `.git`.
- Earlier provisional MVP issue list (26 items) is superseded; reassessment in ROADMAP §3. Nothing was created on GitHub.

- CommSec Holdings CSV format: two preamble lines (account number, timestamp), header `Code,Avail Units,Purchase $,Last $,Change $,Chg %,Profit/Loss $,P/L %,Mkt Value $,Wgt %,Value Chg $`, section rows (`CHESS`, `Issuer Sponsored Holdings`), Subtotal and Total rows. Purchase $ is an average cost per unit. Never commit real account numbers or holdings to the repository; tests use made-up fixtures.
- CommSec trade confirmation emails (checked 2026-12-13, read-only): sender `bounceback@commsec.com.au`, subject pattern `CommSec - Bought <units> units of <CODE>` (sells expected as `Sold`), PDF trade confirmation attached. PDF fields: buy/sell, company, code, trade date, as-at date, confirmation no., order no., units, price, average price, consideration (AUD), brokerage and costs incl. GST, GST, total cost, settlement date. ollie's mailbox holds confirmations from July 2025 onward; earlier trades must come from another source.
- Reconciliation test (2026-12-13): FY2026 EOFY statement + FY2027 confirmation emails reproduce the December 2026 Holdings CSV units for WA1 exactly, which supports the email-import design (D-013).
- CommSec EOFY statement (PDF) holds: portfolio valuation at 30 June, transaction summary per security (date, type, quantity, unit price, trade value, brokerage, GST, confirmation no.), estimated dividends with franking split, interest. It notes that corporate actions, transfers and off-market trades are not included, so those need registry statements or manual entry.
- Full history reconciled (2026-12-13): first trade April 2025; FY2025 statement, FY2026 statement, confirmation emails since July 2025 and the WA8 takeover together reproduce every unit in the December 2026 Holdings CSV.
- WA8 (Warriedar Resources) was acquired by Capricorn Metals (CMM) under a scheme implemented around 25 November 2025 at 1 CMM share per 52.75 WA8 shares; 10,000 WA8 became 190 CMM after rounding. CommSec statements do not show this, so Orion must support scrip-for-scrip takeovers (old holding closed, new parcel created with the cost carried over and the original acquisition date recorded) in the MVP. Source: [scheme implementation report](https://www-web.itiger.com/news/2586241173); confirm the exact date from the registry holding statement.
