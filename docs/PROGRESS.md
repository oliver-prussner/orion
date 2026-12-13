# Orion progress

Last updated: 2026-12-13

## Current stage

**Stage A — Essential foundations.** ollie approved the specification, architecture and roadmap on 2026-12-13 (PR 1 merged). A1 (repository scaffold) is in review.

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

## Outstanding tasks

1. Review and merge the A1 scaffold pull request.
2. Optional: turn on GitHub push protection for your account (Settings, Code security). The repo itself is scanned by Gitleaks in CI, because GitHub secret scanning needs a paid plan for private personal repositories.
3. Start A2 (Supabase projects, Drizzle schema, row-level security) and A4 (finance library), which can run in parallel.

## Blockers

- None for Stage A. A2 will need ollie to create Supabase dev and production projects (free tier).
- None for B3: full trade history is now available (FY2025 and FY2026 statements plus confirmation emails).

## Known problems and risks

- Automated ASX announcement monitoring needs a licensed source; the ASX website forbids automated scraping.
- Fundamentals quality for ASX small caps from low-cost providers is unverified.
- AI research cost per company is unmeasured; budget cap proposed.
- Any future multi-user use needs business data licences and a legal check on financial advice rules.

## Next steps

Merge A1, then A2 (database foundations) and A4 (finance library).

## Implementation notes

- A1 scaffold: Node 24 (`.nvmrc`), Next.js 16.5 with Cache Components on (create-next-app default). Module boundaries are enforced by `no-restricted-imports` rules in `eslint.config.mjs` and checked by `tests/unit/lint-boundaries.test.ts`; when a module is added, add it to the list there and in `src/app/_shell/modules.ts`. The service worker in `public/sw.js` deliberately caches nothing (stale prices would mislead); offline caching needs a decision first.

- Repository `oliver-prussner/orion` was empty on 2026-12-09. Local folder `C:\Claude\Projects\Orion` contained only an empty `.git`.
- Earlier provisional MVP issue list (26 items) is superseded; reassessment in ROADMAP §3. Nothing was created on GitHub.

- CommSec Holdings CSV format: two preamble lines (account number, timestamp), header `Code,Avail Units,Purchase $,Last $,Change $,Chg %,Profit/Loss $,P/L %,Mkt Value $,Wgt %,Value Chg $`, section rows (`CHESS`, `Issuer Sponsored Holdings`), Subtotal and Total rows. Purchase $ is an average cost per unit. Never commit real account numbers or holdings to the repository; tests use made-up fixtures.
- CommSec trade confirmation emails (checked 2026-12-13, read-only): sender `bounceback@commsec.com.au`, subject pattern `CommSec - Bought <units> units of <CODE>` (sells expected as `Sold`), PDF trade confirmation attached. PDF fields: buy/sell, company, code, trade date, as-at date, confirmation no., order no., units, price, average price, consideration (AUD), brokerage and costs incl. GST, GST, total cost, settlement date. ollie's mailbox holds confirmations from July 2025 onward; earlier trades must come from another source.
- Reconciliation test (2026-12-13): FY2026 EOFY statement + FY2027 confirmation emails reproduce the December 2026 Holdings CSV units for WA1 exactly, which supports the email-import design (D-013).
- CommSec EOFY statement (PDF) holds: portfolio valuation at 30 June, transaction summary per security (date, type, quantity, unit price, trade value, brokerage, GST, confirmation no.), estimated dividends with franking split, interest. It notes that corporate actions, transfers and off-market trades are not included, so those need registry statements or manual entry.
- Full history reconciled (2026-12-13): first trade April 2025; FY2025 statement, FY2026 statement, confirmation emails since July 2025 and the WA8 takeover together reproduce every unit in the December 2026 Holdings CSV.
- WA8 (Warriedar Resources) was acquired by Capricorn Metals (CMM) under a scheme implemented around 25 November 2025 at 1 CMM share per 52.75 WA8 shares; 10,000 WA8 became 190 CMM after rounding. CommSec statements do not show this, so Orion must support scrip-for-scrip takeovers (old holding closed, new parcel created with the cost carried over and the original acquisition date recorded) in the MVP. Source: [scheme implementation report](https://www-web.itiger.com/news/2586241173); confirm the exact date from the registry holding statement.
