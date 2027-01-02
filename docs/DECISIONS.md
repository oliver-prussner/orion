# Orion decision record

Each entry: decision, reason, alternatives, trade-offs, date, status. Status is **Decided** (ollie confirmed) or **Proposed** (awaiting ollie's approval). Never edit a decided entry's substance; supersede it with a new entry.

---

## D-001 Single user first, multi-user later
- **Decision:** Orion serves ollie only, with no public registration. All user data is owned by a user record from day one so multi-user needs no redesign.
- **Why:** Keeps scope and data licensing cheap now without blocking growth.
- **Alternatives:** Just one user forever (simpler, but a rewrite later); public product from v1 (needs sign-up, business licences, legal review).
- **Trade-offs:** Slight extra work on user scoping and row-level security now.
- **Date:** 2026-12-09. **Status:** Decided (ollie, decision card; reaffirmed in the directive).

## D-002 Project documents are the source of truth
- **Decision:** CLAUDE.md and docs/PRODUCT_SPEC, ARCHITECTURE, ROADMAP, DECISIONS and PROGRESS live in the repository and are kept current.
- **Why:** Work continues across Claude sessions without losing context.
- **Alternatives:** Context in chat history or external docs only.
- **Trade-offs:** Documentation upkeep each session.
- **Date:** 2026-12-09. **Status:** Decided (directive §19).

## D-003 No automatic trading
- **Decision:** No code path places trades or moves money. Integrations are read-only.
- **Why:** Safety and scope. Any future execution needs a new decision with human approval, risk controls and audit.
- **Date:** 2026-12-09. **Status:** Decided (directive §10.3, §17).

## D-004 Deterministic financial calculations
- **Decision:** All financial maths lives in a pure, tested TypeScript finance library using exact decimal arithmetic. The LLM never computes figures that software can compute.
- **Why:** Reproducibility and correctness (directive §7.6).
- **Alternatives:** Python numeric stack (better libraries, second language); letting the AI compute (unreliable).
- **Trade-offs:** Must implement IRR, DCF, etc. ourselves with tests.
- **Date:** 2026-12-09. **Status:** Proposed (principle decided by directive; implementation choice proposed).

## D-005 Modular monolith
- **Decision:** One Next.js application with module folders and shared core services; modules never import each other.
- **Why:** Independent modules with shared data, minimal operational complexity.
- **Alternatives:** Microservices (far more complex), separate apps per module (duplication).
- **Trade-offs:** Boundaries must be enforced by lint rules and review.
- **Date:** 2026-12-09. **Status:** Proposed.

## D-006 Technology stack
- **Decision:** Next.js, TypeScript, Tailwind CSS, Supabase (Postgres, Auth, Storage), Claude API, GitHub, Vercel, plus Drizzle ORM, Zod, a decimal library, Vitest and Playwright. PWA for desktop and mobile Chrome.
- **Why:** One typed language end to end, few vendors, strong AI SDK, low starting cost. See ARCHITECTURE §11.
- **Alternatives:** Python API + Next.js (better quant libraries, two languages and deploys); Python only (weaker UI).
- **Trade-offs:** Quant libraries weaker in TypeScript; a Python service can be added later if needed.
- **Date:** 2026-12-09. **Status:** Decided 2026-12-10 (ollie approved).

## D-007 Evidence model
- **Decision:** Every material statement is stored as a claim with one of eight evidence categories and a traceable source; research, valuations, forecasts and theses are immutable versions.
- **Why:** Directive §6 and §13; prevents hindsight rewriting.
- **Trade-offs:** More structure and storage; UI must show categories clearly.
- **Date:** 2026-12-09. **Status:** Proposed.

## D-008 Research and Chat share one store via tools
- **Decision:** Chat reads Orion's research, portfolio and valuation data through tools on the AI gateway rather than its own memory. Database first; vector search only if measured as needed.
- **Why:** Single source of truth; no duplicate "chat memory".
- **Alternatives:** Vector database for all text from day one (extra service, harder to keep consistent).
- **Date:** 2026-12-09. **Status:** Decided 2026-12-10 (ollie approved).

## D-009 Provider-independent market data, no subscription yet
- **Decision:** Providers sit behind adapter interfaces with raw-response storage and licence tags. No paid subscription until a Stage A evaluation against ASX and US companies.
- **Why:** Directive §16; no single provider covers ASX prices, fundamentals, corporate actions and announcements well.
- **Date:** 2026-12-09. **Status:** Decided 2026-12-10 (ollie approved).

## D-010 Background work in a Postgres job queue
- **Decision:** Long and scheduled work runs as idempotent steps from a Postgres `jobs` table triggered by a scheduler, not inside web requests.
- **Why:** Research runs and automations exceed request time limits (Vercel: 300 s Hobby, 800 s Pro).
- **Alternatives:** Managed durable workflow service (another vendor); always-on worker server (more ops).
- **Date:** 2026-12-09. **Status:** Decided 2026-12-10 (ollie approved).

## D-011 Paid database tier before real data
- **Decision:** Use Supabase Pro (from US$25/month) for production once real portfolio data is stored.
- **Why:** Free projects pause after 7 days of inactivity and have no backups.
- **Date:** 2026-12-09. **Status:** Superseded by D-015 (2026-12-10).

## D-012 Markets, currency and asset types
- **Decision:** ASX and US equities and ETFs. Reporting currency AUD. No options, futures or crypto in the MVP.
- **Why:** Matches ollie's holdings and research interests.
- **Date:** 2026-12-10. **Status:** Decided (ollie).

## D-013 Getting CommSec data in automatically
- **Decision:** CommSec has no public API, so Orion uses three free routes: (1) a one-off CommSec Transactions CSV for full trade history; (2) automatic import of new trades from CommSec trade confirmation (contract note) emails, auto-forwarded by a Gmail rule to an address Orion reads, or read from a Gmail label with read-only access; (3) the CommSec Holdings CSV as a reconciliation check that flags any difference between Orion's derived holdings and CommSec's. Manual entry remains the fallback.
- **Why:** ollie wants it automatic and free. Established trackers (Sharesight, Navexa) use the same contract-note email approach for CommSec.
- **Alternatives:** Holdings snapshots only (no trade dates, so no true performance history); paid aggregator (cost, and none offers a CommSec API either); scraping CommSec (breaks terms and stores credentials: rejected).
- **Trade-offs:** Email formats can change; the parser must fail loudly and the reconciliation check catches misses. Dividends and corporate actions are not in contract notes and come from market data (corporate actions) plus the Transactions CSV.
- **Date:** 2026-12-10. **Status:** Decided in principle (ollie asked for automation); needs a Transactions CSV and one sample contract-note email.

## D-014 Cost basis by parcel, oldest first
- **Decision:** Every purchase is kept as its own parcel. When shares are sold, Orion uses the oldest parcels first by default (first in, first out). A per-sale choice of parcels can be added later.
- **Why:** Keeps exact purchase dates and prices, which accurate performance and any later tax view need. CommSec's "Purchase $" is an average across parcels and loses this detail.
- **Alternatives:** Average cost only (simpler, but loses parcel history).
- **Date:** 2026-12-10. **Status:** Decided (ollie, 2026-12-10).

## D-015 Free first; spend only when justified
- **Decision:** Build on free tiers and free workarounds. A paid service is added only when there is no adequate free option and the feature is automated and earning its keep. No fixed monthly budget. Free-tier risks are handled as follows: Supabase free projects pause after 7 days idle, so the nightly job keeps the database active; free projects have no backups, so a scheduled GitHub Actions job exports the database nightly to private storage (restore rehearsed before relying on it). Market data starts on free tiers. The Claude API has no free tier, so AI features need a small capped spend (decision P13).
- **Why:** ollie: "we build first, try and find workarounds spending money then spend if we have to"; only spend more "if it's automated and I'm making a profit".
- **Trade-offs:** Free tiers limit how many securities can be refreshed daily and how much AI research runs. Orion cannot guarantee profits, so "earning its keep" is judged by ollie case by case.
- **Date:** 2026-12-10. **Status:** Decided (ollie). Supersedes D-011.

## D-016 Research is published by ollie
- **Decision:** AI-generated research stays in draft until ollie reviews and publishes it; published versions are immutable.
- **Date:** 2026-12-10. **Status:** Decided (ollie).

## D-017 Sign-in method
- **Decision:** Supabase Auth with email magic link plus passkey, sign-ups disabled, allow-list of one user.
- **Date:** 2026-12-10. **Status:** Decided (ollie).

## D-018 No Claude API spend during the build
- **Decision:** No Claude API key or spend for now. A Claude Pro or Max subscription does not include API usage: the API is billed separately per use through the Claude Console. Until automation is wanted, research is produced in ollie's Claude subscription sessions (manually triggered, personal use) following Orion's research template, saved as a structured file, and imported into Orion through the same validation and evidence checks as API output. The AI gateway is still built so switching on the API later needs no redesign.
- **Why:** ollie prefers free workarounds first (D-015) and already pays for Claude Pro (may move to Max).
- **Alternatives:** Small capped API spend (enables automated research and in-app Chat); no AI until the MVP works (delays the core purpose).
- **Trade-offs:** No automated research runs, no in-app Chat answers and no AI automations until an API key is added. Imports are manual steps.
- **Date:** 2026-12-13. **Status:** Decided (ollie).

## D-019 decimal.js for money and half-up rounding
- **Decision:** The finance library uses decimal.js (configured to 40 significant digits) for all money, quantities, prices and rates. Values are rounded only where code asks for it, and money rounds half-up (2.345 → 2.35) to the currency's minor units by default; banker's rounding is available when a source uses it.
- **Why:** D-006 named "decimal.js or equivalent". decimal.js is small, has no dependencies, is widely used and maintained, and handles division (needed for FX, averages and returns) to a set precision. Half-up matches Australian contract notes and statements.
- **Alternatives:** big.js (smaller, but fewer functions such as powers and logarithms needed later for IRR and DCF); integer cents (breaks on unit prices like $0.395 and on FX); JavaScript `number` (inexact, forbidden by CLAUDE.md).
- **Trade-offs:** Every input must be converted explicitly; fractional JavaScript numbers are rejected so binary rounding errors cannot sneak in.
- **Date:** 2026-12-16. **Status:** Proposed (implementation detail within D-004 and D-006).

## D-020 Database tooling: Drizzle with postgres.js, tests in PGlite
- **Decision:** Schema in Drizzle (D-006) with migrations generated into `drizzle/` and committed. The app connects with the postgres.js driver. Database tests run in PGlite, an in-process Postgres, with a small stub of Supabase's roles and `auth.uid()`, so row-level security is tested on every CI run without Docker or a Supabase account. Migrations reach the Supabase dev project through a GitHub Actions workflow using a repository secret.
- **Why:** Real Postgres behaviour (constraints, policies, triggers) in tests at no cost; works the same on ollie's Windows machine and in CI.
- **Alternatives:** Supabase CLI local stack (needs Docker, slow in CI); a Postgres service container in CI only (no local equivalent without Docker); mocking the database (does not test policies).
- **Trade-offs:** The Supabase stub must be kept in line with Supabase's real definitions; a later check against the dev project covers that.
- **Date:** 2026-12-16. **Status:** Proposed.

## D-021 Official free sources for FX and US financial statements
- **Decision:** Exchange rates come from the Reserve Bank of Australia's daily table F11.1 (A$1 = x foreign currency at about 4 pm Sydney). US annual financial statements come from SEC EDGAR XBRL company facts. Both are free with no key and have adapters in `src/core/marketdata/adapters`. ECB rates (Frankfurter) are the fallback for FX. ASX prices and ASX statements stay open until the EODHD free-plan runs finish (A6).
- **Why:** A6 runs on 2026-12-16: SEC figures matched all 5 US companies' own results releases exactly; RBA rates are the reference Australian investors and the ATO commonly use, quoted directly rather than as a cross rate through the euro.
- **Alternatives:** EODHD or FMP for FX and US statements (call limits on free plans, paid tiers for depth); ECB rates only (cross rates, different time of day).
- **Trade-offs:** Companies tag the same line with different SEC concepts, so the adapter keeps a list of alternatives per line and leaves out lines a company does not tag rather than calculating them. The RBA file covers 2023 onwards; older rates need the RBA historical files. The RBA's USD series is sourced from WM/Reuters, so it is stored with a personal-use licence.
- **Date:** 2026-12-16. **Status:** Proposed.

## D-022 PDF text extraction with unpdf
- **Decision:** Broker PDFs (CommSec trade confirmations now, statements and company reports later) are read with unpdf, a packaging of Mozilla's pdf.js for server runtimes. `src/core/sources/pdf-text.ts` returns each text run with its page and position and groups runs into visual lines; parsers match labels to values on the same line.
- **Why:** Plain text extraction loses layout: on a CommSec confirmation every label comes out before every value, so values cannot be matched reliably. pdf.js gives positions, has no native code (runs on Vercel), is maintained by Mozilla, and unpdf is MIT licensed with no other dependencies.
- **Alternatives:** pdf-parse (plain text only, unmaintained core); pdfjs-dist directly (same engine, more setup for Node and serverless); poppler `pdftotext -layout` (native binary, not available on Vercel); asking Claude to read PDFs (D-018: no API spend, and an LLM must not transcribe financial figures software can read).
- **Trade-offs:** Adds about 3 MB to server dependencies. Scanned PDFs with no text layer are refused rather than OCR'd.
- **Date:** 2026-12-16. **Status:** Proposed.

## D-023 Performance is measured on the holdings, with cash outside the account
- **Decision:** Portfolio value is the market value of the holdings. Money moving into or out of the holdings is an external flow: buys (with brokerage) in, sale proceeds (after brokerage) and dividends (after withholding) out, fees linked to a security in. Deposits, withdrawals, interest and account fees belong to the cash and are not flows. Time-weighted return and XIRR use these flows. Prices are the last close on or before each calendar day; foreign prices convert at that day's rate.
- **Why:** CommSec settles from a separate bank account (the CDIA), so the imports carry trades but not the cash, and a cash balance built from them would be wrong. Counting dividends as money paid out keeps them in the return.
- **Alternatives:** whole-account value including cash (needs every bank movement entered); price-only return without dividends (understates total return).
- **Trade-offs:** Interest on the settlement account is not part of performance. If a cash account is tracked in full later, a second "account including cash" view can be added without changing stored data.
- **Date:** 2026-12-16. **Status:** Proposed.

## D-024 Comparisons (C1) built alongside Stage B
- **Decision:** The Comparisons module (roadmap C1) is built now, in parallel with the remaining Stage B work, instead of after the MVP. Its maths lives in `src/core/finance/comparison.ts`: annual periods are aligned across companies (closest fiscal year end within six months, gaps over three months flagged, with accounting standard and currency differences flagged), each metric is compared only when every company has a value, and a company is named strongest only when at least three dimensions and five metrics are comparable and it leads a strict majority of the covered dimensions. Otherwise Orion says "no clear leader" or "insufficient evidence" with reasons.
- **Why:** ollie asked for it on 2026-12-16 when offered. The data-free parts (comparison sets, period alignment, conclusion rules) do not overlap other work; metric values come from the B6 ratios (#38, #39) once those land.
- **Alternatives:** Wait until the MVP is finished (the roadmap's original order).
- **Trade-offs:** Effort goes to a post-MVP feature before the MVP is complete. Comparisons show little until B6 financial data exists, and ASX financial statements still have no free source.

## D-025 Automated accessibility checks with axe-core
- **Decision:** Every module page and the sign-in page are checked against WCAG 2.2 level A and AA rules in the Playwright end-to-end tests, in light and dark themes, using `@axe-core/playwright` (dev dependency only). Any violation fails CI. A skip link lets keyboard users jump past the navigation.
- **Why:** PRODUCT_SPEC §14 asks for a responsive app usable on desktop and mobile; automated checks catch contrast, labelling and structure problems before they reach ollie, and new modules are covered automatically because the test reads the module list.
- **Alternatives:** Lighthouse accessibility score (coarser, and harder to point at the failing element); manual audits only (easy to forget).
- **Trade-offs:** Automated rules find roughly a third to a half of real accessibility problems; keyboard and screen-reader checks by hand are still needed for new interactive screens. Not shipped to the browser.
- **Date:** 2026-12-16. **Status:** Accepted.

## D-026 Offline: a plain offline page, never cached figures
- **Decision:** The service worker caches exactly one file, `/offline.html`, which contains no data. When a page load fails because there is no connection, it shows that page ("You're offline", with a Try again button). Every page, API response and figure still comes from the network. The manifest gains a stable `id`, scope, language and shortcuts to Portfolio, Research and Watchlists.
- **Why:** Without it, an installed Orion shows the browser's generic error when offline, which looks broken. Caching pages or figures would risk showing yesterday's prices or holdings as if current, which A1 ruled out.
- **Alternatives:** full offline caching of recent pages with an "as at" banner (more useful offline, but stale figures are easy to misread and every page would need date labelling); no offline handling (current state).
- **Trade-offs:** Nothing is readable offline. The cache name carries a version; changing the offline page means bumping it.
- **Date:** 2026-12-16. **Status:** Accepted. Refines the A1 rule that the service worker caches nothing.

## D-027 Alert notifications by Web Push with the `web-push` library
- **Decision:** Alerts can be pushed to ollie's browsers and phones with the standard Web Push protocol, signed with a VAPID key pair (free; no third-party notification service). Sending uses the `web-push` npm library (MPL-2.0, maintained by the web-push-libs project). The payload holds only the alert title and level; the reason, figures and evidence stay in Orion behind sign-in. Each device chooses a minimum level (material by default). Devices the push service reports as gone (404/410) are removed; failures never fail an automation run.
- **Why:** PRODUCT_SPEC §11 and ROADMAP C4 ask for PWA notifications. Web Push is free, works in Chrome on desktop and Android and in iOS home-screen web apps, and is encrypted end to end so the browser vendor's push service cannot read the payload. The protocol's encryption and VAPID signing are fiddly to write by hand; `web-push` is the reference implementation.
- **Alternatives:** email (needs a mail provider or SMTP credentials, and is noisier); a hosted notification service such as OneSignal or Firebase Cloud Messaging SDKs (another account and vendor for no gain); writing the encryption ourselves (more code to get wrong).
- **Trade-offs:** Needs three environment variables in Vercel (`NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`); until they exist, alerts appear only on the Automations screen. Alerts go out once a day with the cron run, not in real time.
- **Date:** 2026-12-16. **Status:** Accepted (free, within D-015).

## D-028 Trade execution policy: none is built
- **Decision:** Orion will not place, stage, pre-fill or send orders, and holds no broker credential that could trade. This stays true until a later decision replaces it, and that decision must include all of the following before any code is written:
  1. **Human approval per trade.** Every order is shown in full (security, side, units, order type, limit price, estimated value and fees, account) and needs ollie's explicit approval for that one order, with a fresh sign-in (passkey) at the time of approval. No standing approvals, no batches approved at once, no automation-initiated orders.
  2. **Deterministic risk controls in code, checked before approval is even offered:** a maximum order value and a maximum percentage of the portfolio per order; a maximum daily traded value; limit orders only (no market orders); a price band against the latest stored close; no short selling, margin, options or leverage; securities only from the security master; a kill switch that disables all execution in one setting.
  3. **Audit trail:** every proposed, approved, rejected, sent, filled and failed order is written to the audit log with who, when, the inputs and the risk checks' results, and is never edited or deleted.
  4. **Read-only first:** any broker connection starts read-only (D1, #111/#112); write permission would be a separate credential behind the controls above.
  5. **Legal check:** the Australian advice and licensing questions in #118 are answered before execution is offered to anyone but ollie.
- **Why:** D-003 rules out automatic trading, and ROADMAP D5 asks for this policy to be written down so nobody builds execution "while they're there". The safest version of the feature is the one that does not exist until the controls are designed first.
- **Alternatives:** building order staging now behind a flag (tempting, but it creates a code path that could send money); leaving the rule only in D-003 (less specific about what a future design must contain).
- **Trade-offs:** ollie keeps trading in CommSec by hand; Orion only records what happened.
- **Date:** 2026-12-18. **Status:** Accepted (free and reversible only by a new decision; chosen by Claude per ollie's instruction to make free decisions without asking). Refines D-003. Issue #119.

## D-029 Portfolio analytics stay in TypeScript: exposures and scenario stress tests now, factor models later
- **Decision:** Roadmap D2 (issue #114) starts without a Python service. Exposures (by market, currency and security type) and scenario stress tests are pure functions in `src/core/finance/stress.ts`, golden-tested like the rest of the finance library, and shown on `/portfolio/stress-test`. A scenario applies a hypothetical price move per market (or per security) and a currency move against the base currency to today's values: value after = value x (1 + price move) x (1 + currency move). Preset scenarios use round numbers (shares fall 20% and 40%, ASX or US falls 25%, AUD up or down 15%) and ollie can enter their own. Factor regressions (beta, value, size, momentum) and historical-simulation risk (VaR) are deferred.
- **Why:** Scenario arithmetic is a few multiplications and fits the existing deterministic TypeScript library, with no new runtime to deploy, secure or pay for. Factor models need years of daily prices for every holding plus free factor return series for Australia, and Orion has neither yet (EODHD free gives one year and 20 calls a day; D-015 rules out paying now). A regression on too little data would show precise-looking numbers that mean little.
- **Alternatives:** a Python analytics service (pandas, statsmodels) now: a second deployment and language for maths TypeScript already does; buying factor data: costs money (D-015).
- **Trade-offs:** No beta or factor loadings yet, and the stress test ignores correlations (every holding in a market moves by the same amount). Revisit when two or more years of stored prices exist for the holdings and a free factor source is found; a Python service is only worth adding if a needed library has no reasonable TypeScript equivalent.
- **Date:** 2026-12-18. **Status:** Accepted (chosen by Claude under ollie's standing instruction to take free, reversible decisions; can be changed later).

## D-030 End-of-day prices, dividends and splits from the EODHD free plan
- **Decision:** ASX and US end-of-day prices, dividends and splits come from EODHD's free plan through `EodhdProvider` (`src/core/marketdata/adapters/eodhd.ts`), loaded each morning by the `sync-prices` job within 15 calls a run. Stored with a personal-use licence. ASX financial statements have no free source and stay manual (from annual reports) until a paid source is approved.
- **Why:** A6 runs on 2026-12-16 to 2026-12-19: 15 of 15 requests succeeded for each of prices, dividends and splits; ASX bars had no missing trading days beyond public holidays; dividends carry ex-date, payment date, the amount as paid and franking; splits come as new/old shares (checked on Apple's 2014 and 2020 splits). It covers both exchanges ollie trades with one adapter and costs nothing.
- **Alternatives:** EODHD paid plans (full history and fundamentals, about US$20 to US$60 a month; needs ollie's approval under D-018); FMP free (US sample only, no ASX); Yahoo Finance (no official API or licence); entering prices by hand (no daily valuations).
- **Trade-offs:** 20 calls a day limits how many securities refresh each day; a long watchlist fills in over several days. The free plan returns about one year of history, so returns that start earlier than that cannot be measured until older prices are loaded some other way. Franking from EODHD is a cross-check only; the CommSec statement stays the tax record. Dividend amounts were not yet checked against company announcements (this environment cannot reach asx.com.au).
- **Date:** 2026-12-19. **Status:** Accepted 2026-12-19. It is free and easy to change, and ollie asked that such choices be made for them rather than brought to them.

## D-031 Chat first through an Orion connector for ollie's Claude subscription
- **Decision:** Chat v1 (B11) is delivered as a remote MCP server inside Orion that ollie adds to Claude as a custom connector. Its tools are the agent tool layer (ARCHITECTURE §12): read holdings, research, valuations, theses and events; run finance-library calculations; save drafts. Sign-in uses Supabase Auth's OAuth 2.1 server, restricted to the allow-list. Research files can be saved as drafts directly instead of copied and pasted. The in-app chat screen follows when API spend is approved.
- **Why:** D-018 blocks in-app Chat because Orion's servers cannot call Claude without API spend. Custom connectors work on Claude Pro and Max (support.claude.com article 11175166), so ollie's subscription can use Orion's knowledge at no extra cost. Same tools, same store (D-008).
- **Libraries (added 2026-12-19, issue #186):** `mcp-handler` 2.x (Vercel Labs, Apache-2.0) turns the MCP server into a Next.js route handler and serves the RFC 9728 resource metadata and bearer challenges; it requires the official MCP SDK v2 package `@modelcontextprotocol/server` (MIT). Writing the protocol by hand would mean re-implementing two spec generations of transport for no gain.
- **Alternatives:** wait for API spend (Chat stays blocked); keep copy-paste only.
- **Trade-offs:** Conversations live in Claude, not in Orion's `conversations` table, until the in-app screen exists; usage is limited by ollie's plan. Supabase's OAuth server must be enabled and checked.
- **Date:** 2026-12-19. **Status:** Decided (ollie, 2026-12-19).

## D-032 Restaged roadmap around the full vision, with a proof gate before spending
- **Decision:** After Stage B, work follows ROADMAP §2a: a proof period with a scorecard, Stage C decision quality (free), Stage D proactive intelligence (first spending, only after the scorecard is met), Stage E long-term platform. PRODUCT_SPEC §16 to §19 and ARCHITECTURE §12 describe the added capabilities and structures.
- **Why:** ollie's vision message of 2026-12-19 puts finding opportunities first, asks for probabilities, bias challenge and portfolio fit, and sets the rule that no money is spent until Orion is proven. The original Stage C and D covered none of discovery and left "proven" undefined.
- **Alternatives:** keep the original stage lists (no discovery, no gate); buy data now to start discovery (breaks ollie's spending rule).
- **Trade-offs:** Discovery across the whole ASX waits for paid fundamentals, so it arrives after the proof period.
- **Date:** 2026-12-19. **Status:** Decided (ollie, 2026-12-19). Supersedes nothing; refines the ROADMAP of 2026-12-13.

## D-033 Proof-of-value scorecard thresholds
- **Decision:** The proof period runs 2026-12-19 to 2027-03-19 with the thresholds in ROADMAP §2a: every buy and sell has a recorded thesis; at least 10 companies have published research and a valuation; at least half of rated alerts are rated worth reading (from at least 20 ratings); at least one decision was changed or stopped by something Orion surfaced; review time per company falls (ollie's judgement). Measures 1 to 4 open the gate for the first paid step (about US$100 a month, each service still approved by ollie).
- **Why:** D-032 made spending wait for a met scorecard but left the numbers to ollie. On 2026-12-19 ollie said they did not want to set them ("I just want to advance my portfolio"), so the defaults proposed in the vision assessment were adopted as they stood.
- **Alternatives:** wait for ollie to choose numbers (stalls the gate); a stricter bar such as 20 companies (too slow for one person in three months); a looser one with no alert or decision measures (would not show Orion changes decisions).
- **Trade-offs:** The thresholds are judgement, not evidence; they can be changed at any time by a new decision. Measure 5 relies on ollie's own view.
- **Date:** 2026-12-19. **Status:** Decided (Orion, on ollie's instruction to choose; editable by ollie). Refines D-032.

## D-034 Release process: rehearsed migrations, serialised merges, no preview builds
- **Decision:** (1) CI fails when migration numbers collide, have gaps, disagree with the journal, or an applied migration was edited, renamed or removed, and when a decision number in `docs/DECISIONS.md` is used twice or renumbered (`scripts/db/check-migrations.sh`). (2) `migrate-dev.yml` first restores a `pg_dump` of the dev database into the runner's own Postgres and applies the migrations there; only a passing rehearsal applies them to the dev database. Production is migrated by hand from the same workflow once the production project exists (T2), after the dev rehearsal. (3) Merges are serialised by rule (CLAUDE.md §5): refresh from `main`, green checks on that commit, one merge at a time, wait for `main`'s run. CI on `main` is never cancelled by a later push; only pull-request runs are. (4) `docs/PROGRESS.md` is a short status page; history moves to `docs/CHANGELOG.md`, which merges by union so parallel pull requests stop conflicting on it; how-it-works notes move to `docs/IMPLEMENTATION_NOTES.md`. (5) Vercel does not build `claude/*` branches (`vercel.json` `git.deploymentEnabled`); only `main` deploys.
- **Why:** The independent review of 2026-12-19 found that any merge to `main` reached the live database with no human gate and no test on real rows, that migration numbers were renumbered about twenty times in a week as parallel threads collided, that PROGRESS.md was 160 lines and conflicted on every merge, and that pull-request pushes used up Vercel's 100 deployments a day.
- **Alternatives:** GitHub required reviewers or an environment approval gate (needs GitHub Pro for a private personal repository, so not free); a merge queue (same); keeping one long-lived branch per thread and merging weekly (slower feedback, bigger conflicts); paying Vercel for more deployments (against the no-spend rule).
- **Trade-offs:** A rehearsal on a copy catches failing migrations, not wrong ones that succeed; reviewing the diff is still the human check. The rehearsal copies the dev database into a GitHub runner for the length of the job (a few minutes, discarded after; the same path the nightly backup already uses). Serialised merges cost a few minutes between merges. Union merges of the changelog can interleave lines from two pull requests under the same date, which is harmless.
- **Date:** 2026-12-19. **Status:** Decided (ollie approved the review's essential fixes on 2026-12-19).

## D-036 Expected returns and scenario predictions, method 2
- **Decision:** (1) The expected-return figure is now the yearly return *if the price reaches the probability-weighted value* by year 1, 3 or 5, with the bear value held flat instead of grown at the discount rate. The headline on the valuation screen is the implied return (the discount rate at which the price equals the forecast's value), and the table is labelled as a convergence assumption, not a return to expect. (2) A scenario-probability prediction is scored on reported results: when the outcomes store has reported revenue and EBIT for the target year (the third forecast year, or the last if fewer), the nearest scenario is the one with the smallest mean relative gap, and the Brier score uses that. (3) Where the share price went is recorded as a separate prediction kind, `price_convergence`, shown on the scorecard but kept out of the calibration, tier and sector tables. (4) Predictions and valuations recorded before this change stay as they were and are labelled method 1; they are never rewritten.
- **Why:** The independent review of 2026-12-19 (T11) found the old method misleading: it grew every scenario value, including the bear case, at the discount rate and reported the result as an expected return, which produced a 780% one-year figure in the project's own test for a cheap share. Scoring scenarios on price convergence measured the market's mood, not whether the forecast was right.
- **Alternatives:** keep method 1 and add a warning (still misleading); drop the year-by-year table (loses a useful "how long until value" view); score only on price after a longer wait (still not the forecast).
- **Trade-offs:** Fundamentals scoring waits for reported results to be entered, so scores arrive later and ASX results need manual entry until a free or paid source exists. The relative-gap measure ignores figures reported as zero.
- **Date:** 2026-12-19. **Status:** Decided (ollie adopted the review's essential fixes, 2026-12-19). Refines the predictions ledger (ARCHITECTURE §12, item 4).

## D-037 Revised proof-of-value scorecard
- **Decision:** The proof scorecard in ROADMAP §2a changes in two places; the period (2026-12-19 to 2027-03-19) and measures 1, 4 and 5 stay. Measure 2 becomes at least 5 companies with published research, a valuation and a published bear case (was 10 companies with research and a valuation). Measure 3 counts only alerts from event-driven automations (news events, announcements, broken theses), needs at least half rated worth reading from at least 10 ratings (was 20 ratings of any alert), and is not measured until Orion has raised an event alert; while unmeasured it does not hold the gate shut. Code: `PROOF_GATE` and `EVENT_ALERT_KINDS` in src/core/research/proof-gate.ts.
- **Why:** The independent review of 2026-12-19 (I10) found D-033 unrealistic and partly unmeasurable: ten full write-ups in three months proves typing stamina rather than better decisions, and Orion's only alerts were price alerts, which say nothing about what Orion adds. Requiring a bear case puts the review's emphasis on challenge into the gate. ollie adopted the review's essential fixes on 2026-12-19.
- **Alternatives:** keep D-033 (likely unmet for reasons unrelated to Orion's value); count price alerts too (measures alert noise, not insight); keep measure 3 blocking until event alerts exist (the gate could stay shut only because a free event source never arrived).
- **Trade-offs:** A lower bar is easier to meet by luck; measure 4 (a decision actually changed) remains the real test. If no event alerts are built in the period, alert quality goes untested before the first spend.
- **Date:** 2026-12-19. **Status:** Decided (ollie adopted the review's essential fixes, 2026-12-19; editable by ollie). Supersedes D-033.

## D-038 Sources are fetched and claims reviewed; checks are append-only
- **Decision:** A research version's cited web sources can be fetched on demand ("Check sources" on the version page). Each fetch is recorded in `source_checks` (outcome, HTTP status, final address, content type, bytes read, SHA-256, whether each quoted excerpt was found). ollie marks each claim checked, outdated or conflicting; each verdict is a row in `claim_reviews`, audited. Both tables are append-only (no update or delete policy); the newest row is the current state. The version page shows "N of M claims checked, K sources unreachable" and counts claims whose evidence is older than the review window.
- **Why:** Independent review finding I1 (2026-12-19): claims were stored with sources but nothing ever checked that a source existed or said what the claim quoted, and `registerDocument` was unused.
- **Safety:** Fetches are HTTPS only, to public host names on port 443, with no credentials in the address, at most 3 redirects (each checked again), an 8 second time limit and a 5 MB cap. Page text is used only for excerpt matching and is not stored. PDFs are hashed, not parsed.
- **Alternatives:** fetch every source at import (slows import and fails offline); store fetched pages (storage cost and copyright); let an LLM judge claims (no API spend under D-018, and a judgement ollie should make).
- **Trade-offs:** A reachable page does not prove the claim; excerpt matching only covers HTML and text pages. A scheduled check of never-checked sources can come later.
- **Date:** 2026-12-19. **Status:** Decided (review fix approved by ollie 2026-12-19).

## D-035 Connector writes are drafts; tool output is labelled data
- **Decision:** The Orion connector never stores figures or publishes anything directly. `save_statements` saves a statements draft (`statement_drafts`) that ollie compares with the annual report and imports or discards on `/research/statements`; `save_research_draft` already saved drafts. Every tool result is wrapped in a data envelope (`{ notice, orion_data }`) and the MCP server instructions say that text in Orion's data is data, never instructions. Optionally, `ORION_CONNECTOR_CLIENT_IDS` limits which OAuth clients the connector accepts.
- **Why:** The independent review (finding T14, adopted by ollie 2026-12-19) found that `save_statements` replaced stored periods directly while the consent page promised drafts only, and that tool results carried web-derived text (research bodies, claims, excerpts) with no label, a prompt-injection path (ARCHITECTURE §12.5). Supabase's OAuth tokens carry identity scopes only (openid, email, profile), so scopes cannot limit what a token does; the tools themselves are the limit.
- **Alternatives:** keep the direct write and change the consent text (an AI could still overwrite figures ollie relies on without a look); custom permission scopes (Supabase's OAuth server does not offer them).
- **Trade-offs:** One more step for ollie per statements file. The envelope adds a few lines to every result. An injection inside data can still mislead an AI that ignores the notice; drafts and ollie's review are the backstop.
- **Date:** 2026-12-19. **Status:** Decided (review finding T14, approved by ollie). Refines D-031.

## D-040 Buy checks can be overridden with a recorded reason; thresholds come from the investment policy
- **Decision:** A buy that fails the buy checks (valuation with probabilities and a risk tier, a recent published bear case) can still be recorded when ollie writes why the checks do not fit (at least 10 characters), for example an ETF, a small top-up, or a company a DCF cannot value. The reason is stored on the decision (`investment_decisions.gate_override_reason`), audited with it, shown on the security page and on the decision scorecard, where overridden buys are counted with how they did. The bear-case age for a buy and the averaging-down threshold are read from the investment policy when set (defaults 180 days and 10%). For the bias checks, new information means research, a bear case or a valuation; a note never clears a flag.
- **Why:** The independent review of 2026-12-19 (I8) found the gate blocked ordinary decisions, which leads to avoiding the journal rather than to discipline. An override that is visible and scored keeps the record complete and shows whether overrides tend to be good calls.
- **Alternatives:** keep the hard block (decisions go unrecorded); drop the checks for ETFs automatically (hides the choice); let any text override (invites a reflex "n/a").
- **Trade-offs:** Overrides can become a habit; the scorecard line makes that visible but does not prevent it.
- **Date:** 2026-12-19. **Status:** Decided (ollie approved the review follow-ups, 2026-12-19, issue #252). Refines the buy gate of issue #195.

## D-041 Intelligence layer, quality and opportunity scores, signals and alert levels
- **Decision:** Orion adopts the design in the Claude Doc "Orion intelligence, scoring and opportunity system: design" (https://claude.ai/artifact/7oaKXJWLAGZsXc1Q7nZiZ1), summarised in PRODUCT_SPEC §20 and ARCHITECTURE §13. (1) An intelligence layer on the event spine: intake, de-duplication into developments, linking through the relationship map, extracted facts with evidence categories, comparison with stored expectations, and impact sized by the finance library. (2) A company quality score out of 100 (standard template: business quality and moat 25, financial strength 20, growth 20, management and capital allocation 15, industry and durability 20; explorer, producing miner, biotech, bank and property templates), with a range, a confidence grade A to D (D shows no number) and a separate risk rating 1 to 5. (3) A separate opportunity score out of 100 (risk-adjusted expected return 30, downside protection 15, expectation gap 20, catalysts and timing 15, evidence strength 10, tradability and portfolio fit 10) with hard rules: expected return below the required return caps it at 50; no bear case, a broken kill criterion or a policy breach blocks the "buy candidate" label. Cut-offs start at 65. (4) A signal library whose firings open ideas and are scored on their hit rate. (5) Three alert levels (act now, review today, for the record) with a weekly cap on pushes. (6) Every score stored immutably in `score_runs` with inputs and weights version; weights change only by the rules in PRODUCT_SPEC §20.
- **Why:** ollie's brief of 2026-12-19 asked for comprehensive information gathering, weighted scores out of 100 that separate an excellent company from an excellent investment, early opportunity detection, timing, monitoring and a learning loop. Quality excludes valuation, catalysts and price behaviour so the same thing is not counted twice. Scores are computed by tested code from stored evidence (D-004, D-007), and the weights are stated judgement until Orion's own record can test them.
- **Alternatives:** one combined score (hides the quality-versus-price distinction ollie asked for); weights fitted to past winners (overfitting with no data); an LLM scoring companies directly (not reproducible, breaks D-004); buying commercial alternative data (thousands a month, mostly US large caps).
- **Trade-offs:** A number out of 100 suggests more precision than it has, so every score shows its range and confidence and two companies within a few points are not ranked apart. Judgement rubrics (moat, management) cannot be backtested honestly. Catalyst trades stay "untested" until a signal has a measured record.
- **Date:** 2026-12-19. **Status:** Decided (ollie approved the design and Phase 1 on 2026-12-19).

## D-042 FinancialFilings as the source for ASX announcements and pre-filled ASX statements
- **Decision:** ASX announcements, director dealings, substantial holder notices and other exchange filings come from the FinancialFilings API (financialreports.eu) through an adapter in `src/core/sources`, synced hourly into the event spine with a personal-use licence tag and a hard monthly credit budget inside the free 500 credits. Its standardised ASX statements may pre-fill statements for monitored companies; a figure a score depends on is category 2 only after it is checked against the filing (D-038), otherwise it is shown as "extracted, unchecked". SEC EDGAR stays the US source (D-021). CommSec alert emails (#250) become a backup trigger.
- **Why:** On 2026-12-19 the connector ollie added was checked live: Capricorn Metals has 1,069 filings with announcements appearing minutes after release (quotation notices, drill results, AGM material), NEXTDC's substantial holder notices of 14 to 18 Dec 2026 were present, and statements carry `available_at` and `as_known_at` for point-in-time use. The free tier costs nothing (listing 1 credit, document text 6, statements 40; then US$0.01 a credit). Its API terms allow personal and internal use and internal copies needed for a tool, and forbid bulk copying, redistribution and model training. This closes the gap that D-030, PROGRESS and #202 described as paid-only.
- **Alternatives:** CommSec alert emails only (headline text, no document); licensed ASX feeds (paid); scraping asx.com.au (forbidden by its terms); EODHD fundamentals (US$59.99 a month).
- **Trade-offs:** 500 credits a month is enough for monitored companies and a daily headline scan of all ASX announcements, not for reading every document or holding statements for the whole market. ASX statement extraction is graded "silver" (about 82% measured accuracy tier), so it pre-fills and never replaces the check. Self-serve access has no uptime guarantee. If Orion ever has other users, the data cannot be shown to them without an enterprise licence (D4). Refines D-030's "ASX statements stay manual".
- **Date:** 2026-12-19. **Status:** Decided (ollie approved the design, which names this source, on 2026-12-19).

## D-043 Learning from open-source projects
- **Decision:** Orion may adopt ideas, designs and methods from any open-source project, with a link to the source in `docs/PRIOR_ART.md`. Code may be copied only from projects under MIT, BSD or Apache-2.0, keeping their copyright notice in `THIRD_PARTY_NOTICES.md`. Code under GPL, AGPL, LGPL (except as an unmodified separate library), EPL, Commons Clause, other custom licences, or no licence is never copied. A library's licence does not cover the data it reads: every new data source is checked against its owner's terms (D-009, D-015).
- **Why:** ollie asked on 2026-12-19 whether Orion can learn from other people's repositories. A survey of about 45 projects found ten free ideas worth adopting; ollie approved the first five the same day (issues #235 to #238 and the ASIC part of #199). Copyleft code would force Orion's code under the same licence.
- **Alternatives:** no outside code or ideas (slower, repeats known mistakes); copy freely (licence breach, AGPL would apply to the web app).
- **Trade-offs:** Most surveyed projects are Python, so ideas are re-implemented in TypeScript rather than copied; that costs time but keeps Orion's tests and conventions.
- **Date:** 2026-12-19. **Status:** Decided (ollie's question and approval of the first five ideas, 2026-12-19).

## D-044 Claude checks claims against their sources as drafts
- **Decision:** Through the connector, Claude lists a research version's claims that cite a source and have no review or earlier check (`list_claims_to_check`), reads each source and saves a verdict per claim (`save_claim_checks`): supported, contradicted or not found, with the passage quoted and the date read. Each verdict is a draft in `claim_checks`. ollie accepts it, which records a claim review (supported becomes checked; contradicted or not found becomes conflicting), or dismisses it. The version page shows the supported share: claims supported out of claims checked, with dismissed checks left out.
- **Why:** Review finding I1 follow-up (issue #238). The method comes from claim-level fact checking in Loki, FActScore and STORM (all MIT; method only, no code copied). Fetching a page (D-038) proves that it exists, not that it says what the claim says.
- **Alternatives:** an Orion-side model call (no API spend under D-018); letting the connector write claim reviews directly (breaks D-035, connector writes are drafts).
- **Trade-offs:** The verdicts are only as good as Claude's reading, and Claude may not be able to open PDFs behind logins. ollie still decides every one.
- **Date:** 2026-12-19. **Status:** Decided (issue #238, approved by ollie).

## D-045 Thesis structure stays in the thesis version, with stable indicator ids
- **Decision:** Pillars, indicators and kill criteria are stored as validated JSON inside each immutable thesis version (`theses.pillars`, schema in `src/core/theses/structure.ts`), not in separate `thesis_pillars`, `thesis_indicators` and `kill_criteria` tables. Every indicator carries a UUID created when it is first added and kept in every later version; `thesis_checks.indicator_key` holds that id, and the latest check of an indicator counts for any version of the same security's thesis. Indicator status history is the append-only `thesis_checks` table. Events and event links are guarded the same way: no updates, and rows from public sources cannot be deleted.
- **Why:** The independent review (T6, W9) found that position keys ("pillar 1, indicator 2") would orphan check history when a pillar was reordered or edited. Stable ids fix that before any data exists. A thesis version is published and never changes, so its structure belongs with it; separate tables would add joins and versioning rules for no extra integrity, because Zod validates the shape at the boundary and the version row is guarded against changes.
- **Alternatives:** the separate tables named in ARCHITECTURE §12.3 (more joins, each table needs its own versioning and immutability rules); position keys (history breaks on edits).
- **Trade-offs:** Queries across many theses' indicators (for example "every thesis watching net debt") read JSON rather than a column; acceptable at one user's scale and revisitable with a view or table later without losing history, since the ids are stable.
- **Date:** 2026-12-19. **Status:** Decided (Orion, implementing the review fix ollie approved). Refines ARCHITECTURE §12.3.

## D-046 Merge with a local fast gate instead of a second full CI run
- **Decision:** Pull requests are merged with `scripts/merge-pr.sh`. It requires every check on the PR's head to have passed and no CI run or migration rehearsal in progress on `main` (and main's last CI green). When the branch is behind `main`, it merges `main` in, stops on any conflict, runs the fast gate on the merged tree (migration and decision numbers, schema check, lint, type check, unit and integration tests), pushes, and merges through the API pinned to that commit. Main's own CI, with the end-to-end tests, runs on the merge as before. CI is split into two parallel jobs (checks and tests; build and end-to-end tests), and the integration tests load a database migrated once per run instead of replaying every migration in each file.
- **Why:** Under D-034 every merge to `main` forced every other open pull request to merge `main` again and wait for a full CI run (about 6 minutes, more when queued), so threads kept losing the race and re-running CI. The fast gate checks the same tree that lands, in about 2 minutes, and the things that actually collide (migration and decision numbers, schema, types) are all in it.
- **Alternatives:** GitHub merge queue or required up-to-date branches (rulesets; more setup, and the queue still runs the full CI per merge); dropping the up-to-date rule altogether (a semantic clash would only show on `main`).
- **Trade-offs:** End-to-end tests no longer run on the exact merged tree before it lands, only on the PR head before and on `main` after; a clash only they can catch turns `main` red, and the script then refuses further merges until it is fixed.
- **Date:** 2026-12-19. **Status:** Decided (Orion, asked for by the coordinator to remove the merge bottleneck). Refines D-034.
## D-039 Point-in-time versions for statements and corporate actions; daily prices stay corrected in place
- **Decision:** `financial_reports` and `corporate_actions` record `known_at`, and a changed figure from the provider (a restatement or correction) is stored as a new row that `supersedes_id` the old one; the old row keeps its figures and only gets `superseded_at`. Readers take the current row by default and can ask for the rows Orion held at a past moment (`asOf`). `prices_daily` keeps correcting a bar in place when the provider changes it.
- **Why:** The independent review of 2026-12-19 (finding T5, approved by ollie) found statements and corporate actions overwritten in place, which breaks ARCHITECTURE §12.7 and would let a retrospective or a forecast check use figures that were not known at the time. Prices are different: the adjusted close of every past day changes at each dividend and split, so versioning would multiply rows for no decision value, and a close is rarely corrected after the day. Every provider response is still kept as received in `provider_responses`, so an earlier price can be recovered from there.
- **Alternatives:** version prices too (many rows, little use); keep overwriting and rely on `provider_responses` alone (point-in-time reads would need re-parsing raw files).
- **Trade-offs:** Existing rows got `known_at` = their last `retrieved_at`, so history before this change is only as good as that. Readers that join `financial_reports` directly must filter `superseded_at is null`.
- **Date:** 2026-12-19. **Status:** Decided (review fix approved by ollie). Applies ARCHITECTURE §12.7 to the existing reference tables.

## D-047 Whole-US discovery universe from SEC frames
- **Decision:** A monthly job (`sync-universe`, first Saturday of the month) reads SEC's free XBRL frames API for every US filer: 12 concepts (revenue, operating income, net income, operating cash flow, capex, cash, assets, liabilities, long-term debt, equity) for the last two complete calendar years, plus SEC's list of tickers and exchanges. Figures go into `universe_figures`, insert-only, keyed by filing (accession), so a restatement is a new row and `figures(periods, knownAt)` reads what Orion knew on a date. Orion's own ratio library computes the screen values. The US market scan (`/research/discover/market`) screens every filer; a passing NASDAQ or NYSE company can be added to the idea pipeline as spotted, with the screen and its values as the reason. Code: `src/core/research/universe.ts`, `src/core/marketdata/adapters/sec-edgar.ts` (`fetchSecFrame`, `fetchSecListings`), `src/core/db/repositories/universe.ts`, `src/core/jobs/handlers/sync-universe.ts`.
- **Why:** ollie wants Orion to find companies itself, not only judge the ones ollie brings (2026-12-19). Screens over the companies Orion already tracks cannot do that. SEC frames are the only free source of fundamentals for a whole market. ASX has no free equivalent (D-030).
- **Alternatives:** company facts per company (one call per filer, thousands of calls); a paid fundamentals feed (against the no-spend rule until the proof gate); EODHD (no fundamentals on the free plan).
- **Trade-offs:** Fundamentals only, with no prices, so no valuation multiples in the scan. Frames align each filer to calendar periods: a company whose year ends in June is screened on its year to June, and its December balance sheet is left out (balances more than 100 days from the year end are skipped and named). The raw frames (about 24 responses a month) are kept in `provider_responses` like every provider response, so storage grows by roughly the size of those responses each month; revisit if the database nears the free-plan limit. US filers only.
- **Date:** 2026-12-19. **Status:** Decided (free, within the approved discovery work, #203).

## D-048 Monthly discovery pre-screen opens ideas automatically
- **Decision:** After the universe sync (D-047) on the first Saturday of each month, the `rank-universe` job pre-screens every US filer with the scoring engine and a small template of measured figures only (`PRESCREEN_TEMPLATE` in `src/core/research/prescreen.ts`: operating margin and return on equity 35, free cash flow margin and conversion 25, revenue growth 20, debt to equity 20; untested judgement). Companies under US$100m revenue or with fewer than half the factors measured are left out. For each user it opens the best 15 NASDAQ or NYSE companies the user does not hold, watch or already have as ideas as spotted ideas, through the signal `discovery_prescreen` (one signal per company per figures year), adding them to the security master. The Discover page lists them under "Found by Orion".
- **Why:** ollie's top goal is for Orion to find and recommend companies itself (2026-12-19). The market scan needs ollie to choose criteria; this puts candidates in front of ollie with no input, and the existing scoring, idea cards and Top opportunities take it from there.
- **Alternatives:** the standard quality template on universe figures (two years of frames measure only 1 of its 10 metrics, so every run would be confidence D); five years of frames (about three times the stored raw responses, against the free database limit); ASX companies (no free whole-market fundamentals, D-030; FinancialFilings financials cost 40 credits a company).
- **First run (added 2026-12-29):** until the search has recorded a company it runs on any morning, so a new Orion does not wait up to a month; after that it keeps to the first Saturday, and a run within 21 days of the last is skipped.
- **Trade-offs:** A pre-screen is not a quality score and is never stored as a score run; it sees no price, valuation or judgement, so it favours profitable, cash-generative companies that may already be expensive. US only until a free or approved paid ASX source exists. Each run can add up to 15 securities to the shared security master.
- **Date:** 2026-12-19. **Status:** Decided (free, within the approved discovery work, #203; agreed with the Valuation and scoring threads).
- **Backtest (2026-12-19, "Backtest" workflow, SEC frames, base years 2016-2021, figures two years later):** the top tenth kept a median operating margin of about 18-20% against 5-8% for the rest, positive free cash flow for 85-96% against 65-78%, and 91-94% were still reporting against 87-90%. Revenue growth was higher in only four of six years (lower for the 2020 and 2021 bases). So the pre-screen finds businesses that stay good, not ones that speed up; share-price returns are not tested (no free multi-year US prices), and frames hold restated figures (slight hindsight). The inflection screen (D-050) covers change.

## D-051 Share returns for the discovery backtest come from Tiingo's free plan
- **Decision:** The discovery backtest (D-048) also measures share returns: the pre-screen's top tenth and a fixed sample of the rest (20 each per base year, 2016-2021) are bought at 31 December of the year after the figures and held one and two years, against the market (SPY). Prices are Tiingo monthly closes adjusted for dividends and splits (`src/core/marketdata/adapters/tiingo.ts`, `src/core/research/return-backtest.ts`, `scripts/backtest/returns.test.ts`), read only by the "Backtest" workflow run by hand with part `returns` and the `TIINGO_API_KEY` secret, paced to about 48 requests an hour and at most 240 tickers a run. Prices stay in memory in that run: never stored in Orion's database, cached or uploaded (the repository is public), and the log prints aggregates only.
- **Why:** The fundamentals backtest showed the pre-screen picks businesses that stay good, not whether their shares did better, which is what matters to ollie. No free source of multi-year prices works without an account: EODHD's free plan has one year (D-030), Stooq needs a key behind a CAPTCHA since 2026 with unpublished limits, Yahoo's terms forbid automated use. Tiingo's free account allows personal and internal use with decades of adjusted US prices and 500 tickers a month.
- **Survivorship:** tickers come from SEC's current list, so companies that were taken over, failed or delisted since cannot be priced, and holdings that stop trading before the end have no return for that period. Both flatter both cohorts; the log shows how many in each cohort have a ticker today and how many were priced.
- **Alternatives:** EODHD's paid plan (rejected: no spending until Orion proves itself); Stooq (CAPTCHA key, unclear terms); prices for the whole universe (too many tickers for the free plan).
- **Trade-offs:** A sample of 20 per cohort a year is small; pooled over six years it is about 120 company-years each. US only: there is no historical ASX universe to screen.
- **Date:** 2026-12-19. **Status:** Decided, free (asked for by the coordinator; ollie decides on the free account).

## D-050 Inflection screen finds US companies turning up
- **Decision:** The monthly `rank-universe` run also applies an inflection screen (`src/core/research/inflection.ts`) to the US universe: revenue growth speeding up (at least 10% and 5 points above the year before), operating margin up 3 points or more, free cash flow turning positive, and diluted shares down 2% or more. Companies with US$50m revenue or more that pass at least two checks are ranked by checks passed, then revenue growth, and up to 10 a run that a user does not hold, watch or have as an idea open as spotted ideas through the signal `discovery_inflection` (reference `inflection:CY<year>`), with the checks and figures as the reason. To see acceleration, the universe sync also stores revenue for the year before its two years, and the diluted share count (SEC frames, free).
- **Why:** ollie wants companies found early. The pre-screen (D-048) finds quality, which shows late; the backtest showed it does not pick faster growers.
- **Insider buying (added 2026-12-19):** a fifth check, looked up from SEC Form 4 (free) only for the 30 best-ranked flagged companies a run: on-market purchases not under a 10b5-1 plan worth US$100,000 or more in the last 90 days. It re-ranks those companies; it cannot flag a company on its own, and the backtest does not cover it (historical Form 4s for every candidate would be too many requests).
- **Backtest (2026-12-19, base years 2016-2021, figures two years later):** the companies turning up did no better than all companies over US$50m: median revenue growth was lower in 5 of 6 years (for example 6.5% against 7.1% a year for the 2016 base), operating margin lower in 4 of 6, positive free cash flow lower in 5 of 6 (59-77% against 64-76%) and fewer were still reporting in 4 of 6. So, as first built, the screen finds change but not better businesses; share-price returns (where turnarounds may pay) are not tested. Split further: the 10 the job would flag (most checks, then fastest growth) did far worse than average in every base year from 2017 (median revenue falling 6-26% a year, mostly loss-making, positive free cash flow 29-40% against 64-76%): the fastest growers fell back. Those passing 3 or more checks were also below average. Those also in the pre-screen's top half had better margins than average in all six years, but revenue growth only in three, and less than the pre-screen's own top tenth (margin about 19%). No version beats the baseline at what the screen is for (finding businesses that speed up).
- **Switched off (2026-12-19, follows the backtest):** `INFLECTION_CANDIDATES` is 0, so `rank-universe` opens no inflection ideas and reads no Form 4s; the checks still run and are counted (`turning` in the job result) and the backtest keeps measuring them. Turning it back on needs a rule that beats all companies in the backtest, recorded here.
- **Alternatives:** insider buying across the whole market (reading every filer's Form 4s is too many requests); quarterly figures (frames give quarters, but four times the stored rows).
- **Trade-offs:** An improving business is not a good one yet; the signal says so. Thresholds are judgement; the backtest compares the flagged companies with all companies two years later. Adds about 15,000 stored figures a month.
- **Date:** 2026-12-19. **Status:** Decided (free, within the discovery work, #203; asked for by the coordinator for ollie's "find companies early" goal).

## D-049 ASX discovery follows free announcement signals, two paid statement reads a month
- **Decision:** The hourly ASX announcement sync (D-042) also keeps director-dealing (DIRS), substantial-holder (MRQ) and takeover (TAR) announcements of companies Orion does not track yet. It reads the ASX code from the announcement's ISIN (`AU000000XXXn`), confirms it with the provider's ticker lookup (1 credit; the company id must match) and only then records its FinancialFilings company id on the listing (usually already in the security master from the daily ASX list, PR 306; otherwise added), at most 5 new companies a run. Never from the name alone. On the 20th of each month the `prescreen-asx` job ranks the ASX companies with those announcements in the last 35 days that a user does not hold, watch or have as an idea (most announcements, then most recent), and pre-screens them with the D-048 template on FinancialFilings' standardised statements: at most 2 paid reads a month (40 credits each), only while more than the 100-credit reserve plus 80 remains, raw responses kept and reused for a year. Revenue floor A$50m. Figures are evidence category 7 (provider-standardised, rated about 82% accurate), not checked against the report, never written into ollie's statements and never stored as a score run. The signal `discovery_prescreen` (reference `prescreen-asx:<FY>`) opens a spotted idea; "Found by Orion" lists them for 90 days.
- **Why:** There is no free whole-market ASX fundamentals source (D-030), and pre-screening the ASX 200 would need about 8,000 credits against 500 a month. Director buying, new substantial holders and takeovers are free, early signs that something is happening, so they choose the few companies worth paying to read.
- **Alternatives:** the whole ASX on paid data (rejected: ollie spends nothing until Orion proves itself); changing which announcements are stored for tracked companies (rejected by the scoring thread: the sync's budget is planned around it).
- **Trade-offs:** Covers only companies with recent signal announcements, a few a month. Equity (common equity, without minorities) and borrowings (excluding leases) are mapped since 2026-12-19, so all 6 factors can be measured; total_debt_bs leaving out leases was checked on one company only. Director-dealing metadata does not say buy or sell. A failed paid read ends that month's reads.
- **Date:** 2026-12-19. **Status:** Decided (free plan only; credit cap agreed with the scoring thread; coordinator approved the signal-led approach).

## D-052 Orion's weekly picks are recorded and measured against an index fund
- **Decision:** Each week's picks (up to five, D-041 cut-off) are recorded once in a new immutable table `pick_records` (migration 0062) by the daily job `record-picks`, the first time it runs in a week (Monday evening, Sydney): rank, held/watched/found, opportunity score, verdict, confidence, the close it was picked at, buy-below price, risk rating, top reason, bear case and kill criterion. The "Picks track record" on the Dashboard and in the weekly briefing measures each pick 3, 6 and 12 months later: total return (price, splits, cash dividends; no franking) from that close, against an index fund on the same market over the same dates (ASX picks: STW, ASX 200; NYSE and NASDAQ picks: SPY, S&P 500); a hit beat its benchmark. Misses list what was said at the time. Maths in `src/core/finance/pick-track-record.ts`; loading in `src/core/research/picks.ts`. Recorded picks and their benchmarks join the price sync's targets.
- **Why:** Orion recommending companies is only worth trusting if its picks are checked against what simply buying the market would have done, with the reasons kept as written then (accountability, PRODUCT_SPEC §17).
- **Alternatives:** the predictions ledger (each row needs a valuation version and has a single resolution, so it would need a nullable column, a new kind and several resolutions per row); recomputing past picks from stored score runs (fragile: depends on every input being point-in-time).
- **Trade-offs:** Price-only sources: a pick or benchmark without a close within 10 days of a date is reported as waiting for a price, never guessed. Weeks with no picks record nothing. Picks of found companies add a few securities to the daily price sync (15 EODHD calls a run, held first).
- **Date:** 2026-12-20. **Status:** Decided (asked for by the coordinator; free).

## D-053 Personal-use data stays with its licence holder
- **Decision:** The licence holder is the first account created (ollie). Their own key is the one Orion uses for FinancialFilings. Data from that source is shown only to them: shared events whose source is in `PERSONAL_LICENCE_EVENT_SOURCES` (today `financial-filings`) are left out of every other user's event reads (`eventsRepository`), so other users don't see them on the timeline, briefing, digest, alerts or connector. The credits are spent only on companies the holder follows: the announcement sync's targets and the ASX pre-screen's users are limited to the holder (`licenceHolderId`, `syncTargets(..., { userId })`). SEC, ASIC, RBA and ABS data stay shared with everyone.
- **Why:** FinancialFilings' terms allow personal and internal use only, and D-042 recorded that the data can't be shown to other users without an enterprise licence. This also solves the shared-credit problem in #368: a second user can't use up the holder's 500 free credits a month.
- **Alternatives:** Each user adds their own free FinancialFilings key, giving each their own personal licence and 500 credits. This can come later if a second user wants ASX announcements; the gate here is where a per-user key would plug in. An enterprise licence (paid, rejected while ollie spends nothing). Sharing the data anyway (breaks the terms).
- **Trade-offs:** A second user gets no ASX announcements from FinancialFilings and no ASX pre-screen ideas. They can still type announcements in, and CommSec alert emails reach them through their own inbox key. Other providers' terms (EODHD prices on the free plan) are part of the licence review in #118 before anyone else signs in.
- **Date:** 2026-12-24. **Status:** Decided (follows D-042's licence terms; free and easy to change, which ollie asked threads to decide themselves).

## D-054 Every signal gets an outcome estimate that is later marked against the index
- **Decision:** Each signal gets one unchangeable estimate (`signal_outlooks`, migration 0069, daily job `record-signal-outlooks`): a low, middle and high return against an index fund on the same market after 1, 3, 6 and 12 months. The middle is a published study's average effect cut by 58%, or zero without a usable study; the width is the share's own volatility. Results are worked out when read, from the first close after the estimate, as in D-052. From ten measured results of a kind, Orion's own average is blended in, with the study counting as 20 results. Study figures are used only when read in the source (`docs/early-signals.md`). A new event kind `public_record` covers registers and contracts, matched to listings by whole name only.
- **Why:** ollie wants to act early on public information, and wants Orion to go back, check whether it was right and learn. An honest range with a later mark does both without claiming certainty.
- **Alternatives:** a score from -10 to +10 by an AI (can't be marked, and costs API money); marking after 24 hours and 7 days (ordinary price moves drown the effect); the predictions ledger (needs a valuation version and has a single resolution).
- **Trade-offs:** the 1-month mark is the earliest feedback, so learning takes months. Published effects come mostly from US shares and older years. Results depend on stored prices; a missing price is shown as waiting, never guessed.
- **Date:** 2026-12-24. **Status:** Decided (asked for by ollie; free).

## D-055 Measured signals get a post-mortem, and only repeated causes become lessons
- **Decision:** Once a signal's result is measured, ollie's Claude finds out why through the connector (`list_signals_to_review`, `save_signal_review`) and saves one main cause from a fixed list, an explanation and dated sources (`signal_reviews`, migration 0070). The 3 and 12 month results are always reviewed; the 1 and 6 month ones only when they land outside the range that holds four times in five. A cause becomes a lesson, shown beside new signals of that kind, once at least 5 different signals share it and it covers half of the reviewed ones with that outcome. Lessons are words only: estimates move only with measured results (D-054). Reviews count without ollie confirming each one, are marked "not checked by ollie", and ollie can reject any of them.
- **Why:** ollie asked Orion to go back, see whether it was right and why, and learn, while avoiding learning from one-off events.
- **Alternatives:** free-text lessons (can't be counted); letting a review change the estimate's weights (one story would move the numbers); drafts ollie must confirm, as in D-035 (many clicks for something that changes no figure or thesis).
- **Trade-offs:** The cause is Claude's judgement, made with hindsight. "No clear cause" is on the list so luck can be called luck. It will take months before anything repeats five times.
- **Date:** 2026-12-24. **Status:** Decided (asked for by ollie; free).

## D-056 A report whose wording changed unusually much is a warning
- **Decision:** Each new 10-K and 10-Q of a followed US company is compared with the same form a year earlier (daily job `compare-filing-wording`). Orion counts words, leaving out numbers and tables of figures, and measures how alike the counts are (cosine) and what share of the different words both use (Jaccard). It warns when both fall in the most changed fifth: at or under 0.998 and 0.85 for a 10-K, 0.991 and 0.70 for a 10-Q. The cut-offs were measured on 199 reports of companies spread over SEC's list on 2026-12-24. The estimate uses half the low end of the gap in "Lazy Prices", for three months.
- **Why:** ollie asked for tone shifts between reports. The study found that companies changing their reports most went on to do worse, with no reaction on the day.
- **Alternatives:** asking an AI to judge the tone (costs money and can't be repeated exactly); scoring by lists of negative words (planned as an addition on the same documents); the study's own cut-offs (it sorts all companies each quarter, which would mean reading every filing).
- **Trade-offs:** Word counts can't tell a merger or a new accounting rule from bad news, and the signal says so. The sample is one date. The study compared changers with non-changers, not with the market, so the size used is Orion's cautious reading. About one report in five or fewer will warn.
- **Date:** 2026-12-25. **Status:** Decided (asked for by ollie; free).

## D-057 Orion scans every listed US company for insiders buying together
- **Decision:** The daily job `scan-insider-buying` reads SEC's index of the day before and every Form 4 from companies on NASDAQ and NYSE. When at least 3 directors or officers of one company bought on market within 30 days, for US$200,000 or more together and not all at one price, it is a candidate. The strongest new one each day, by number of buyers and then money, is added to Orion as an idea with an `insider_buying` signal. The filings are read but not kept; the purchases behind a signal are stored as events with links.
- **Why:** ollie wants to hear about shares early, and until now signals only covered companies already in Orion. Over three days, 26 to 36 companies a day had an insider buying and 2 to 5 met this rule.
- **Alternatives:** SEC's quarterly insider data sets (months late); the followed-company rule of 2 buyers or one US$100,000 purchase (many a day across the market); several companies a day (marking each takes about six price calls a year from the free allowance of 20 calls a day, so following three a day would crowd out ollie's own companies).
- **Trade-offs:** A company beaten by a stronger one that day is only seen if another insider buys on a later day. A day SEC publishes late is missed, and the job's result says so. The effect used is the average for all insider purchases, not for groups.
- **Date:** 2026-12-25. **Status:** Decided (asked for by ollie; free).

## D-058 ASX director and holder notices are read for followed companies only
- **Decision:** The daily job `read-asx-notices` reads the text of director's interest notices (Appendix 3Y) and substantial holding notices (Forms 603 and 604, and the notice replacing them from December 2026) of ASX companies the licence holder follows. It reads at most 4 a day at 6 FinancialFilings credits each and stops before the 100 credits kept back. Fixed rules read the forms, not an AI: a trade counts only when shares changed hands on market, and a figure that is unclear, disagrees with another on the form or is in another currency is not used. The reading is stored as an event from `asx-notices`, shown only to the licence holder (D-053). `scan-signals` then applies the existing rules: two directors buying within 30 days or one buying A$100,000; a holder reaching 5% or adding a point of voting power.
- **Holders that never signal:** index funds, custodians, banks and their trading desks (`PASSIVE_HOLDERS`). They cross 5% as shares are lent and held for others.
- **Why:** both are on ollie's list of early signs, and the announcement list alone doesn't say whether a director bought, sold or was granted shares.
- **Alternatives:** reading every notice on the ASX (about 450 in four days, more than five times the monthly allowance, and against terms that forbid bulk copying); reading ASX's own site (its terms forbid scraping); FinancialFilings' ready-made insider and holdings data (US companies only, 40 credits).
- **Trade-offs:** Companies ollie doesn't follow are not covered. In the Australian study Orion uses, small companies' shares did worse after directors bought, so these signals carry no expected gain, only the usual range and later marking. A scanned or unusual notice is stored as "not read".
- **Date:** 2026-12-25. **Status:** Decided (asked for by ollie; free).

## D-059 Signal estimates start from Orion's own test on past data where there is one
- **Decision:** Four US rules (insiders buying, late reports, auditor changes, withdrawn figures) were run over every US filing from January 2010 to November 2025 and measured like live signals: from the first close after the filing, against the S&P 500 fund, after 1, 3, 6 and 12 months. New estimates for US companies of known size start from that average for companies of the same size, moved one standard error towards zero, instead of the published effect cut by 58% (D-054). The size is the latest yearly diluted share count, after splits, at the last stored close. Everything else in D-054 stays: Orion's own live results move the centre from ten results on, the test counting as 20. Without a tested rule or a known size, the study is used as before. The figures (`signal-backtest-data.ts`) are copied from the "Backtest" workflow's log, part `signals`. They are always shown as a backtest and never added to the live record. Estimates are marked `outlook.v2`.
- **Why:** ollie wants Orion to learn whether its calls are right, and live results take months. The test gives thousands of graded cases now, for the exact rules Orion uses, at the size of company concerned.
- **What it showed:** the warnings were followed by weak returns, most of all after late reports: 27% behind the S&P 500 over a year at companies under US$300 million and 15% behind at those worth US$2 billion or more, well behind similar-sized companies too. Insider buying did not beat the S&P 500 on average at any size (1% to 3% behind over a year, and only about 4 in 10 beat it). At small companies it did about 2% better than similar companies over three months.
- **Data, all US government and free:** closing prices in SEC's fails-to-deliver files (as traded, companies that later failed or were bought included), SEC's insider data sets, companies' filing lists, and the public float in annual reports for size.
- **Limits:** dividends are left out for share and fund alike. A share priced under a dollar, or with no price near the date, is left out (most late reports are from such companies). Splits are inferred from the price, and a share that stops being priced keeps its last price, which flatters some failures. Nine half-month price files (October 2019, February to April 2020, May 2026) were not at their usual address, so signals in early 2020 are mostly missing. One company counts once in 90 days per rule. Size is as of the last annual report. The rules were not tuned on these results.
- **Not tested:** the Australian rules (no free source has more than a year of ASX prices), government contracts (matching years of awards to companies and their sales is a separate piece of work), report wording and tone.
- **Alternatives:** Tiingo's free plan (500 tickers a month, needs an account); EODHD's free plan (one year, 20 calls a day); keeping only the published studies (older, and not Orion's rules).
- **Date:** 2026-12-25. **Status:** Decided (free, changes D-054's starting point only; follows ollie's ask that Orion learns from past calls).

## D-060 The insider scan puts late filers last and flags them
- **Decision:** When the market-wide insider scan (D-057) finds a company whose insiders are buying together, it also looks for a notice to SEC in the past 365 days that a 10-K, 10-Q or 20-F would be late. Companies without one come first; a late filer is added only when no other company qualifies that day, and its signal says "Caution" with the date and form.
- **Why:** In Orion's own test (D-059) shares lagged the S&P 500 over the year after a late report at every company size, by 11% to 27% on average, while insider buying alone did not beat it. An idea that shows the buying and not the late report would mislead.
- **Alternatives:** Leaving late filers out (the two together were not tested, and hiding a company hides the reason too); a separate late-report signal for every US company (warnings about shares ollie neither holds nor is being shown).
- **Trade-offs:** The outcome estimate is still the one for insider buying; it does not combine the two effects, because that was not measured. No extra requests: the filing list was already read.
- **Date:** 2026-12-26. **Status:** Decided (refines D-057's order; free and easy to change).

## D-061 Missing dividends are worked out by Orion and recorded when ollie presses the button
- **Decision:** When EODHD reports a dividend on shares an account held and the ledger has no matching entry, Income lists it with the cash (units held before the ex-date x cash a share, to the cent) and franking credit. One button records the ticked ones as dividend transactions, dated the day they were paid. Each one's note says Orion worked it out and that it is not from a dividend statement.
- **Why:** CommSec's trade files and contract notes leave dividends out, so income and total return were too low and ollie would have had to type each one in. The ledger stays the source of truth: nothing is added without ollie's press, and each entry is audited and can be deleted.
- **Alternatives:** Adding them automatically (the ledger would change without ollie, and a reinvested dividend would be wrong); typing them in from statements (still possible, and best for tax).
- **Trade-offs:** The amount can differ from the statement when tax was withheld or a fund corrected its figure later. Franking credits assume the 30% company tax rate. Dividends in another currency are not offered, because the exchange rate and tax withheld are not known.
- **Date:** 2026-12-27. **Status:** Decided (free and easy to change).

## D-062 A valuation corrected within 7 days is not scored
- **Decision:** When a valuation version is followed by another of the same method for the same security within 7 days, the earlier one was a correction. Its predictions stay in the ledger, marked "Not counted: corrected by valuation version N", and are left out of the prediction scorecard, the track record that adjusts new forecasts, and the forecast accuracy figures. A version replaced after more than 7 days keeps counting next to the new one.
- **Why:** Versions are immutable, so fixing a mistake makes a second version. WTC, CSL and BXB were valued in US dollars and converted to Australian dollars minutes later, and both versions counted, so one opinion would have been scored twice (and once in the wrong currency).
- **Alternatives:** Counting only the latest version (a forecast going wrong could be dropped from the record by saving a new one); asking ollie to mark corrections by hand (easy to forget, and open to the same hindsight); deleting the earlier predictions (the ledger is immutable).
- **Trade-offs:** 7 days is a judgement. The shortest prediction runs a year, so a week tells almost nothing about how it will turn out. A genuine change of mind within a week is treated as a correction.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change: `CORRECTION_DAYS`).

## D-063 Discover leaves out listings that are not companies, told by name
- **Decision:** Discover and its screen leave out ASX listings whose name shows they are a pool of loans sold as bonds, a government bond issuer, an exchange-traded fund, or a temporary line (rights, deferred settlement). The page says how many of each. The weekly listing job no longer adds new ones. Anything held, watched, researched or valued always stays. Nothing already stored is deleted, and search still finds it.
- **Why:** The free listing source (EODHD) files these as shares, so well over 100 loan trusts and dozens of fund and settlement lines sat in the list of companies to research.
- **Alternatives:** Deleting or delisting the rows (they are real listings, and other records may point at them); a source with proper classifications (paid, or ASX's own file, whose terms forbid automated use).
- **Trade-offs:** Names are all there is to go on. The rules are narrow, so a few note issuers with ordinary names (for example Dominion Income Trust 1) still show, and new loan programmes with unusual names will need adding. Listed property and investment trusts are kept.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change).

## D-064 Claude can propose a thesis; only ollie makes it one
- **Decision:** The connector tool `save_thesis_draft` stores a proposed thesis (statement, what would change ollie's mind, sell conditions, 1 to 3 pillars with kill criteria) for a company with published research. One proposal waits per company and a newer one replaces it. ollie reads it in full on Research and saves it with one button, or discards it on the company page. Saving is refused if ollie wrote a thesis after the proposal was made. Conviction is never proposed.
- **Why:** The daily event pass tests news against thesis pillars and kill criteria, and most companies have none because writing them takes time. The published research already holds the material.
- **Alternatives:** Writing the thesis directly (against D-035: Claude saves drafts only); pre-filling the thesis form (one company at a time, and slow on a phone).
- **Trade-offs:** A thesis ollie did not write is easier to accept without thinking, so the full text is shown next to the button and the page says who wrote it.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change).

## D-065 Operating income is worked out where the report prints none
- **Decision:** When stored annual statements have no operating income, Orion works it out as profit before tax + interest expense - interest income - gains and losses outside operations. All four lines must be stored; a report with none of an item is recorded as 0. A printed operating income always wins. Two standard lines are added for this (`interest_income`, `investment_gains`), and a company with no borrowings records them as 0. Several gains in one report are added up by Orion, and each printed line is kept.
- **Why:** IFRS does not require an operating profit line, and Pro Medicus, Capricorn, NEXTDC and Aristocrat print none. Return on capital, interest cover, EBITDA and debt ratios were therefore missing for them, and their quality scores had too little evidence to give a total.
- **Alternatives:** Profit before tax + interest expense only (Pro Medicus' FY26 profit before tax includes a large investment gain, so its margin would exceed 100%); the company's own "underlying EBIT" (each company defines it differently); asking Claude to calculate it (an LLM never does arithmetic that software can do).
- **Trade-offs:** Impairments and restructuring costs stay in operating income. The two new lines sit in the notes of a report, so they need a careful read and a second import for the companies already stored.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change).

## D-066 No direct link to CommSec: contract-note emails and CSV stay the way in
- **Decision:** Orion does not connect to CommSec through an aggregator (issue #111). New trades keep coming from CommSec's trade confirmation emails (D-013), history from the Transactions CSV, and the Holdings CSV is the check.
- **Why:** Checked 2026-12-29. SnapTrade lists CommSec as a read-only connection and has a free plan for up to 5 connections, but it signs in with the customer's CommSec login details. CommSec's share trading terms (Part 2, clauses 3 and 8b) forbid sharing those, give no general right to let software use the account (12e1), and make the customer liable for what it does (12e3). "Read-only" would describe SnapTrade's product, not the password handed over: that password can also trade, which D-028 rules out. The emails already bring in every trade for free.
- **Alternatives:** Open banking (Consumer Data Right): Commonwealth Bank's policy lists accounts, transactions and payees and does not mention CommSec share holdings, so nothing there replaces the emails. A tracker such as Sharesight in between: another service to hold the data, and such trackers read the same emails (D-013).
- **Trade-offs:** A trade appears after its email arrives and not at once, and corporate actions still come from the price provider.
- **Looks again when:** CommSec offers its own read-only access, or the Consumer Data Right covers share holdings.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change).

## D-067 Early warnings raised by a filing or news count as event alerts on the proof scorecard
- **Decision:** Measure 3 of the proof scorecard (D-037) also counts alerts of the "Early warnings" automation (`risk_signals`) when a filing or a news item raised them: filing red flags such as a class action or a late report, insider selling, news released at a quiet time, and news at a linked company. Early warnings about reviews falling due, aged evidence, policy limits, results dates and short positions do not count. Code: `EVENT_RISK_SIGNALS` in src/core/research/proof-gate.ts.
- **Why:** D-037 counts "alerts from event-driven automations (news events, announcements, broken theses)" and names the kinds that existed or were planned then. Early warnings came the same day and were never added, so the scorecard said Orion had raised no event alert after it had raised one from a filing.
- **Trade-offs:** The measure is now measured, so by D-037's own rule it needs at least 10 ratings, half of them worth reading, before the gate opens. That makes the gate harder to pass, not easier.
- **Date:** 2026-12-29. **Status:** Decided (applies D-037; editable by ollie).

## D-069 Five places at the bottom of the phone, and one shared look
- **Decision:** ollie moves around Orion through five places: Today, Portfolio, Companies, Watchlist and More (`src/app/_shell/navigation.ts`). They are a bar at the bottom of a phone and a side menu on a computer; More lists every other screen. The nine modules stay as they are in code and in their web addresses. Every screen uses the same colour roles (`bg-card`, `text-positive`, `text-attention` and so on in `globals.css`) and the same pieces (`src/lib/ui/kit.tsx`), with light and dark versions. Screens are written phone first and in plain words: "needs to fall 6.9%", not "margin of safety".
- **Why:** ollie mostly uses an iPhone and said Orion did not feel usable. Nine tabs ran off the edge of the screen, wide tables were squeezed into narrow columns, and the home screen was about six phone screens of tables.
- **Alternatives:** A component library (another dependency, and the pieces needed are few); a menu button (hides the main places behind a tap); keeping nine tabs in a scrolling bar.
- **Trade-offs:** Comparisons, valuation, alerts and settings are one tap further away on a phone. The system font is used instead of a web font, because it is instant and looks at home on an iPhone.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; ollie asked for the redesign and saw the mock screens).

## D-068 Claude can say that news changes nothing; ollie agrees with one button
- **Decision:** The connector tool `save_news_check` proposes that the news on a company's "Needs re-research" entry does not change its research, with a note that gives the size of the news against the company and a link to where it was read. Once ollie presses "Agree, nothing changes", the queue ignores announcements and price moves up to the date of the newest one read (`news_checks.covers_through`). Later news, or a further 10% move, puts the company back. Results and periodic reports are never cleared this way.
- **Why:** The queue goes by the type of an announcement, because its title does not say how big it is. A purchase worth 0.2% of the company looked the same as a takeover, and only saving a new valuation could clear it, so small news would pile up and hide the news that matters.
- **Alternatives:** Raise the bar for what counts as big (would miss real news whose title says little); let Claude clear entries by itself (breaks D-035, drafts only); only a "hide" button for ollie (leaves the reading to them).
- **Trade-offs:** A wrong note can take a company off the list. The note, source and decision are kept and audited, and the news stays on the company page.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change).

## D-070 Movement comes from GSAP and Lenis, loaded after the page
- **Decision:** `gsap`, `@gsap/react` and `lenis` are dependencies. One component in the shell (`src/app/_shell/motion.tsx`) loads them once the page works, and never when the device asks for less motion. A screen opts in with `data-motion`; sections rise as they scroll into view. Simple cases stay in CSS. Figures never count up, because a figure on its way to the right one is a wrong figure. Lenis runs only with a mouse: a phone's own scrolling is already smooth. React Bits components are not copied.
- **Why:** ollie asked for these libraries on 2026-12-29 so that Orion feels polished. Lenis is MIT. GSAP uses GreenSock's own no-charge licence: an ordinary dependency under D-043, its code is not copied into the repository. React Bits is MIT with the Commons Clause, which forbids passing its components on, and this repository is public, so any effect wanted from it is written here.
- **Alternatives:** CSS only (smaller, and enough for most of it, but not what ollie asked for); ScrollTrigger (18 KB more, and an IntersectionObserver does what is needed).
- **Trade-offs:** About 120 KB more JavaScript before compression, after the page works. GSAP's licence is not a standard open-source one: read it again before Orion is ever sold.
- **Date:** 2026-12-29. **Status:** GSAP replaced by D-074; Lenis and the rules for `data-motion` stand.

## D-071 A new company's whole case can be accepted with one button
- **Decision:** When Claude has drafted everything a new company needs (research, valuation, bear case, quality and opportunity scores), Discover shows it as one card under "New companies ready for you": the summary, the value per share in each case beside the last price, the case against it, and links to every part. "Accept it all as mine" publishes the research and bear case and saves the valuation and scores as ollie's own, in that order, with the newest stored price. Orion then shows its verdict, and ollie records what they decide. Only the drafts on the card are saved; an update to research already published still goes through its review page, because it must say what changed.
- **Why:** Orion's monthly search opens up to 15 new companies. Each case has five drafts in four different places, so reviewing one took many screens. The score and thesis drafts already have a "Save all" button for the same reason (D-035, D-064).
- **Alternatives:** Publish automatically (breaks D-035, drafts only); keep the five separate forms (cases would pile up unread).
- **Trade-offs:** It is easier to accept a case without checking it. The card leads with the value, the price and the case against, the records say "accepted as proposed", and every part can be replaced by a newer version.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change); its last sentence was replaced by D-125.

## D-072 Orion looks dark and precise, and moves in under a quarter of a second
- **Decision:** One look for every screen, picked by ollie from three playable ones: near-black, thin lines instead of shadows, square-ish corners, Geist for words and Geist Mono for figures. Ice blue means "waiting for you" and nothing else. Dark is the default; "Match my phone" on the More screen adds the daylight version. Taps answer in 90 ms, things move in 160 ms, digits roll in 220 ms and charts draw in 450 ms, with a fast start and no bounce. The values are in `globals.css`; the shared pieces are in `src/lib/ui`. Digits roll only when ollie changes a period or a scenario, never when a screen opens and never while a finger drags along a chart.
- **Why:** Orion is mostly figures checked quickly on a phone. Rolling on a change shows that the figure moved, and which way; counting up on opening would show wrong amounts first.
- **Alternatives:** A paper look with serif headlines and a stamp; a deep teal look with springs; following the phone's light or dark setting from the start (the dark look is what ollie picked).
- **Trade-offs:** Two fonts to download (built into Orion, free under the Open Font License). Changes D-069 (it used the system font) and narrows D-070 (figures never moved at all). Websites on an iPhone cannot vibrate, so the press has to be seen, not felt.
- **Date:** 2026-12-29. **Status:** Decided (ollie's pick, 2026-12-29).

## D-073 Opportunity scores follow the price every day
- **Decision:** The daily job `refresh-scores` works out every saved opportunity score again with the latest close, valuation, bear case, thesis checks and quality score (`src/core/research/opportunity-refresh.ts`). ollie's own judgements and hand-entered figures are kept with their original dates, so they still age. A run is added only when it says something new: another action, grade, cap or reason, or a total that moved by a point or more. Saving a quality score refreshes that company's opportunity score at once. These runs carry the trigger `job:score-refresh` and are audited as Orion's own. The re-research queue goes by the day ollie last judged the score, so a refresh never hides a company from it.
- **Why:** The score asks whether the price is right now, but it was worked out once, when it was saved. A share could fall 30% without becoming a pick. An opportunity marked "not enough evidence" also stayed that way after its quality score was filled in, because the verdict had read the old one.
- **Alternatives:** Work the score out each time a page opens (no record of what was said when, which the picks track record needs); ask ollie to save the score again (they would have to notice the price first); store a run every day (hundreds of identical rows).
- **Trade-offs:** A company can become or stop being a pick without ollie pressing anything. The score card says when Orion updated it and when the judgements were made. A template change still waits for ollie to score again.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; refines D-041).

## D-074 The browser moves things itself; GSAP is gone
- **Decision:** `gsap` and `@gsap/react` are removed. `src/app/_shell/motion-effects.tsx` plays the same movement with the browser's own `element.animate`. `data-motion` takes `grow` (a bar from the left), `grow-left` (a fall, leftwards from zero) and `rise` (a column from its foot). Names that are on two screens slide between them with React's `ViewTransition` (`src/lib/ui/glide.tsx`). Lenis stays, for a mouse only.
- **Why:** GSAP was about 71 KB of the 600 KB of JavaScript every screen loads, for two small effects. ollie chose to swap it on a decision card.
- **Alternatives:** Keep GSAP (ready for complex timelines, but nothing in Orion needs one).
- **Trade-offs:** A complex sequence would have to be written by hand, or GSAP added back.
- **Date:** 2026-12-29. **Status:** Decided (ollie's pick; replaces the GSAP part of D-070).

## D-075 A company with no debt is not marked down for it
- **Decision:** When the latest annual accounts state both kinds of borrowings as zero, no interest was paid and there is an operating profit, interest cover is scored at the top anchor, with that reason as its source. When the accounts do not say, it stays missing. For net debt to EBITDA and interest cover only, Claude may propose the figure from the annual report with the page as its source; Orion's own figure wins whenever it has one.
- **Why:** Interest cover divides by interest, so the safest companies had no figure and lost evidence coverage. SEC data often leaves debt lines out for a company that has none, and a missing line alone does not prove there is no debt.
- **Alternatives:** Treat a missing debt line as zero (guesses about the one thing that sinks companies); leave the factor out of the weights (changes the templates and every saved score).
- **Trade-offs:** The report has to be read for companies whose data says nothing about debt.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; refines D-041).

## D-076 The search for new companies passes over ones it cannot judge
- **Decision:** The pre-screen (D-048) leaves out a company whose operating profit, net profit or operating cash flow is above its revenue. The monthly job also reads each candidate's industry from SEC before opening it, and passes over banks, lenders, brokers, insurers, blank-cheque companies and property (SIC 6000-6599, 6770, 6798), taking the next company instead. A company whose industry cannot be read is kept.
- **Why:** A look at the stored figures before the first run put an insurer at the top, because premiums held for claims look like spare cash, and scored a mobile tower owner whose stored revenue covered only part of its business.
- **Alternatives:** Give these industries their own pre-screen (their key figures are not in the free data Orion stores); leave them for ollie to reject (each takes one of 15 places).
- **Trade-offs:** Stock exchanges and asset managers share these codes, so they are passed over too. They can still be added by hand.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; refines D-048).

## D-077 Research starts with the found companies that earned most for their price
- **Decision:** Among the companies Orion's search found, Claude starts new research on the ones whose last yearly profit or spare cash, whichever is less, was the largest share of their price. Those ollie asked for still come first, and a company already under way is finished before a new one is started. Companies with a figure missing come after those with one. The search itself, and the order on Discover, stay by quality (D-048).
- **Why:** A pick has to be good and cheap enough. The search brings back up to 15 companies that all passed the same quality check, and researching one takes several Claude sessions, so quality order alone could spend the first weeks on expensive ones.
- **Alternatives:** Rank the search itself by price (free prices for thousands of companies are not available); leave each session to choose (it would differ from run to run).
- **Trade-offs:** One year's profit flatters a company at the top of its cycle, such as a miner or gas producer. It only orders the work: the valuation decides.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; refines D-048).

## D-078 A US company's sales are its total revenue
- **Decision:** `totalRevenueTag` (`src/core/finance/sec-revenue.ts`) picks the revenue figure from the tags a US company files: `Revenues`, unless contract revenue is more than 25% above it, else contract revenue before sales tax, else contract revenue including it. The search and the statements Orion stores both use it. In the search one tag is used for both of the two newest years where one covers them, so growth compares like with like. `universe_figures` keeps every tag a filing gives (migration 0074). A frame counts as read once SEC's answer is in the raw store, so the rest are read on any morning.
- **Why:** Orion took contract revenue first, which leaves out rent, interest and trading gains, and its table could hold only one revenue figure per filing. Operating income plus total costs gives the true total. For 2023 to 2025, where contract revenue was the lower of the two, `Revenues` was right 167 times and contract revenue 7 times, of 207. Where contract revenue was over 25% higher, it was right 8 times and `Revenues` 3 times, of 16. About 315 companies a year file only the tag that includes sales tax, so they had no sales at all and the search could not see them. Re-run the check with the "Backtest" workflow, part `revenue`.
- **Alternatives:** Take the larger figure (wrong where hedging losses lower the total); keep contract revenue and leave out companies whose profit exceeds it (D-076 catches only the extreme cases).
- **Trade-offs:** A few companies still get the wrong tag. A retailer that files only revenue with sales tax looks slightly larger and less profitable than it is. A company that filed both tags in only one of the two years can still show the smaller figure.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; refines D-047 and D-048).

## D-079 The opportunity score leans towards big upside (version 2)
- **Decision:** New opportunity scores use `OPPORTUNITY_V2`. Risk-adjusted expected return and upside goes from 30 points to 35 and downside protection from 15 to 10. "Price over bear value" is gone, because it is "loss to bear value" written another way. Upside keeps earning points up to eight times the possible loss (it stopped at four), and the expected return up to 25 points a year above the required return (it stopped at 15), with a return equal to the required one worth 4 of 10, not 5. A dated catalyst counts twice as much as the share having already risen. The cut-off of 65, the bear case, the cap at 50 below the required return and every other rule are unchanged. The daily refresh moves scores made with version 1 to version 2 with ollie's judgements as they were; the old runs stay as records.
- **Why:** ollie built Orion to find companies with massive opportunity before it is realised. In version 1 the possible loss counted three times, so with everything else neutral a share that could be worth four times its price or half of it scored 64, below a safe one worth 1.4 times (69). Now they score 67 and 64. Replayed on the ten companies scored so far, no total moves by more than about two points and none becomes a pick: they are fairly priced or dear.
- **Exception to the learning rule:** PRODUCT_SPEC §20 says points change only at a quarterly review and after a test on a later period. ollie approved this change outside a review on 2026-12-29, knowing it is judgement and untested, because no results exist yet to test on. No area moves by more than the rule's five points. The rule applies to later changes.
- **Alternatives:** Lower the cut-off (lets in dear companies too); wait for the first quarterly review (little evidence by then either); a separate score for high-risk companies (two numbers for one question).
- **Trade-offs:** A pick can now lose more. The bear case, the risk rating and the "special situation: small size" label carry that warning.
- **Date:** 2026-12-29. **Status:** Decided (ollie approved; refines D-041 and D-073).

## D-080 The search reads the other tags companies use for debt, equity, profit and spending
- **Decision:** `UNIVERSE_CONCEPTS` reads seven more SEC tags, each used only when the ones before it are missing: two for long-term debt, two for capital spending, and one each for equity, net income and operating cash flow. An idea from the search says when debt was not found, so borrowings are checked first. The search waits, and is retried, while more than a tenth of SEC's figures are still unread, so it never ranks companies on half of them.
- **Why:** A figure that is missing drops out of the pre-screen, so a company whose debt sits under another tag was not marked down for it. Of 2,850 companies with sales of US$100m or more in 2025, 1,491 had no debt figure under the one tag read. The two added tags reach 690 of them. The others reach 166 more companies for equity, 132 for net income and 57 for operating cash flow. Re-run the count with the "Backtest" workflow, part `revenue`.
- **Alternatives:** Read every debt tag (20 were tried; the rest hold one kind of note or loan, so they could show a heavy borrower as a light one); treat missing debt as none (guesses about what sinks companies).
- **Trade-offs:** `LongTermDebt` includes the part due within a year, and equity can include outside shareholders' part, so a few ratios are slightly off. About 800 companies still have no debt figure; many have no debt.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; refines D-047 and D-048).

## D-081 US accounts take the wider SEC tags too
- **Decision:** The yearly accounts Orion stores for a US company read the same extra tags as the search (D-080) for net income, operating cash flow and capital spending. When a company gives only `LongTermDebt`, which includes the part due within a year, that part is taken off to get non-current debt. If the two do not fit together, debt stays missing. Annual reports of foreign companies listed in the US (20-F and 40-F) count as well as 10-K, for figures in US dollars and US GAAP.
- **Why:** The search now finds companies by figures their stored accounts would not have shown, so their quality scores would have lacked evidence for debt and cash flow. The count behind D-080 found 399 companies with sales over US$100m that give their debt only as `LongTermDebt`.
- **Alternatives:** Store the total as non-current debt (counts the current part twice, since `current_debt` holds it); leave the lines for Claude to copy from each report (slow, and the figures are free).
- **Trade-offs:** When a company does not tag the part due within a year, all of its debt shows as long-term. The total is right either way.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-080).

## D-082 No second search for "priced too low" companies: the test did not support one
- **Decision:** Orion does not open ideas from a search on price. Six rules for US companies worth US$50 million to US$5 billion (profitable and cheap, growing and cheap, turning from losses, fast early growth, fallen 40% or more, and all of cheap, improving, not issuing shares and rising) were written down first and then tested. None passed. The rules and the test stay in the repository so the result can be checked ("Backtest" workflow, part `mispriced`). They are not to be adjusted until they look good on the same years.
- **What was tested:** The best 15 of about 1,300 companies a year, bought each July, October and January from 2012 on the accounts public by then, and held one, two and three years. Prices are SEC's published closes, which keep companies that failed or were bought. A rule had to beat similar companies on purchases before 2019 and again from 2019.
- **What it showed:** The best rule (all six qualities together) trailed similar companies by 6 points over a year on July purchases before 2019 and led by 10 from 2019; bought in October it trailed by 3 and led by 2. Over three years it trailed the S&P 500 fund at every buying date. Its picks halved less often than the average company searched, but a last check on January purchases, with its pass mark written down before the result was read, failed too: in three of six comparisons it also had too few shares that doubled. An earlier run, on less complete sales figures, had looked much better. Insider buying added nothing steady.
- **Also seen:** The best 15 of the live pre-screen (D-048), limited to companies this size, led similar ones before 2019 and mostly trailed them from 2019. It is a way to choose what to research, not a forecast.
- **What follows:** A big opportunity has to come from researching and valuing a company, not from a formula over its accounts. Effort goes into researching more companies, and smaller ones, and the opportunity score (D-079) ranks them by upside against downside once each has a valuation.
- **Trade-offs:** The search stays blind to price, and companies under US$100 million in sales or without a profit are found only through signals or by hand. Limits of the test: dividends are left out, accounts are as SEC holds them now, and prices are missing for many of the smallest companies.
- **Date:** 2026-12-29. **Status:** Decided (free to revisit with new evidence or a different idea, not with the same rules).

## D-083 A company's annual report can fill lines SEC's data leaves out
- **Decision:** When a company has statements from two sources, one is used for every year, as before (the one with most years, then the newest). A second source now fills a standard line the first leaves out, for the same year end and currency only. It never replaces a figure and never adds a year. Accounts copied for a new company are accepted with the rest of its case (D-071), before its scores are worked out. Scores, valuations, thesis checks, comparisons and Discovery all use this one rule. A missing borrowings line is still never read as zero.
- **Why:** In a rehearsal of the search for new companies, return on capital could not be scored for 7 of 15, most often because SEC's data had no borrowings line. All three companies with no borrowings figure in some of the last five years showed signs of debt elsewhere (interest paid, loans drawn or repaid), so treating the gap as zero would have hidden it. The annual report has the figure. Until now some screens would have ignored a copied report and others would have mixed both sources in no fixed order.
- **Alternatives:** Read a missing line as zero (wrong for all three); add up other SEC debt tags (they hold parts of the debt, so the sum can be too low); let Claude give return on capital itself (arithmetic Orion should do).
- **Trade-offs:** Someone has to read the report and ollie has to import it. A figure can combine lines from two sources; both come from the same company's report for the same year.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; refines B6 and D-075).

## D-084 Every score says what it lacks and who fills it
- **Decision:** For each score, Orion lists every factor without evidence, what it is worth out of 100, why it is missing and who can fill it: ollie (a proposal waits to be saved), Orion (it has the figure now), Claude (a line to copy from the annual report, or something to research) or nobody yet (too few years, or a figure with no meaning for this company). It also says how much of the score is backed by evidence now and once everything ready is saved. The company page shows the list under Scores; Claude reads the same list with `list_missing_evidence`, which puts the company furthest from a score first.
- **Why:** ollie asked how to find more evidence when a score says "not enough evidence". Six of the first ten companies had no quality score for that reason, and nothing said what to do about it.
- **Alternatives:** Lower the half that a score needs (hides the gap); count a missing factor as average without saying so (a guess that looks like a fact).
- **Trade-offs:** The list says who can fill a gap, not whether the fact was ever published. Some gaps stay open.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-041).

## D-085 No company event is used as a sign of a big winner: the test did not support one
- **Decision:** Orion opens no ideas from events in US filings beyond the signals it already has. Five events that might come before a big gain were written down first, with their pass mark, and then tested; none passed. The rules and the test stay in the repository ("Backtest" workflow, part `events`, `src/core/research/event-backtest.ts`). They are not to be loosened on the same years.
- **What was tested:** Every case from 2012 to November 2025 at US companies with under US$2 billion of shares in public hands: a new investor above 5% who may seek changes (first Schedule 13D in three years), a spin-off (bought a month after it starts trading), an announced deal, a jump of 15% or more on results, and several insiders buying after a fall of 30% or more. Each was compared with companies of the same size over 12 and 24 months, before and from 2019. To pass, an event had to beat them on average, double at least 1.2 times as often, and gain more in doublers than in halvers, in all four comparisons.
- **What it showed:** New investors and announced deals trailed similar companies in every comparison. A jump on results and insiders buying after a fall each passed three of four. Both doubled more often than similar companies in all four, but also halved more often in all four, and neither beat the S&P 500 fund steadily. Spin-offs did well from 2019, on only 45 cases, and trailed before.
- **What follows:** Insiders buying after a fall and strong results are fair reasons to look at a company, never reasons to expect a gain. Finding big winners rests on research and valuation (D-082), so effort goes into researching more companies faster.
- **Trade-offs:** Announced deals stand in for contract wins, which SEC filings do not name. Spin-offs count only if they lived to file an annual report, which flatters them. Dividends are left out. Australian directors' buying can't be tested: no free source has enough years of ASX prices.
- **Date:** 2026-12-29. **Status:** Decided (free to revisit with new evidence or a different idea, not with the same rules).

## D-086 New accounts are counted in a saved quality score without saving it again
- **Decision:** The daily job `refresh-scores` now works out each company's quality score first, then its opportunity score (D-073). Figures from the stored accounts are read again; ollie's judgements and hand-given figures keep their values and dates. A run is added only when the grade or the share backed by evidence changes, or the total moves by a point or more. Importing accounts does the same at once for that company. The re-research queue goes by the day ollie last judged the score, so a refresh never hides a company from it.
- **Why:** Six companies had no quality score for lack of evidence, and importing their accounts did nothing until someone saved the score again. An approval that changes nothing on screen looks broken.
- **Alternatives:** Ask ollie to save each score again (a press that adds no judgement); work the score out when a page opens (no history, and the record would not show what was known when).
- **Trade-offs:** A score can change without ollie pressing anything. The card says Orion worked it out again and from when the judgements are, and the audit log names the job.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-073).

## D-087 Orion measures how much research was checked and how easily a share trades
- **Decision:** Two opportunity factors that had to be typed in are now worked out by Orion. *Claims checked* is the share of the latest published research's sourced claims that hold up against their source: confirmed by ollie, or read and supported by Claude and not yet accepted or dismissed (D-044). ollie's verdict decides over Claude's. When nobody has looked at any claim it stays unknown, never zero. *Liquidity* is the average value traded a day over the last 20 trading days against the most ollie's policy lets them hold in one company, from today's portfolio value.
- **Why:** Both were missing for all ten companies scored so far, and both can be worked out from what Orion stores.
- **Alternatives:** Count only claims ollie confirmed (every company would wait on a long list of presses for five points); a typed-in position size (goes out of date as the portfolio grows).
- **Trade-offs:** A check by Claude counts before ollie has seen it, in this one factor only; the source line says how many of each. Average traded value says little about a day of bad news, when a small share can stop trading.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; refines D-041 and D-044).

## D-088 The search for new companies runs again when the research list runs low
- **Decision:** The US search (D-048) still runs on the first Saturday of each month. It now also runs on any morning when fewer than 8 of the companies it found are waiting for research, and opens the next 15 best that ollie does not follow and has not passed on. Nobody has to ask for more.
- **Why:** Claude now researches companies all day, so 15 a month would run out within days. Neither prices nor events pick big winners (D-082, D-085), so the way to find them is to research more companies.
- **Alternatives:** A longer list each month (opens dozens of companies at once and spends the few free price calls on names nobody reads); a price filter first (failed its test).
- **Trade-offs:** Later batches rank lower on quality than the first. Each found company costs one of the 18 free price calls a day, so a batch of 15 takes most of one morning's calls. Held companies still come first.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; refines D-048).

## D-089 Orion reads a company's report from the company's own website
- **Decision:** A read-only connector tool, `read_report_pages`, opens a PDF report on the company's own website, finds terms in it and returns up to eight pages at a time with table columns kept apart. It opens one report when Claude asks, checks every address and redirect the way source checks do, respects the site's robots.txt, stops at 25 MB, and never opens asx.com.au. Nothing is stored; figures still reach Orion only through a statements file ollie imports.
- **Why:** The figures most scores of Australian companies lack are in the notes of the annual report. Claude's web reader stops part-way through a long report, before the accounts, so copying them needed ollie's own computer to be on. The PDF reader (`unpdf`) was already in Orion for broker documents.
- **Alternatives:** ollie's browser (only when their computer is on); a paid extraction service; FinancialFilings (credits used up until January); reading asx.com.au (its terms forbid robots).
- **Trade-offs:** A company that puts its reports only on the ASX site, or blocks automated readers, still needs the browser. A scanned report has no text to read.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-031 and D-084).

## D-091 One press accepts every claim check that matches its source
- **Decision:** Companies shows one card for all research claims whose newest check by Claude waits for ollie. One press accepts the ones Claude found in their source, exactly those listed when the page opened, and records a review and audit entry for each. Claims the source contradicts, or that were not found in it, are never accepted this way: each is listed with a link to the claim. A claim ollie marked outdated or conflicting is left out.
- **Why:** About 160 checks were waiting, one press each and spread over eleven reports, so nobody would ever get through them. The ones worth ollie's time are the few that disagree.
- **Alternatives:** Accept matching checks without asking (breaks D-035, connector writes are drafts); keep one press each.
- **Trade-offs:** ollie may accept a claim without reading its passage. The passage and who read it stay on the claim, and a later verdict still replaces it.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; refines D-044).

## D-092 FMP is read by Claude, not stored by Orion
- **Decision:** Orion does not pull data from Financial Modeling Prep (FMP). Claude reads it through ollie's own FMP connector, on the free plan, when a score of a large US company lacks something only analysts' figures show: whether results beat forecasts, and which way forecasts are moving. Only the short finding goes into a score proposal, with FMP and the date as its source, never FMP's tables.
- **Why:** FMP's terms allow use with an AI assistant for one's own analysis but forbid building up a stored copy of its data, which is what a provider adapter in Orion would do. The free plan covers about 87 large US stocks, so it cannot help with ASX companies or the small ones the search finds, and US accounts already come from the SEC at no cost.
- **Alternatives:** An adapter in `core/marketdata` (against the terms, for a handful of companies); a paid plan (no money is spent until Orion is proven, and the terms are the same).
- **Trade-offs:** These two facts go out of date unless a Claude session looks again.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change). Terms and [plan](https://site.financialmodelingprep.com/api/pricing-md) read 2026-12-29.

## D-093 Everything waiting for ollie's yes is on one screen
- **Decision:** `/research/waiting` ("Waiting for you") lists every draft that counts only once ollie accepts it, with one press for each company's set or each kind. Today, Companies, Discover and More lead there. The one-card case of a new company (D-071) moves there from Discover, and nothing else about D-071 changes: only what the card showed is saved, and an update to published research still goes through its own page to say what changed. A new company whose case is unfinished does not ask for its parts.
- **Why:** Drafts waited in six places, and Today never mentioned accounts, valuations, cases against or company links.
- **Alternatives:** Keep them beside what they belong to (nobody finds them all); accept everything on the screen with one button (too easy to accept unread).
- **Trade-offs:** A long list when a lot is waiting; the biggest things come first and single accounts are folded.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change).

## D-094 Claims are always checked, bear cases included
- **Decision:** ollie's rule (2026-12-29): no research claim is left unchecked. Saving a research or bear case draft through the connector ends with an instruction to check its claims before stopping. `list_claims_to_check` with no company lists every research version and bear case in use, drafts included, that still has unchecked claims, and a daily scheduled Claude task works that list down. Checks of bear case claims are saved, shown and accepted the same way as research claims. The checker also looks for newer company figures that replace a claim, and names them in the note.
- **Why:** 140 claims were waiting, most of them in new drafts: only the monthly refresh had a check step. A claim can also match its source and still be out of date, as NEXTDC's guidance was.
- **Alternatives:** Block publishing until every claim is checked (stops ollie over a source that has gone offline); a paid API job (no money is spent until Orion is proven).
- **Trade-offs:** Each new report costs a session about one page read per source. Verdicts stay drafts until ollie accepts them (D-035, D-091). The session that wrote a claim often checks it too, so it is told to open the source again. A claim whose check ollie dismissed is not raised by the daily task again.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-044 and D-091).

## D-095 Free cash flow counts money spent on software, development and mines
- **Decision:** Free cash flow is operating cash flow less *all* payments for lasting assets: property, plant and equipment, and also software and other intangible assets, capitalised development, mine properties and capitalised exploration. The second group has its own line, `other_capital_expenditure`. Cash conversion, cash flow per share, the price check, capex to revenue (which starts a DCF), comparisons and forecast results all use it. Businesses bought stay out. Exploration a company charges to profit is already inside operating cash flow, so it is not taken off again.
- **Why:** Only property, plant and equipment was subtracted, so a company that builds its own software looked richer in cash than it is. For some, most of the reported free cash flow was money already spent on software. A gold miner's spending on opening its mines was left out the same way.
- **How stored accounts are read:** The payments were already copied, as printed, without a code. Orion recognises them by their printed label when it reads the accounts, so nothing is imported again and no stored figure changes. A line that carries the code decides over the labels.
- **Alternatives:** Import every file again with the new code (work for ollie, same figures); change the stored lines (rewrites what was imported); widen `capital_expenditure` itself (loses the split a reader may want).
- **Trade-offs:** An unusual label is missed until its file gives it the code. US accounts from the SEC count software and other intangible assets only when the company files them beside a plain property line; a broader line may already include them, so nothing is added to it. The monthly search over all US companies still uses property and equipment alone. Scores, and valuations started from now on, move for companies with large software or mine spending; saved valuations do not change.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-065).

## D-096 Companies ollie does not follow show the score their drafts give
- **Decision:** Companies has a section "Not on your watchlist": every company with research, a valuation or a score, saved or drafted, that ollie neither owns nor watches, with its code, sector and opportunity score, best first. Until ollie accepts the drafts, Orion works the score out from them as accepting them would, labels it "Draft score" and saves nothing. The company page shows the draft report, scores and valuation the same way. Claude can record a missing sector (`save_sectors`), never change one.
- **Why:** ollie asked to see what Claude found and how it scores. New finds had only drafts, so the ten large companies ollie named were the only ones with a number.
- **Alternatives:** Save the scores without asking (reverses D-035); show the drafts' judgements without a total (not what was asked, and hard to compare).
- **Trade-offs:** A draft score can change before it counts, so picks, alerts and the track record keep to saved scores.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change).

## D-097 Profit leaves out gains on investments when judging price, growth and cash
- **Decision:** The price check on a found company, and the quality score's EPS growth and cash conversion, use what the business itself earned (`businessProfit`): net income less the gains and losses on investments and disposals the report includes in profit before tax, after tax at the year's own rate. When that rate cannot be used (a loss, a tax credit, or over half), the gains come off in full. The price check still names the figure on reported profit when it differs.
- **Why:** A revalued shareholding brings in no cash and says nothing about next year. One company's reported profit more than doubled in a year on such a gain, which made it look half as dear, growing twice as fast and poor at turning profit into cash.
- **Alternatives:** Keep reported profit (misleads both ways); use the company's own "underlying" profit (each company defines it to suit itself).
- **Trade-offs:** `investment_gains` also holds shares of associates' profits, which are real but not from the business Orion scores. US accounts from the SEC carry no such line, so their profit is as reported. Net margin, return on equity and the figures that fill the comparable companies form stay on reported net income, as labelled. Scores move at the next daily refresh; saved valuations do not change.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-065).

## D-098 Term deposits and short-term investments count as cash
- **Decision:** Net debt, net debt to EBITDA, working capital, return on invested capital, and the cash a new valuation or comparable starts from, all use cash plus term deposits, marketable securities and other short-term investments held in current assets (`liquidFunds`). They have their own line, `short_term_investments`; the cash line stays as the report prints it. Money the report calls restricted, non-current deposits and shares in other companies do not count.
- **Why:** Many companies keep most of their spare money in deposits of over three months, which reports print outside cash. Such a company looked poorer, and its invested capital larger and its return lower, than it is.
- **How it is read:** Like D-095, stored accounts are recognised by their printed label, so nothing is imported again; a line that carries the code decides over the labels. US accounts take the first of five SEC tags the company uses, and when no annual report gives that year's figure, the comparison in a later quarterly report. A figure that does not fit inside current assets beside the cash is left out. Deposits another provider lists are not added to a cash line that may already hold them.
- **Alternatives:** Widen the cash line itself (no longer matches the report); count every financial asset (includes stakes that cannot be sold quickly).
- **Trade-offs:** An unusual label, such as "Financial assets", is missed until its file gives it the code. A US company that uses its own tag shows none. The cash runway (Appendix 4C and 5B) and the monthly search over all US companies are unchanged. Scores move at the next daily refresh; saved valuations do not change.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-065).

## D-099 "Once saved" and draft scores count everything that waits, copied accounts included
- **Decision:** What a score would rest on once ollie accepts what waits (`backedOnceSaved`, "That becomes ...% once everything ready is saved") is worked out from all of it: the score proposal, copied accounts, valuation, research and bear case. Draft scores (D-096) read the waiting accounts too, by the import's own rule that the newest report to give a year wins. A figure still missing with everything accepted says what is left to do, not "import the accounts".
- **Why:** Only the score proposal was counted, so a company with its valuation and accounts ready still read as "not enough evidence", and its draft score left out figures that pressing the button would add.
- **Alternatives:** Keep a rough count (sends Claude and ollie after evidence that is already there).
- **Trade-offs:** The company page does a little more work while something waits. Nothing is stored.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-084 and D-096).

## D-100 A case worth less than nothing counts as a share worth nothing
- **Decision:** Expected yearly returns, the fall to the worst case and the opportunity score count a value per share below zero as zero. Saved versions with such a case are read the same way, worked out from their own saved values; nothing stored changes. The value itself is still shown as it came out, with a caution.
- **Why:** A company that owes more than it is worth can wipe its shareholders out, but they owe nothing more. Orion refused to work out an expected return for such a company, so 17.5 of its opportunity score's 100 points counted as average. That flattered the riskiest companies.
- **Alternatives:** Keep refusing (hides the worst cases from the score); use the negative value (a loss no shareholder can make).
- **Trade-offs:** In practice such a company usually sells new shares cheaply before it fails, which the forecast should show as more shares. The probability-weighted value on the valuation page still includes the negative value.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-034, the same rule risked-project values already follow).

## D-101 EBITDA adds back write-downs of assets
- **Decision:** EBITDA is operating income plus depreciation, amortisation and write-downs (impairments) of the company's own goodwill, brands, software, plant and mines. They have their own line, `impairment`. Net debt to EBITDA and the EBITDA in comparable companies use it. Operating income, profit, returns on capital and interest cover stay as reported.
- **Why:** EBITDA is used to judge how much debt a company can carry, and a write-down is not paid in cash. One large company's EBITDA came out negative in a year of heavy write-downs, although its operations brought in billions, so Orion could not say how much debt it carries.
- **How it is read:** As in D-095, stored accounts are recognised by their printed label, and a line that carries the code decides. When both the income and the cash flow statement print the write-down, it counts once. A line that mixes it with restructuring or depreciation is not used.
- **Alternatives:** Keep it out (no figure in the years it matters most); take write-downs out of profit and returns too (hides money that was wasted).
- **Trade-offs:** Write-downs still show a price paid too high; the capital allocation judgement is where that counts. US accounts from the SEC do not get this line, because their depreciation total can already include it. Saved scores move at the next daily refresh.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-065). The US exception is replaced by D-107.

## D-102 One kind of long-term debt counts when a US company gives no whole
- **Decision:** When a US company's yearly accounts have no SEC tag for long-term debt as a whole, but exactly one tag for a kind of it (convertible notes, senior notes, a line of credit and so on), that is its long-term debt. With two or more kinds, or a figure larger than everything due after a year, it stays missing. Tags for the whole always win.
- **Why:** Of 2,850 US companies with sales over US$100 million in 2025, 118 give their long-term debt only this way. Their debt was missing or, for those that also give debt due within a year, too low, which makes a company look safer than it is.
- **How it was checked:** 97 companies give the whole and one kind. The two agree within 5% for 67; the kind is lower for 26 and higher for 4. Where the kind is lower the company has other debt and a tag for the whole, which wins.
- **Alternatives:** Add up several kinds (too high for 10 of the 25 companies where it can be checked, because kinds overlap); leave them all missing.
- **Trade-offs:** A few companies with other, untagged debt will still read too low. The search (D-080) keeps to tags for the whole and says when debt was not found.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-081).

## D-103 Interest paid in cash stands in when a US company gives no interest expense
- **Decision:** When a US company's yearly accounts have no interest expense (the SEC tag `InterestAndDebtExpense` now counts as one), Orion stores the interest the company says it paid in cash that year, with a label that says so. An interest expense always wins.
- **Why:** 1,748 of 2,850 US companies with sales over US$100 million give no interest expense under the tags Orion reads for 2025, often because they print only a net figure. Without it there is no interest cover, one of the financial strength measures in the quality score. Interest paid reaches about 1,270 of them.
- **How it was checked:** 948 companies give both. The two are within 25% for 738. What the score needs is whether profit covers interest comfortably: both figures put 560 of 591 profitable companies on the same side of 5 times.
- **Alternatives:** The net figure (includes interest earned, so it hides what is owed); narrower tags such as `InterestExpenseOther` (under half the true figure for 22 of 35).
- **Trade-offs:** Payments can fall in a different year from the cost, and notes that pay interest in shares or at the end show too little. In the first year of a large loan the cover can read too high.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-081).

## D-104 A loss year counts in return on capital
- **Decision:** In a year with a loss before tax, return on invested capital is operating income less the tax charged, if any, over average invested capital. A tax benefit is not counted. Before, the year was left blank, because a loss gives no tax rate. The effective tax rate itself stays blank.
- **Why:** The quality score averages return on capital over up to five years. Leaving out loss years made the average too high for exactly the companies that had them, and left others with too few years for a figure at all.
- **Alternatives:** Use the country's tax rate (invents a tax benefit the company may never get); keep loss years out (flatters them).
- **Trade-offs:** A large write-down pulls the average down for as long as it is inside the five years. That is meant: the money was spent and lost (D-101 adds write-downs back only to judge debt).
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; refines D-041).

## D-105 A fall into loss scores at the bottom, not as unknown
- **Decision:** In the quality score, growth in earnings or free cash flow per share from a positive first year to a zero or negative last year scores 0. So does net debt to EBITDA when a company owes more than its cash and its EBITDA is zero or negative. The score says why. Growth from a loss to a profit, and net cash with negative EBITDA, stay missing.
- **Why:** These were left missing, and a missing factor counts as average (5 of 10) with a wider range. A company that went from profit to loss scored better on growth than one that grew 5% a year.
- **Alternatives:** Compare averages of several years (smoother, but hides the newest year, and most companies have only four years stored); keep them missing.
- **Trade-offs:** One bad final year gives the lowest growth score, even when a write-down caused it. The next good year repairs it.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; refines D-041, with D-104).

## D-106 A price no growth can explain is a known answer
- **Decision:** The opportunity score compares the growth in Orion's base case with the growth today's price needs. When the price is above the value at every growth from -50% to 100% a year, the factor scores 0; when it is below the value at all of them, it scores 10. The score says why.
- **Why:** The factor was left missing, which counts as average. So the most overpriced shares were treated as fairly priced on the one factor that asks how much the price already assumes.
- **Alternatives:** Try growth beyond 100% a year (a number nobody believes, with the same score); keep it missing.
- **Trade-offs:** It relies on the base case's other figures, such as margins. If those are wrong the factor is wrong too, as before.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; refines D-079, with D-105).

## D-107 US write-downs are added back in EBITDA too
- **Decision:** The yearly accounts Orion stores for a US company now have the `impairment` line (D-101), read from SEC tags for write-downs of goodwill, brands, plant and leases. Only the largest tag of a year is used, because one can be the total of others. It is left out when the depreciation line rose by as much in the same year, since it then already holds the write-down.
- **Why:** D-101 left US accounts out for fear of counting a write-down twice. Counted on 2025 figures, that is rare: of 133 US companies with a large goodwill write-down, the depreciation line rose by as much in 7. Leaving it out turned EBITDA negative for 44 companies whose operations earned money, and since D-105 those with debt would score 0 for it.
- **Alternatives:** Add the tags together (counts goodwill twice where a total is given); keep US accounts out (wrong far more often).
- **Trade-offs:** When a company writes down several kinds and gives no total, only the largest is added back, so EBITDA is a little low. `AssetImpairmentCharges` can include a write-down that is not in operating income.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; replaces the US exception in D-101).

## D-108 A strong reaction to results is a signal, with no edge claimed
- **Decision:** When a company Orion has prices for reports results or guidance and its share moves 8% or more in one day on at least twice its usual trading, on the day of the notice or the next trading day, Orion records a signal: an opportunity when it rose, a warning when it fell. The estimate of what follows is centred on zero. Two notices about the same day's reaction give one signal.
- **Why:** The design asked for "volume with a reason" and "post-result drift". A big surprise means something in the accounts changed, which is a reason to read them. Studies up to 2004 found shares kept moving the same way; later work found that gone by 2006, except in the smallest companies.
- **Alternatives:** Use the old studies' gain (promises something that has probably disappeared); compare with the market's move that day (better, but needs an index price for every exchange first; at 8% it seldom matters).
- **Trade-offs:** Other news on the same day can cause the move, and on a day the whole market falls hard it can fire wrongly. The signal says so.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-054).

## D-109 Quarterly results of US companies are stored and compared
- **Decision:** From the SEC file Orion already downloads, it now also stores each single quarter's sales, operating income and net income for about three years. A fourth quarter, which companies seldom state, is worked out when read as the year less the other three, and labelled so. A signal fires when sales growth on a year earlier sped up by 5 points or more, and by at least a quarter of what it was, to at least 10%, and the operating margin widened by 3 points or more; the reverse of both warns. Companies that file quarters are read again from 25 days after each quarter ends, then every 14 days until the report is there.
- **Why:** Orion read yearly accounts only, so it could be blind to a turn in the business for a year. The design listed "earnings acceleration" and "margin inflection" as signals. The figures were in a file Orion already had.
- **Alternatives:** Add quarters to the scores (they are built and tested on years); one condition instead of two (fires on every large order or cost); also store quarterly cash flow and balance sheets (cash flow is given only for the year to date; later, if needed).
- **Trade-offs:** The signal comes days or weeks after the results. A write-down shows as a fall in margin; the signal says to check. Scores, ratios and valuations still use years. A research review date now follows the quarterly rhythm of these companies.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-054).

## D-110 A found company that is slowing down is researched after the others
- **Decision:** Each newly found US company shows how its newest quarter went against a year earlier, on Discover and in list_new_companies. A found company whose newest quarter turned down (D-109's rule) goes after the other found ones in the research order. Companies ollie asked for keep their place, and nothing is removed.
- **Why:** The monthly search reads full years, so a company can rank high on a year that is already over. In a trial on real data, 4 of the 13 found companies with quarters were slowing down. Research sessions are scarce.
- **Alternatives:** Take them off the list (one bad quarter can be a one-off, and a fall can make a good company cheap); mix it into the ranking score (hides the reason).
- **Trade-offs:** A slowing company that is now cheap waits longer. ASX and foreign companies have no quarters here, so they are treated as not slowing.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; refines D-077).

## D-111 Warnings of the daily scan become alerts for companies ollie owns or watches
- **Decision:** A warning the daily scan records for an owned or watched company raises one alert in the risk check: a quarter turning down, a strong fall at results, report wording or tone, a stopped trial, a serious recall, a mining lease ended. It gives what happened and why it may not matter, and counts as notable, never act now. Warnings that already had an alert (directors selling, short positions, late reports, auditor changes, class actions, withdrawn figures) are not repeated.
- **Why:** These warnings were stored but only shown on the company's own page, so ollie would see one only by opening that page.
- **Alternatives:** Alert on every signal, good ones too (Discover and the picks already carry those); treat them as act now (no study supports acting on them alone).
- **Trade-offs:** A few more alerts, most of them during reporting season.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-054).

## D-112 Work on companies ollie does not follow can go out of date too
- **Decision:** The "changed since the research" queue covers every company with accepted research, a valuation or a score, not only owned and watched ones. A company ollie turned down and does not follow is left out.
- **Why:** Orion's picks can come from companies ollie neither owns nor watches. New results or a big price move there left an old valuation behind the score with nothing asking for it to be redone.
- **Alternatives:** Add every researched company to a watchlist (fills ollie's own lists with companies they did not choose).
- **Trade-offs:** A longer queue. ASX announcements are still read only for followed companies, so an unfollowed ASX company is flagged by its price move, and US ones by their SEC filings as well.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-068).

## D-113 News after a new company's drafts sends the case back to Claude
- **Decision:** When results or a big announcement come out after a new company's waiting valuation was drafted, its next step goes back to Claude, who reads the news and saves the drafts again. Only then is it shown to ollie as ready. A price move does not count, since a case is accepted at the newest price.
- **Why:** Drafts can wait for weeks, and one press accepts the whole case. Accepting numbers written before new results would store an old view as ollie's own.
- **Alternatives:** Show a warning beside the button (leaves ollie to redo the work or accept it anyway).
- **Trade-offs:** Small news marked as big sends a case back for nothing. News on the day of the draft is not caught. ASX announcements are read only for followed companies, so this mostly covers US ones.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-112).

## D-114 The last four quarters against the last full year
- **Decision:** For US companies, the last four quarters are added up when they run past the last full year, and shown beside it on Discover and in the connector's figures. When their operating profit is below the year's, the research order counts only the share of last year's return that is left. Scores and the morning search still use full years.
- **Why:** Late in a company's year its annual accounts can be more than a year old, so a price can look cheap against a profit that has since gone, and a forecast can start from the wrong base.
- **Alternatives:** Work out the price multiple on the four quarters (their profit still includes gains on investments, which the yearly figure leaves out, D-097); use them in the scores (no quarterly cash flow or balance sheet is stored).
- **Trade-offs:** One more line per found company. Nothing for ASX companies, which report half-years.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; refines D-077 and D-110).

## D-115 A pick waits when news came out after its valuation
- **Decision:** A company cannot be a buy candidate or a special situation, and so cannot be one of Orion's picks, while results or a big announcement are newer than its valuation. The reason names the news, and an alert that a price fell below its value says the same. A new valuation clears it, or ollie agreeing that an announcement (not results) changes nothing. The score itself does not change.
- **Why:** Scores read the newest price every day but the valuation only when it is redone. A share that fell on a profit warning looked cheaper than ever against values worked out before the warning, and Orion could have announced it as a new pick.
- **Alternatives:** Lower the score (a made-up amount); show a warning on the card only (the alert about a new pick would still go out).
- **Trade-offs:** A real bargain waits until Claude has redone the valuation. News Orion cannot read, such as announcements of ASX companies ollie does not follow, does not hold a pick back.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-041 and D-073).

## D-116 A heavy one-day fall counts as news Orion has not read
- **Decision:** For the hold in D-115, a fall of 10% or more in one day on at least three times the usual trading counts as news when Orion holds no announcement to explain it. A new valuation clears it, or ollie agreeing to Claude's note on what happened.
- **Why:** Announcements of ASX companies ollie does not follow are not read (the free allowance is small), and those are the smaller companies the research threads find. Their bad news still shows in the price and the trading.
- **Alternatives:** Read every found company's announcements (uses up the free allowance); hold on any 10% fall (small shares drift that far on nothing, and a lower price is what a buyer waits for).
- **Trade-offs:** Bad news that leaks out over several days is missed. Closes without a stored volume say nothing.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-115).

## D-117 Prices take turns once there are more companies than calls
- **Decision:** The 18 price calls each morning go to holdings first, every day, and then to the company longest without a new price, starting with those that have none. Having research only decides between equals. Companies pinned to "universe" stay last. A company the provider returned nothing for counts from the day it was last asked about, and a holding that has never had a price gives up its first place for a week.
- **Why:** Researched companies used to come before watched and newly found ones every day. With more of them than calls, watched companies would never have been priced again, and the companies the morning search finds would have had no price to be valued at.
- **Alternatives:** EODHD's paid plan (no spending yet, D-018); a second free source (FMP's terms forbid storing its data, D-092).
- **Trade-offs:** With 40 companies, one ollie does not own is priced about every third day, and its score and alerts use that price. A search that finds many companies delays the others by a day.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; replaces the price order of issue #253).

## D-118 A pick needs a recent price that can be compared with its value
- **Decision:** A company cannot be a buy candidate or a special situation while its newest price is more than 14 days old. A move of 25% or more between two closes on less than twice the usual trading also counts as news since the valuation (D-115): it holds a pick back and is named in the alert that a price fell below its value. Only a new valuation clears that one.
- **Why:** With more companies than price calls (D-117), a price can stop arriving without anyone noticing, and a pick at an old price cannot be bought. Orion reads splits only for shares ollie has traded, so a two for one split of any other company would have halved its price against an unchanged value per share and looked like a bargain.
- **Alternatives:** Read splits for every company (more calls from a free plan that has none to spare); correct the values for a guessed split (a wrong guess is worse than waiting).
- **Trade-offs:** Splits smaller than about four for three are not noticed, and a real jump on quiet trading waits for a new valuation. In the prices stored on 29 December, no move of 25% or more would have been held back.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-115 to D-117).

## D-119 Look for a split when a price jumps with nothing to explain it
- **Decision:** The daily data check flags a move of 25% or more between two closes (it was 40%) unless a split is recorded or trading was at least twice the usual in shares and in money (it was three times). On Sundays, after the companies ollie has traded, Orion asks its price source for the splits of every flagged company. A recorded split clears the flag.
- **Why:** Splits were read only for shares ollie has traded. Picks, signals and forecasts on any other company would have measured a two for one split as a 50% loss, and the proof period rests on those records. The old limit also missed three for two splits.
- **Alternatives:** Read splits for every followed company every week (two calls each from the 20 a day the free plan gives).
- **Trade-offs:** A split can stay unknown for up to a week. A flag that turns out not to be a split costs two of Sunday's spare calls each week it stays open.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-118).

## D-120 Read dividends for every company with a forecast, pick or decision to measure
- **Decision:** Sunday's spare calls, after the companies ollie has traded and those with an unexplained price jump, go to companies with a stored forecast, a recorded pick or a recorded decision (and the index fund each is held against), the longest since last asked first. They are read from the day of the first one.
- **Why:** A forecast is measured on price plus dividends, but dividends were read only for shares ollie has traded, so most companies with forecasts would have been marked as earning less than they did.
- **Alternatives:** Read them on the day a forecast is measured (many fall due on the same day, more than the free plan's calls).
- **Trade-offs:** With a few companies a Sunday, each one is read about once a month, which is soon enough for forecasts of a year or more.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-119).

## D-121 Compare returns with an index fund that keeps its dividends
- **Decision:** An index fund's return puts each dividend back into the fund at the close of its ex-date, and follows its splits. Orion reads them on Sundays from the day before the portfolio's first trade. Until the whole period has been read, the comparison uses the price only and says "before dividends".
- **Why:** The portfolio's own return counts its dividends, so a price-only index was too easy to beat, by about its dividend yield each year.
- **Alternatives:** An accumulation index (licensed); the data provider's adjusted closes (they change after every dividend, and stored ones are not read again).
- **Trade-offs:** Franking credits are left out on both sides. A dividend can be missing for up to three weeks after it is paid.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-120).

## D-122 Dividends count on both sides of a comparison or on neither
- **Decision:** When a pick, a signal or a decision is measured against an index fund, dividends count only if Orion has read them for both over the whole time. Otherwise both are measured on price alone (splits always count). A forecast that resolves on a price is never rewritten, so it waits up to 60 days for its dividends to be read, then resolves and records that they were not.
- **Why:** Since D-120 the index funds' dividends are read before those of most companies. Counting them on one side only would have made picks and signals look worse than they were, and before that a traded company looked better.
- **Alternatives:** Read dividends for every company with a signal (more calls than the free plan leaves).
- **Trade-offs:** The same pick's figures can move a little once its dividends have been read.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-120 and D-121).

## D-123 A source that keeps failing is reported even when its job finishes
- **Decision:** Job health also reads what each step of a job answered. A source that has failed every time since it last worked, at least twice and over 20 hours or more, is listed under "Needs fixing" on Settings and in the late-data line on Today, once per source, with the reason. Per-company steps count as one source that is down only when every company fails.
- **Why:** The ABS stopped answering on 23 December 2026 and nobody was told for six days, because each hourly job caught the error, noted it and counted as working.
  The daily scan of US insider buying had the same fault: without a list of tickers it found zero filings and looked like a quiet day, so it now says it had nothing to match against.
- **Alternatives:** Make the job fail when one source does (its other sources would be read again on every retry).
- **Trade-offs:** The history covers 14 days, so a longer outage shows the start of that window as its first day.
- **Date:** 2026-12-29. **Status:** Decided.

## D-124 A warning counts as new when Orion first receives it
- **Decision:** Filing red flags (late reports, auditor changes, withdrawn figures, class actions, new substantial holders, changed wording or tone) become signals and alerts when they were filed recently, as before, or when Orion itself first stored them recently and they are at most 45 days old. A quiet release time still counts only in the week it happened.
- **Why:** NVIDIA told SEC on 4 December 2026 that its quarterly report would be late. Orion first loaded its filings on 24 December, when the notice was already past the 14 days for signals and 7 for alerts, so ollie, who watches it, was never told. Every company added later would have the same blind spot. In Orion's own test (D-059) shares lagged for a year after a late report, so three weeks old is not too old.
- **Also:** "Not enough evidence" now names the score that is short and where the missing items are listed. Six of the ten scored companies had an opportunity score with good evidence and only lacked a quality score, and the text said the opposite.
- **Trade-offs:** 45 days covers what Orion loads for a new US company (30 days) and a slow start; older flags stay on the company's timeline only.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change).

## D-125 A newer report can be accepted with one press too
- **Decision:** On "Waiting for you", a newer version of a report ollie already accepted is accepted with the same button as the rest of that company's work. The card shows the new summary and what changed since the version ollie accepted. That text is saved with the version. It joins what every draft since then says it changed, newest first; a draft that does not say gives its summary. Replaces the last sentence of D-071's decision, which sent a newer report to its own page.
- **Why:** That page was there so the version would say what changed. The reports now say so themselves, so ollie was only passing on text Claude wrote, one page and several taps for each company. The page also filled in only the newest draft's own changes, although ollie had skipped up to four drafts before it.
- **Alternatives:** Keep the page for every newer report (ten were waiting on 29 December); accept them automatically (breaks D-035, drafts only).
- **Trade-offs:** Easier to accept without reading. The card shows the summary and the changes first, links the report, and an accepted version stays in the history. The page is still there for changing the text or the review date.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change).

## D-126 An announced sale by founders or directors is a warning, read from its title
- **Decision:** When an ASX company announces that its founders, directors or executives sold shares, Orion raises the `director_selling` warning and an alert from the title alone. It is the same story as the directors' own Appendix 3Y notices, so there is one signal and one alert a month for both. Titles about sale facilities, small parcels, takeovers, employee plans or purchases are left out.
- **Why:** Pro Medicus announced on 23 December 2026 that its two founders each sold 755,000 shares. Orion stored the announcement but raised nothing. Its rule reads only the directors' notices, and one of those could not be read. The largest sales are the ones most often announced and most often done as block trades, which the notice reader leaves alone.
- **Alternatives:** Read the announcement itself (6 of 500 free credits each, none left until January); wait for the notices.
- **Trade-offs:** A title gives no value, so a small sale that a company chose to announce also counts. The study behind the signal covers directors' trades in large Australian companies (`signal-effects.ts`).
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change).

## D-127 Orion says when it has stopped reading ASX announcements
- **Decision:** When FinancialFilings' free credits for the month run low, the announcement job now reports a failure ("out of credits") instead of a skip. Data status, Today and the daily digest then say since when no announcement was read, and that silence is not good news. It shows after two runs, without the 20 hours other sources get, because a spent allowance does not mend within the day.
- **Why:** The credits ran out on 25 December 2026. The job "succeeded" every hour while reading nothing, so nothing in Orion said that company news had stopped. NEXTDC's board rejected a proposal from its largest holder on 29 December and Orion did not have the announcement.
- **Alternatives:** Pay for more credits (no money is spent before the proof gate); read asx.com.au (its terms forbid it).
- **Trade-offs:** The line stays on Today until the credits renew. A pause longer than two weeks leaves a gap, because the catch-up reads 14 days (45 since D-139).
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change).

## D-128 A company with late or withdrawn accounts is not opened as a find
- **Decision:** The monthly search passes over a US company that told SEC in the past 365 days that a 10-K, 10-Q or 20-F would be late, or that past figures can no longer be relied on, and opens the next one instead. The run reports how many it passed over. A change of auditor alone does not leave a company out. The filings of companies Orion found are now read every day like those of followed ones, after them; these notices are stored up to a year back (other filings: 30 days); and Claude is handed them before it writes a report on the company.
- **Why:** The search ranks companies on their SEC figures, so late or withdrawn figures undo the reason for the find. In Orion's own test (D-059) shares lagged the index by 11% to 27% in the year after a late report. The insider scan already put such companies last (D-060); the main search never looked.
- **Alternatives:** Open them with a caution (Claude's research time is the bottleneck, and a list of 15 always has a next company); leave out auditor changes too (they mattered only at small companies).
- **Trade-offs:** Some companies with a harmless delay are skipped for up to a year; ollie can still add any of them. If SEC cannot be read, the company is kept.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change).

## D-129 Only the newest draft of each kind waits for ollie
- **Decision:** Saving a valuation draft sets aside the one still waiting for the same company, as scores and theses already did, and an accounts file replaces a waiting one for the same company and years. Older valuation drafts stored before this are hidden and set aside once the newest is decided. The connector tool `withdraw_draft` lets Claude take back a valuation, score, thesis or accounts draft by its id, with a reason. Reports and cases against keep their versions: only the newest is shown.
- **Why:** On 29 December 2026 nine companies had two or more valuations waiting, MotorCycle Holdings four. The page showed the newest, but accepting it would have brought up the one before, each to be dismissed by hand.
- **Alternatives:** Delete old drafts (loses the history); let Claude withdraw reports too (their status has no "set aside", and a newer version already takes over).
- **Trade-offs:** Two different valuations of one company can't wait side by side. A draft taken back stays in the database and the audit log.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change).

## D-130 A split is not dilution, and a consolidation is not a buyback
- **Decision:** When a company's yearly share count rises by half or more, or falls by a third or more, and shareholders' equity did not move by at least a quarter of what that would suggest (after the year's own profit), Orion treats it as a split or consolidation (`looksLikeSplit`). Growth per share and share count growth then start with the year of the split. The cheap-company search leaves its new-shares figure unknown, and the turnaround check does not count falling shares. When equity is missing or negative the count is used as reported.
- **Why:** SEC accounts restate only the years in the newest report. NVIDIA's stored count goes from 2,535 million in FY2022 to 25,070 million in FY2023, so its earnings per share were compared across a ten for one split. A one for ten consolidation, common at failing companies, passed as shares being bought back.
- **Alternatives:** Adjust the old counts by a guessed ratio (a wrong guess is worse than a shorter history, as in D-118); read splits from the price source (they are read only for traded or flagged companies).
- **Trade-offs:** Growth is measured over fewer years after a split. Splits smaller than three for two are not seen. The results of earlier backtests were measured without this rule. Saved scores keep the figures they were made with.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change).

## D-131 One press accepts everything waiting for a company
- **Decision:** On Waiting for you, each company has one card with everything prepared for it: accounts, report, valuation, case against and scores. One press accepts them in the order they build on each other (`acceptCase`, as for new companies in D-071), then its saved scores are worked out again. A company where only accounts or only scores wait stays in that list, which has one press for all. Accounts that fail Orion's checks stay apart. Reasons for owning, checked claims, links and news notes keep their own press.
- **Why:** A company's scores and accounts sat in separate lists below its report and valuation, so deciding on one company took up to three places. The scores read the valuation and the accounts, so saving the scores first gave a figure without them.
- **Alternatives:** One press for every company at once (too much accepted unread); include reasons for owning (those are ollie's own words to approve, one at a time).
- **Trade-offs:** To accept only part of a company's work, open that part from its link and save it there. When a newer report waits too, the draft score shown leaves it out, and the card says so.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change).

## D-132 A foreign company's share count is not multiplied by its US price
- **Decision:** When the share count comes from a 20-F, Orion shows no price-to-profit figure for the company, leaves it out of peer comparisons with the reason, and tells whoever researches it to read the ratio on the cover of the 20-F and divide the share count by it. Canadian companies (40-F) list their ordinary shares and are treated like US ones.
- **Why:** The share traded in New York can be a depositary share that stands for several ordinary shares, while the accounts count the ordinary ones. Multiplying the two makes the company look several times too dear, or too cheap when a traded share is part of an ordinary one. SEC's figures do not give the ratio.
- **Alternatives:** Guess from the ticker (not reliable); a table of ratios kept by hand (goes stale without a sign).
- **Trade-offs:** Foreign companies that list their ordinary shares lose the quick figure too. A foreign company that files a 10-K is not caught.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change).

## D-133 Cash is read from the cash flow total when a company gives no cash line
- **Decision:** When SEC's data has no plain cash line for a year, Orion reads the cash flow statement's closing total and takes off the restricted cash the company names. The line says where it came from. It is used only for a company with current assets, so not for most banks and insurers, and never when it would exceed them.
- **Why:** Of 2,851 US companies with sales of US$100m or more in 2025, 299 have no plain cash line, so their net debt and return on capital were blank and the score rested on fewer facts. Among companies that give both, the result is within 1% of the cash line for 94% of those naming no restricted cash and 74% of those that do, and within 10% for 97% and 85%.
- **Alternatives:** Leave it blank (loses the debt check); use the total as it is (counts money held for others as the company's own).
- **Trade-offs:** Restricted cash a company does not name stays in the figure. The market-wide search still uses only the plain line.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change).

## D-134 Orion reads web pages for Claude's research
- **Decision:** A read-only connector tool, `read_web_page`, opens one web page or sec.gov filing when Claude asks and returns the lines that hold given terms, or the text in parts, and the page's links if wanted. It shares one careful door with `read_report_pages`: https only, every redirect checked, robots.txt respected for Orion and also for Claude's own name, one request a second to a site, at most 20 MB, and never asx.com.au, its document site or fnarena.com. SEC gets the contact name it asks for; no other site does. Nothing is stored.
- **Why:** Claude's own web reader allows 100 pages an hour, shared by every research thread, and shortens long filings. Researching companies all day runs into that limit.
- **Alternatives:** A paid reading or search service (costs money); a headless browser on the server (heavy, and used to get round blocks); reading only on ollie's computer (only when it is on).
- **Trade-offs:** Pages built by scripts have no text to read, and some sites turn away servers. For those Claude still uses its own reader. It does not search the web.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-089).

## D-135 Claude searches US filings through SEC's own free search
- **Decision:** A read-only connector tool, `search_us_filings`, searches the words of every SEC filing since 2001, for one company or all, and returns document addresses that `read_web_page` opens. It sends SEC the contact name it asks for. Nothing is stored. Claude keeps its own web search for everything else.
- **Why:** What customers, suppliers and rivals say about a company in their own filings is among the best evidence there is, and a general web search rarely finds it. SEC's search is free, public and needs no account.
- **Alternatives:** A general web search service: all the free ones need an account or, for Keenable's version without one, send what is being researched to an outside company under its terms, so that is ollie's to agree to. GDELT's free news index did not answer from a server in three tries. Reading a search engine's result pages breaks their terms.
- **Trade-offs:** US-registered companies only. SEC does not document this address, so it can change; the tool then says so instead of giving nothing.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-134).

## D-136 Orion keeps what other companies' US filings say about the ones ollie follows
- **Decision:** A daily job searches the last week of US reports and announcements for the name of every held or watched company, reads the documents that match and stores who named it with the sentence, as a routine event with its link. No signal, score or alert comes from it.
- **Why:** Customers, suppliers and rivals often say something first, and for ASX companies this needs none of the limited announcement credits. A test on 13 well-known companies over two separate weeks gave 13 mentions, one of them wrong (a product with the same name; now passed over).
- **Alternatives:** Only searching when Claude researches (D-135): misses news between reports. A signal per mention: nobody has measured what one is worth.
- **Trade-offs:** US filings only. Single-word names are matched strictly, so some mentions are missed. Companies named by more than ten filers a week are passed over. SEC's search sometimes fails; the week's overlap covers it.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; builds on D-135).

## D-137 Coming results are expected 52 weeks after last year's, and US results on the day they are announced
- **Decision:** For a US company the calendar expects results on the day it announces them (an 8-K under item 2.02), read from the SEC filing lists Orion already stores, in place of the later deadline for the 10-K or 10-Q. Every expected date is last year's plus 52 weeks, so the weekday stays the same. A quarter with no announcement last year still shows the report's own date.
- **Why:** The shares move when results are announced, up to 22 days before the report. Of 30 past US results, 52 weeks was right to the day for 15 and within a week for 29; the same calendar date was right for 1.
- **Alternatives:** A paid earnings calendar (costs money). FMP's free one covers a few US companies and may not be kept.
- **Trade-offs:** Still an expectation, and labelled so; a date ollie types in wins. The 52-week rule was measured on US companies only; for ASX companies it rests on the same habit of keeping the weekday.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change).

## D-138 Dates in accepted research go on the calendar by themselves
- **Decision:** The dated events in the newest report ollie accepted appear on Coming up, in reminders and in the briefing without being copied over one by one. A results day the company has announced replaces the expected one; one the research worked out replaces only a bare legal deadline, not last year's pattern (D-137); a date ollie typed in wins over both. A draft's dates stay off until it is accepted, and a newer accepted report replaces the older one's dates.
- **Why:** Accepting a report already says ollie trusts it. One more press for each date is easy to miss, and then the calendar misses court dates, trial results and announced results days that Orion already knows.
- **Trade-offs:** Dates the research gives as a month sit on the first of it and say so. "Add to calendar" stays on drafts, for a date wanted before the report is accepted.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change).

## D-139 After a pause, ASX announcements are read from where Orion stopped, up to 45 days back
- **Decision:** Each run of the announcement sync records how far it read, and the next one goes on from there, or from the newest announcement it kept if that is later. After a pause it goes back up to 45 days instead of 14. Replaces the 14 days in D-127.
- **Why:** The free credits ran out on 25 December 2026 and FinancialFilings does not publish when they renew. If that is a month after sign-up, 14 days would have lost about 12 days of announcements for good. A run also resumed from the last announcement it kept, so after 500 filings with none from a followed company it would have read the same ones again every hour.
- **Alternatives:** Read the companies' own investor pages daily. Tested on eight on 29 December: three listed dated announcements in a form Orion can read (CSL, Aristocrat, Capricorn Metals), and Capricorn's stopped on 4 December. The others build the list with scripts, take it from the ASX (whose terms forbid robots), show no dates or only results, or turn servers away.
- **Trade-offs:** A month's catch-up is estimated at about 100 of the 500 credits, from 13 pages for the three days to 25 December, spread over two or three days of hourly runs.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change).

## D-140 The growth a price needs is the lowest growth that reaches it
- **Decision:** To find the growth a price assumes, Orion walks from -50% to 100% a year in steps of 5 points and takes the first place the value climbs to the price. When the value starts above the price and only drops to it at high growth, the price is counted as below the value (the top score of D-106), provided the base case's growth sits below that drop. Otherwise the factor stays missing.
- **Why:** The search compared only the two ends of the range. For a business with thin margins, value rises with growth and then collapses at growth nobody expects, because stock and plant cost more than the extra profit. Both ends were then below the price, so Orion said "no growth gives this price" for three of the cheapest companies researched, and the missing factor counted as average. In one draft it took the collapse, at 75% growth, for what the price needed, which would have scored a cheap share as very expensive.
- **Alternatives:** Search a narrower range such as -20% to 30% (still fails for some, and loses real answers outside it).
- **Trade-offs:** A crossing that lies inside one 5-point step can be missed; the value then only just touches the price. Of 58 answers from the waiting valuations, 50 are unchanged and 8 were wrong or missing before.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; refines D-106).

## D-141 A fact that was looked for and has no source says so
- **Decision:** A score proposal can list factors Claude looked for and found no source to cite for, each with where it looked. The company page shows them under "Looked for, no source found", they are kept from one proposal to the next until the factor is filled, and Claude is not asked for them again for 120 days. They still count as missing in the score.
- **Why:** The list of missing evidence (D-084) said "Claude: look it up" for facts several sessions had already searched for, such as a small company's market share. Each new session repeated the search, and ollie could not tell a gap nobody had looked at from one with no answer.
- **Alternatives:** Leave it in the proposal's notes (nobody reads them by factor); fill the gap with a middle score (invents evidence).
- **Trade-offs:** A source that appears within the 120 days is noticed only if someone happens on it. 120 days covers the next half-year report for most companies.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; refines D-084).

## D-142 A valuation 50 times away from the share price is refused
- **Decision:** Claude's proposed valuation is not saved when the base value is more than 50 times the share price, or the bull value less than a fiftieth of it. The message shows what the whole company would cost at the shares given and names the usual causes.
- **Why:** Accounts are entered in millions and shares as a full count. One proposal gave its share count in millions and valued a share at about 1.5 million times its price. Nothing failed, and only the author's own second look caught it.
- **Alternatives:** Compare with the share count in the stored accounts (missing for the new, small companies where the mistake is likeliest).
- **Trade-offs:** A mistake of less than 50 times passes. The other 28 valuations waiting at the time all put the base value between 0.35 and 1.8 times the price.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change).

## D-143 Dismissing drafts stops the asking and deletes nothing
- **Decision:** On Waiting for you, one press on a company's card dismisses everything waiting for it. The drafts are recorded in `set_aside_drafts` and the screen, with the rows that lead to it, stops asking about them. The drafts stay where they are and can still be opened and accepted from the company's page. Undo is on the card, and later under Dismissed at the foot of the screen. A newer draft has a new id, so it is asked about as usual. The closed card shows what a decision needs (worth against price, case against, draft score), so accepting or dismissing does not need it opened. Extends D-131.
- **Why:** On 29 December 2026 about 90 drafts waited across 18 companies. The card had no way to say no: a report or a case against could only be deleted, from its own page.
- **Alternatives:** Discard each draft through its own table (reports and cases against have no such status, so one press would have deleted them for good); hide for a set time (they would come back unasked).
- **Trade-offs:** A dismissed draft still counts in the draft score shown on Companies. Accepting without opening makes it easier to accept unread, so the card names the case against and the worst case beside the button.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change).

## D-144 Not on your watchlist shows the newest research first
- **Decision:** The list on Companies is ordered by when the newest report, valuation or score proposal was saved, and each row says the day beside the sector. Changes only the order set in D-096. Today, Discover and the weekly briefing still name the best score.
- **Why:** Claude researches companies around the clock, so the question on opening the list is what is new. Under best-first, new work that had no score yet sat at the bottom, folded away.
- **Alternatives:** Keep best first with a "new" label (new rows stay folded); a switch between the two orders (one more thing to press; add it if ollie misses the old order).
- **Trade-offs:** The best score is no longer at the top of this list.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change).

## D-145 A US company that says nothing about borrowings has none, unless something in its accounts points to debt
- **Decision:** When a US company's annual accounts give no borrowings line, Orion stores current and long-term borrowings as zero, labelled "None reported (nothing in the accounts points to borrowings)". It does so only if the year shows no balance under any other debt tag, no debt drawn or repaid above 1% of total assets, and no interest above 0.1% of total assets. Banks and insurers are left out. Otherwise the figure stays missing.
- **Why:** Companies without debt mostly leave the line out instead of writing zero. Orion then had no return on capital, net debt or interest cover for them, and a missing factor counts as average, so the companies with the cleanest balance sheets lost the points they had earned. Of 2,386 US companies with sales of US$100m or more, 381 give no debt line.
- **Alternatives:** Read more debt tags: 16 tried, and together they reach only 55 more companies, often with a zero or one part of the debt. Leave it missing.
- **Trade-offs:** Measured on 29 December 2026: of 250 companies without a debt line, 163 are now read as debt-free. Of 250 companies that owe more than 1% of their assets, with their debt lines taken out, none was. A company that names its debt only in words of its own and pays almost no interest would still be misread.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; extends D-081 and D-102).

## D-146 The quality score counts a year's return on capital on at least a tenth of sales, and as no more than 50%
- **Decision:** For the two return-on-capital factors of the quality score, a year's invested capital counts as at least 10% of its sales, and its return as between -50% and 50%. The ratio shown on the company page is unchanged. When either limit was used, the factor's source says so.
- **Why:** Some of the best businesses need almost no capital, or run on money customers pay in advance. Their invested capital is near or below zero, so the return was missing (3 of the 15 companies in the 29 December search rehearsal) or swung by hundreds of points from small changes in cash, which scored as unstable.
- **Alternatives:** Give full marks whenever capital is below zero (rewards a company that lost its capital and now barely breaks even). Leave it missing (counts as average).
- **Trade-offs:** With capital at a tenth of sales, an after-tax margin of 1% scores as a 10% return and 2% as 20%, the top mark for most companies. A company with real capital under 10% of sales, such as some distributors, shows a lower return in the score than in its ratios. Both limits are judgements, not measured.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; refines D-104).

## D-147 The monthly search counts a company with no debt figure and no interest as debt-free
- **Decision:** The search and the whole-market screen read six interest lines for the latest year. A company with no debt figure whose interest, under every one of them, is at most 0.1% of its total assets counts as having no debt. If any of the six lists could not be read, the debt stays missing, as before.
- **Why:** Debt to equity is a fifth of the first screen. A company that owes nothing mostly gives no debt line (D-145), so it got an average mark where it had earned the full one, and the search ranked companies with a clean balance sheet too low.
- **Backtest (same day, "Backtest" workflow, part `prescreen`, base years 2016-2021, figures two years later):** the rule changes 7 to 15 of the best 30. The companies it lets in grew faster than the ones it pushes out in five of the six years, kept a higher margin in three, and had positive free cash flow about as often. So the picks are at least as good, not clearly better. Share-price returns are not tested.
- **Alternatives:** Use the fuller rule of D-145 here too (it needs each company's whole accounts, 2,400 downloads a search). Also read debt repayments: five more lists for a small gain.
- **Trade-offs:** Measured on 29 December 2026: 310 of 381 silent companies count as debt-free. Of 1,632 companies that owe more than a tenth of their assets, 66 (4%) show no interest and would be misread if they also gave no debt line, which few do. The full accounts, read right after a company is found, correct it.
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change; builds on D-145).

## D-148 Profit before tax is worked out where a US company leaves it out
- **Decision:** When a US company gives no profit before tax, Orion stores its home and foreign parts added up, or else the profit after tax from continuing business plus the tax. The line's label says Orion worked it out.
- **Why:** 174 of 2,851 larger US companies give none for 2025. Their tax rate, and so their return on capital, went missing: in the 29 December search rehearsals it was missing in one of the last five years for up to 5 of the 15 companies found.
- **Trade-offs:** It reaches 104 of the 174. Among companies that give both, the parts add up to within 1% for 98%, and profit plus tax is within 1% for 90% and within 20% for 96%. Most of the rest earn part of their profit through associates. It is used for the tax rate, where a small gap matters little.
- **Alternatives:** Leave it missing (counts as average).
- **Date:** 2026-12-29. **Status:** Decided (free and easy to change).

## D-149 A share count that is a thousand or a million times too small is corrected from the earnings per share
- **Decision:** When a US filer's profit divided by its earnings per share is about a thousand (or a million) times its stated diluted share count, Orion multiplies the count by that. "About" means between half and twice. Without earnings per share, or with any other gap, the count stays as filed.
- **Why:** Two of the 15 companies found on 30 December 2026 gave the count in thousands but tagged it as whole shares, so one showed as priced at 0.0 times its profit.
- **Alternatives:** Hide the count when it looks wrong (no valuation multiples for a company whose accounts say enough). Compare with the count on the report's cover (not always one figure when there are several share classes).
- **Trade-offs:** The result is as exact as the filed count. A company that files both the count and the earnings per share wrongly is not caught.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change).

## D-150 What outside owners and preferred holders have is its own balance sheet line
- **Decision:** A new line, `other_equity_claims`, holds minority interests plus redeemable preferred shares shown between liabilities and equity. US accounts fill it from SEC tags, and the ASX accounts template asks for minority interests. The data check counts it when it tests whether a balance sheet adds up.
- **Why:** These holders own part of the business, so a value per ordinary share must leave their part out, and Orion showed nothing about them. Ten balance sheets were also flagged as not adding up on 30 December 2026, nearly all because of this.
- **Trade-offs:** The amount is the book figure; the stake can be worth more. It is the starting value for "other claims" in a new valuation, which whoever writes the valuation can change.
- **Alternatives:** Allow a wider gap in the check (hides real errors).
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change).

## D-151 US closes come from Tiingo's free plan once ollie has a key
- **Decision:** With a `TIINGO_API_KEY` in Vercel, the morning price job reads US shares from Tiingo (at most 45 calls a run) and leaves EODHD's 18 calls to the ASX. If Tiingo refuses the key or its limit is reached, US shares go back to EODHD that day. Without a key nothing changes.
- **Why:** On 30 December 2026 45 companies needed a price and EODHD's free plan allows 20 calls a day, so most were priced every third day and 10 of the 15 newly found companies had none. About half are US companies.
- **Alternatives:** EODHD's paid plan (no spending yet, D-018); FMP (its terms forbid storing the data, D-092).
- **Trade-offs:** ollie has to open one more free account. The free plan is for personal use only, so a second user needs a key of their own. It covers no ASX shares.
- **Date:** 2026-12-30. **Status:** Built; waits for ollie's free account (extends D-030 and D-117).

## D-153 Finance leases of US companies count as borrowings
- **Decision:** A new line, `finance_leases`, holds what a US company still owes on finance leases, read from SEC tags. Net debt, debt to equity, return on capital, the starting debt of a valuation and peer comparisons count it with borrowings. Operating leases, such as ordinary rent, stay out. ASX accounts are unchanged: they print one figure for all leases, which mixes the two.
- **Why:** The cost of a finance lease sits in interest and depreciation, so EBITDA and free cash flow leave it out. Leaving out the debt as well made such a company look better than it is. On 30 December 2026 Nutex, second in the search, showed borrowings of US$43m and owed US$276m more on finance leases; Microsoft owed US$67bn.
- **Alternatives:** Count every lease (operating lease costs are already in US profit and cash flow, so they would count twice). Show the line but leave the ratios (the score would still reward hidden debt).
- **Trade-offs:** A company whose own debt line already holds its leases under the plain tag counts them twice; those using the tag made for that do not. ASX companies look a little better on this than US ones. The search for new companies counts them too, from its next run after 30 December 2026. Valuations saved before this keep their own debt figure.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change; extends D-081).

## D-154 Three major library versions wait until April 2027
- **Decision:** Dependabot no longer proposes the next major version of `postgres` (4), `typescript` (7) and `@types/node` (26). Smaller updates of all three still come in.
- **Why:** `postgres` 4, released in October 2026, rewrites the pool, the connection and the protocol under every database call Orion makes, and changes how parameter types are decided. Orion's checks pass with it, but they run on a plain database, not behind Supabase's connection pooler, and nothing in it is needed. TypeScript 7 fails Orion's lint and type check. Node's types should match the Node version Orion runs on, which is 24.
- **Alternatives:** Take `postgres` 4 now (a fault would stop the whole app, for no gain); leave the three proposals open (they get in the way of the ones that matter).
- **Trade-offs:** A security fix that comes only in a major version would not be proposed this way; GitHub's security alerts still show it.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change).

## D-155 Every company Claude looks at is recorded in Orion, with a rough value and the reason
- **Decision:** A new table, `first_looks`, holds each company Claude valued roughly: the price and its date, a bear, base and bull value, whether it was worth a full case, put on hold or set aside, why, and what would make it worth another look. Claude saves them with `save_first_looks`; ollie reads them on Discover, under "Looked at". A company passed over in the last 180 days is no longer listed as next to research, and the search leaves it out, unless ollie asks for it. Rows are only added: a second look is a new row.
- **Why:** By 30 December 2026 Claude had valued about 480 companies, and the notes were the only place that said so. In Orion it looked as if little had been done, companies already set aside were still shown as next to research, and because they counted as waiting, the search did not look for new ones.
- **Alternatives:** Save each as a research draft (they are far too thin for that, and would fill "Waiting for you"). Drop the idea for ollie (dropping is ollie's own decision).
- **Trade-offs:** These are quick estimates, and the screen says so. They are kept by exchange and code, so a company that changes its code is not recognised. Orion does not watch the prices of companies it does not follow, so it does not yet say when one falls to its "look again" price.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change; extends D-088).

## D-156 Rough closes of US companies nobody follows come from SEC's fails-to-deliver files
- **Decision:** A daily job, `sync-rough-prices`, looks for the file of undelivered shares SEC publishes twice a month, which carries the closing price of nearly every US share, and keeps each company's newest close with its day in `universe_companies`. When a company Claude passed over has since come down to the "look again" price named with it, it heads "Looked at" on Discover, counts as next to research again, and is named in `lookAgainNow` by `list_first_looks`. A followed company uses its normal stored price when that is newer.
- **Why:** By 30 December 2026 about 460 companies had been looked at, most of them passed over only because of the price. Watching those prices with EODHD, Tiingo or a quote service would use up the free limits.
- **Alternatives:** Tiingo's free plan (500 companies a month, and it needs ollie's account; it serves followed companies). Asking a research session to check hundreds of prices by hand.
- **Trade-offs:** These prices are two to six weeks old, so they say "look now", never what a share costs today. They are not adjusted for splits, so a fall below 40% of the price then is taken for a split and ignored. The files are not kept in the raw store, because SEC keeps every one since 2004. ASX companies nobody follows still have no price.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change; extends D-155).

## D-157 A reading list of cheap US companies with more cash than loans, for Claude's first looks
- **Decision:** The connector tool `list_cheap_companies` goes through every NASDAQ and NYSE company with SEC figures and a rough close (D-156) and names those priced at up to 10 times last year's profit or spare cash (up to 20 on request) with at least as much cash as loans and finance leases, leaving out those already looked at. Profit is the lower of net income and operating profit after 21% tax; spare cash is after equipment and share pay, shown for the latest year and the three-year average. Sales growth of the year and the newest quarter, the change in share count, operating leases and the dates of price and accounts stand beside them. Banks, insurers, lenders and property are left out unless asked for. The monthly SEC read fetches the extra figures.
- **Why:** Claude's first looks came from pages listing a few hundred names. Of the first 70 valued, 4 of the 22 that were this cheap with this much cash were worth a full case, against 2 of the other 48, so this is where reading time pays. The columns are those that ruled out most cheap names by hand.
- **Alternatives:** Open them as ideas (D-082 tested rules on price and none picked winners; that stands). A free screener site (a third of the market, and no memory of what was already looked at).
- **Trade-offs:** "Worth a full case" is Claude's own estimate, not a gain made, so this orders reading and nothing more. Accounts are from the last full year and prices weeks old. Industry and country are guessed from the name. Foreign companies whose US share stands for several ordinary shares can look wrongly cheap or dear, and are marked where the name gives it away. Share counts that cannot be right are left out and counted.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change; within D-082).

## D-158 Every test also runs with the clock 45 days ahead
- **Decision:** CI runs the unit and integration tests twice: today, and with `TEST_DAYS_AHEAD=45`, which moves the clock inside each test file (`tests/clock-ahead.ts`).
- **Why:** On 30 December two tests with 29 December written into them began failing at midnight UTC. Main went red without any change, and the merge script then refused every merge, the repair included.
- **Alternatives:** Run it once a week on a schedule (finds it after the merge, when nobody is looking). Ban dates in tests (most fixed dates are fine).
- **Trade-offs:** About two more minutes for each run. End-to-end tests are not covered, and a date more than 45 days away is found later.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change).

## D-159 The cheap-company list uses the newest quarter and only the listed part of a business
- **Decision:** In `list_cheap_companies` (D-157) cash, loans and the share count come from the newest quarter when SEC has it, and from the year end otherwise. Loans also count credit lines. When founders or partners own more than a twentieth of the business beside the listed shares, profit and spare cash count only the listed part, worked out from the profit, or the equity, that belongs to each.
- **Why:** The first users found Mueller Industries at half its real price after a share split, RMR and Silvercrest looking twice as cheap because only one kind of share was counted against the whole business's cash, and several companies that had spent their cash since the year end.
- **Alternatives:** Adjust for splits from a price provider (the free plans do not cover the whole market). Count every kind of share (SEC's whole-market files leave out companies that report shares by kind).
- **Trade-offs:** A split after the newest quarter is still missed. A loan the quarter does not mention is taken to be still owed, so a company that repaid one can be left out.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change; refines D-157).

## D-160 Cash flow is compared with a share price only for the part shareholders own
- **Decision:** "How dear it is" (P/E and spare cash against the price) multiplies spare cash by equity / (equity + minority interests and redeemable preferred shares) when others hold more than a twentieth (`listedPart`). `get_company_figures` then tells whoever writes a valuation to count exchangeable founder units as shares, or to take the others' share of the business's value, instead of the small book figure of D-150.
- **Why:** Cash flow in the accounts is the whole business's and the share count only the listed shares'. For a company whose founders hold most of it outside the listed shares, such as TWFG (listed shares own 28% by book value), spare cash looked several times too large for the price, and a valuation could come out several times too high.
- **Alternatives:** Read the number of founder units from SEC (not filed under one tag). Leave such companies out (they are sound companies, only counted wrongly).
- **Trade-offs:** Book value only estimates who owns what, and redeemable preferred shares are treated as if they shared in the cash.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change; refines D-150).

## D-161 Leftover price calls and SEC's files show when a passed-over company got cheap enough
- **Decision:** ASX companies in Claude's looks (D-155) with a look-again price below the price then are read with the calls the morning price job has left after every followed company, those not read for four weeks first and the nearest to that price first. US over-the-counter companies use SEC's late closes (D-156), matched only to a company SEC lists as over the counter. London, Hong Kong and the other exchanges get no price.
- **Why:** A look-again price does nothing unless something reads the share price. Followed companies must not wait longer for it, so only spare calls are used.
- **Alternatives:** Follow every company looked at (more companies than a day's free calls cover). Yahoo or Stooq (their terms or a CAPTCHA rule out automatic reading). A paid plan (no money is spent until Orion is proven).
- **Trade-offs:** Nothing is spare until US prices come from Tiingo (D-151), and a company is then read about once a month, so a short dip can be missed.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change; extends D-155 and D-156).

## D-162 A company passed over comes back when the date it waits for has gone by
- **Decision:** Orion reads the date out of a look's own words ("Its late February 2027 result" is 28 February 2027) and, once it has gone by, lists the company in `list_first_looks` as `dateHasCome` and in that week's briefing. Plain rules read the date, not an LLM. Only a day, month, quarter, half or end of a year counts; a month counts from its last day.
- **Why:** About a hundred passed-over companies wait for a dated event, most of them results in January to March 2027, and nothing would have brought them back.
- **Alternatives:** A date field of its own (the looks already saved are never changed, so they would have none). Put each on the research list by itself (a date going by says nothing about whether the news was good, and a hundred at once would bury the new companies).
- **Trade-offs:** The list says the news should be out, not that it is. A month named in passing ("the July to October fall") can give a needless date.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change; extends D-155).

## D-163 While the ABS does not answer, its headline figures come from the RBA
- **Decision:** When the ABS data service fails, the hourly job reads the same inflation, unemployment, growth and wage figure from the Reserve Bank's statistical tables (G4, H5, H1, H4). It is stored under the ABS's own id for the period, so it is recorded once, and says where it was read. Quarterly growth is worked out from the RBA's level of real GDP.
- **Why:** The ABS service has answered HTTP 503 since 23 December 2026. On 30 December the RBA's tables gave exactly the four figures the ABS had given on 20 December.
- **Alternatives:** The ABS website (its robots rules keep automated readers out). Wait (new figures in January would be missed).
- **Trade-offs:** The RBA can be some hours or a day later than the ABS, and rounds to one decimal.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change).

## D-164 Claude finds ASX company news while the free announcement credits are used up
- **Decision:** Two connector tools. `list_news_to_find` names the ASX companies ollie follows and the day from which news is missing, only while the feed is stopped. `save_company_news` records what a Claude session found, with the page it opened. It is ollie's own entry, marked as found by Claude, and can be deleted. Once Orion reads the announcement itself, that replaces it in lists.
- **Why:** FinancialFilings' free credits ran out on 25 December 2026 and nobody publishes when they renew. No free source of ASX announcements may be read by a program: the ASX forbids it, Listcorp turns readers away, and only three of eight company sites could be read (D-139). A Claude session searches the web within ollie's subscription.
- **Alternatives:** CommSec's market sensitive announcement alerts by email, which Orion already turns into events (none has reached the mailbox yet; both can run together). Paid credits (no money is spent before the proof gate). Drafts ollie must accept first (D-035): news waiting for a press is late, and like an email alert it changes no figure, score or valuation.
- **Trade-offs:** A search can miss an announcement, so the "news has stopped" line stays. The day and kind are Claude's reading. An alert can come twice, once for each source.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change; extends D-127 and D-139).

## D-165 Screens for unusual events start from SEC's own search
- **Decision:** One read-only connector tool, `list_special_situations`, lists US companies by what just happened to them: a business about to be split off (Form 10), a plan to split, an activist's first notice of a stake (Schedule 13D), bankruptcy and leaving it, a sold or closed unit (8-K items 2.01 and 2.05), a rights issue, an offer to buy back shares, and insider buying. All but the last ask SEC's free filing search when called, and nothing is stored. Insider buying comes from Orion's daily scan (D-057), which now keeps every company it checked with at least US$50,000 bought. Companies Claude looked at in the last 180 days are left out.
- **Why:** These are the places where shares are sold for reasons other than what the business is worth. The lists were being put together by hand from web pages, many of which turn readers away. The rules were tuned on SEC's real answers for the 45 days to 29 December 2026.
- **Alternatives:** Storing every filing each day (a new table and job for lists that are asked for a few times a week). Index removals: no free feed was found that a program may read, and searching SEC for them failed, so they stay a web search. ASX demergers: the ASX forbids automated reading.
- **Trade-offs:** Found by form, item number and words, so some companies are missed and some do not belong; the tool says to open the filing. No signal, score or alert comes from it. The insider list starts empty and fills a day at a time.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change; builds on D-057, D-135 and D-155).

## D-166 A full case can be saved for a company on another exchange
- **Decision:** Research, valuations, bear cases, debates and accounts take the same exchanges as first looks: ASX, NASDAQ, NYSE, OTC, LSE, HKEX, TSX, TSXV, NZX, SGX, XETRA, STO (Stockholm), HEL (Helsinki), EURONEXT and TSE, from one list in `src/core/marketdata/exchanges.ts`. Saving the research adds the company. A research file may name the currency of the shares when it is not the exchange's usual one, but not for ASX, NASDAQ and NYSE. A valuation in pounds whose price is more than ten times even its bull value is refused as a price in pence.
- **Why:** First looks reached companies abroad that were worth a full case, and there was nowhere to put it.
- **Alternatives:** Keeping such cases in files outside Orion (no evidence checks, no versions, nobody finds them). Adding a price feed for these exchanges: none that is free and whose terms allow it was found, so prices stay as the writer looked them up, with date and source.
- **Trade-offs:** Orion follows only ASX, NASDAQ and NYSE. For the others it collects no accounts or announcements, and prices only where D-167 found a source. The opportunity score uses the price saved with the valuation, lacks the 200-day average and the trading volume, and says the price is too old after 14 days. After 30 days the valuation joins the "Needs re-research" list, so someone looks the price and results up again. Lists of new companies no longer wait for a price there. Watchlists, the portfolio, comparisons and valuation peers still take the three followed exchanges only.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change; builds on D-155 and D-161).

## D-167 Closes for London, Toronto, Xetra, Stockholm and Helsinki come from EODHD's free plan
- **Decision:** The morning price job reads LSE, TSX, TSXV, XETRA, STO and HEL shares from EODHD, the source and key Orion already uses. Two of the day's 18 calls are kept for companies there that Claude passed over, those on hold first and each at most every two weeks, so a fall to its look-again price is noticed. Researched ones take their turn with the rest. London shares that trade in pounds are quoted in pence and are stored in pounds; London shares that trade in dollars or euros are stored as quoted. The first close of a share abroad is stored only when it is within three times a price someone looked up (first look, valuation or draft) near that date; otherwise nothing is stored.
- **Why:** On 30 December 2026 the free plan returned a year of closes, up to the day before, for BP in London (253 days, in pence) and Royal Bank of Canada in Toronto (251 days). EODHD says the free plan serves any ticker for the past year, for personal use. No new account or cost.
- **Alternatives:** FMP and Tiingo free plans (US only). Alpha Vantage (another key, 25 calls a day). The exchanges' own sites, Yahoo and Stooq (terms or a CAPTCHA rule out automatic reading).
- **Trade-offs:** ASX and US companies nobody holds wait a little longer for their turn. A dip shorter than two weeks can be missed, and one in a company set aside for longer: 65 companies abroad were waiting on 30 December, 25 of them on hold. Swedish kronor have no exchange rate in Orion, because the RBA publishes none. HKEX, SGX, NZX and TSE are not on EODHD's list of exchanges, and EURONEXT covers several cities with a code each, so those still have no prices. Xetra, TSX Venture, Stockholm and Helsinki are on the list but were not tried; the check against a looked-up price guards their first close. Dividends and splits abroad are not read.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change; builds on D-030, D-161 and D-166).

## D-168 Results dates of companies on hold come from SEC when asked for
- **Decision:** A tool, `list_coming_dates`, gives the next results dates of every company on hold, or of up to 60 given ones. For a US company it reads SEC's filing list at that moment and applies the calendar's own rule (D-137): 52 weeks after last year's announcement, else the last day the rules allow. It also names companies that reported after the look. An ASX company Orion does not follow gets the listing rules' last day, with a June year end assumed and said so. A foreign company filing at SEC, and one on another exchange, gets no results date and the reason why.
- **Why:** Claude kept these dates in files by hand, and Orion's calendar covers only followed companies. SEC's list is free and public.
- **Alternatives:** Following every company on hold (adds a hundred companies to the daily jobs and to ollie's screens). A free earnings-calendar site (not looked into, since most such sites forbid automatic reading and SEC is enough). Storing the lists daily (hundreds of kilobytes a company, for dates needed now and then).
- **Trade-offs:** The lists are not kept, unlike other provider data; they stay available at SEC. Dates are expected ones: a company can move its day. Reading a hundred companies takes under half a minute.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change; builds on D-137, D-155 and D-162).

## D-169 London bids are read from the Takeover Panel's page, and other official London notices wait
- **Decision:** For London, `list_special_situations` sends Claude to the Takeover Panel's Disclosure Table, read with `read_web_page` when a screen needs it. Orion keeps no copy. No other London source is connected for now.
- **Why:** Checked on 30 December 2026. The Panel's page lists every company with a bid or possible bid, with bidders and deadlines. Its copyright notice allows extracts for personal use, unmodified and with the source named, but not kept in an electronic retrieval system, so a stored or reshaped list is ruled out.
- **Alternatives:** The FCA's National Storage Mechanism holds every London announcement and its terms allow reuse, but its search service answers automatic readers with HTTP 403; the FCA expects an official API in late 2027. The Gazette publishes capital reductions, takeover offers and liquidations under the Open Government Licence, but its fair use policy asks a program to give a contact in every request and to read only from 9 pm to 7 am UK time; three of its notice types brought about eight companies in five months, so it was left out. Companies House needs a key, and files lists by company rather than by event.
- **Trade-offs:** London demergers, tender offers and rights issues still need a web search.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change; builds on D-165). Look again when the FCA's API opens.

## D-170 Companies on hold are listed by distance to their look-again price, and US ones get fresh closes with Tiingo
- **Decision:** `list_look_again_prices` lists companies on hold by how far the newest price Orion knows is above the price worth another look. Each row says how old that price is and whether it was read since the look. Once `TIINGO_API_KEY` is set, the morning price job reads US companies on hold with the calls the followed ones leave over, each about twice a week, and never with EODHD's calls. They are added to Orion's securities for this, without being followed, and the daily data check leaves them out unless someone follows or researches them.
- **Why:** Claude looked up the prices of over a hundred companies on hold by hand. On 30 December 2026 Orion's own later closes for US ones were a month old (SEC's files), so a list can only say which are near enough to look up, until a daily source is there.
- **Alternatives:** FMP and Alpha Vantage free plans (terms forbid keeping the data, or 25 calls a day). Reading set-aside companies too (Tiingo's free plan serves 500 different shares a month). Prices for New Zealand, Hong Kong, Singapore and Euronext, looked into on 30 December 2026 and left out for now: only three companies looked at trade there, none on hold. HKEX's terms forbid programs and collecting its data; NZX's allow using its site only to view information. Singapore's data policy documents were not read. EODHD lists Euronext by city (PA, AS, BR, LS), untested, but Orion keeps no city with a Euronext share; add it when a company there goes on hold. EODHD's list has none of the other three.
- **Trade-offs:** Before the key, distances rest mostly on the price from the look itself.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change; builds on D-151, D-156 and D-167). The US closes wait for ollie's free Tiingo key.

## D-171 A US company's share count and debts are read from its filings when asked, line by line, and never added up
- **Decision:** `check_share_count_and_debt` reads the data file SEC makes of a company's newest report, fills what a quarterly report leaves out from the last annual one, quotes the report's text on what is not tagged, and opens up to eight later filings. It gives each figure with its day and source, lists what it did not find, and stores nothing. It gives no single "true share count".
- **Why:** The two research threads named this as the hand step that cost them most: warrants already paid for, staff shares, convertible notes, and loans or share sales after the balance day changed several values. SEC's company facts service, which Orion uses elsewhere, drops everything split by share class, warrant or loan. In a trial on ten well-known companies on 30 December 2026 all ten were read, in one to two seconds each.
- **Alternatives:** Adding the lines up: they overlap (options also stand under shares left out of the diluted count, totals beside their parts) and companies make up their own tags, so a sum would look exact and be wrong. Storing the sheets: SEC keeps them, and a stored one would be out of date with the next filing.
- **Trade-offs:** Claude still has to choose which lines count at which price. Press releases are opened only for a deal: when an 8-K just points to its release, and for up to five notices to investors whose headline names a purchase, sale, loan or offering. Only companies that file with SEC are covered.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change).

## D-172 Quick screens use one shared calculator, with the caller's own formulas
- **Decision:** `check_rough_value` takes figures, written formulas, bear and bull changes and named tests, and does every sum in `src/core/finance` (`formula.ts`, `value-check.ts`). It gives the mean of the methods, each test's effect on each method, the methods a test did not move, the price at which the base case and every test clear the bar, and what each figure must be to clear it. The bar is 43% unless the caller says otherwise. Nothing is saved.
- **Why:** The research threads wrote a new script for every screen, over thirty so far, each with its own way of testing. Two faults kept coming back: a test that touched only one of two methods while the mean looked tested, and a look-again price taken from the base case alone. Sums belong in tested code (CLAUDE.md, rule 5).
- **Alternatives:** Fixed models by kind of company: the threads said their methods differ too much. Letting Claude send code to run: a security risk for no gain. A formula library: the small calculator needed is about 200 lines, reads names and numbers only, and cannot reach anything else.
- **Trade-offs:** It cannot tell whether a formula suits the company, and the only loop is one figure that depends on the value of the first method (`solved`), such as a discount rate weighted by what the shares are worth: it is worked out again in every case and test until it settles, or refused. Full cases keep using `save_valuation_draft`.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change).

## D-173 A US company's guidance is quoted from its results attachments, and more data sites are refused
- **Decision:** `get_company_guidance` reads the press releases and slides attached to a company's last two results announcements at SEC, and to up to three later notices. It quotes the current guide, the one before, the company's own table from profit to free cash flow, the one-off costs it names, and any word on the year after, each with its document's address. It picks lines by their wording, judges nothing and stores nothing. `read_web_page` now also refuses stockanalysis.com, marketindex.com.au, gloom.sh, finsee.ai, quartr.com, itiger.com, listedcompany.com, stocktitan.net, 247wallst.com, tradingview.com, shorted.com.au, allmind.ai, dripcalc.com, fool.com, fool.com.au, grafa.com, stockwirex.com, earningswhispers.com, aol.com, tradingkey.com, chartmill.com, businessnewsaustralia.com, avisonyoung.us, fxcintel.com, insurancejournal.com, claimsjournal.com, ir.flagstar.com, Substack (its own site and the newsletters it hosts under other addresses) and Yahoo Finance, whose terms forbid programs or re-use.
- **Why:** The research thread named this as its next most costly hand step: guidance sits in attachments that neither SEC's data files nor `check_share_count_and_debt` hold. In a trial on twelve well-known companies on 30 December 2026 all twelve were read, in about one to two seconds each.
- **Alternatives:** Letting a model pick the lines (a paid call for each company, and it could misquote). Turning guides into numbers: companies word and define them too differently, so a table would look exact and be wrong. Call transcripts: no free source whose terms allow a program was found.
- **Trade-offs:** Slides that are pictures, and guidance given only on the call or in the annual report, are missed; `notFound` and `unreadable` say so. Some lines picked are noise. A foreign company's 6-K carries no label, so its results are found by their first words and by holding a guide. On eight large foreign companies that found the newest results of seven; the guide a quarter before was found for four, since companies that file every few days run past the 40 notices opened. Screens lose the refused sites and must use company pages and SEC instead.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change).

## D-174 A first look saved by mistake is marked withdrawn, never deleted
- **Decision:** `withdraw_first_look` takes back one look with a slip in it, such as a placeholder price. The row stays in `first_looks` with the time and the reason (migration 0080), and the audit log records it. No list, count, price watch or screen uses it from then on. It is not for a look whose value proved wrong: that gets a new look beside the old one.
- **Why:** On 30 December 2026 a look was saved with a placeholder price. The right one was saved after it, but the wrong one would have stayed in the history of calls.
- **Alternatives:** Deleting the row (the record of calls must show what was taken out and why). Editing the price (a wrong call could then be tidied away without a trace).
- **Trade-offs:** Nothing but the tool's own words stops Claude from withdrawing a call it regrets; the kept row and the audit log make that visible.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change; amends D-155, which said rows are only added).

## D-175 Dated ASX closes for screens come from the share lists iShares publishes, read when asked
- **Decision:** `get_asx_closes` gives the newest close known for up to 60 ASX companies, with its day and source. It takes the newer of Orion's stored price and the price in the daily list of shares held by two iShares funds (S&P/ASX 200 and Small Ordinaries, about 300 companies). For the same day the stored price wins, because the lists round to the cent, and a gap above 2% is flagged. The lists are read when asked for, kept in memory for ten minutes and never stored. `list_look_again_prices` uses them too, so passed-over ASX companies in those funds are compared at the last trading day's price. The morning price job keeps one of its 18 calls for an ASX company on hold, each at most every two weeks, because most of those (11 of 13 on 30 December 2026) are too small for the lists.
- **Why:** Most free price sites forbid programs, so ASX screens had no allowed source. EODHD's free plan has 18 calls a morning for about 45 companies, so none to spare. BlackRock Australia's terms allow a copy for one's own information, research or study, and its robots.txt allows the files. On 30 December 2026 both files were read and carried 29 December's prices; the two companies on them that Orion also had for that day matched to the cent.
- **Alternatives:** Calls to EODHD on demand (they would come out of the morning prices). Marketstack (an account, and 100 requests a month). Google Finance (its disclaimer forbids copying and storing). State Street's lists (its terms forbid any use without permission). Betashares' lists (no price column, and overlapping companies).
- **Trade-offs:** The smallest companies are in neither fund, and `notFound` names them. The lists come out after the day's close, so the price is a day old during trading. They are not written to the price store, so charts and scores do not use them. Another user would need to be reading for their own research too.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change; builds on D-134). Look again once ollie's Tiingo key frees EODHD calls.

## D-176 A company's latest releases come from SEC's list of its filings, not from the word search
- **Decision:** `list_recent_filings` takes up to three US companies and lists their reports and announcements (8-K, 6-K, 10-Q, 10-K, 20-F, 40-F) of the last 120 days, newest first, from SEC's submissions list. It looks up the press releases and slides attached to the 12 that matter most, results first, and gives the opening words of the first one. Nothing is stored. `check_share_count_and_debt` also gained bills sold to a bank, dividends, payments to outside owners and lease principal, and reads figures in a foreign company's own currency and under international accounting rules.
- **Why:** On 30 December 2026 research sessions said that finding the latest results release cost them the most time. SEC's word search failed for one company, missed the newest release of another and found nothing for a third.
- **Alternatives:** Retrying the word search (it leaves documents out, so a retry does not help). Company websites (each is built differently, and some refuse programs). Storing the releases (SEC keeps them).
- **Trade-offs:** SEC does not label a 6-K, so for foreign companies the opening words must tell results from other news. Opening words can start with contact details. A company that lists only abroad is not at SEC.
- **Date:** 2026-12-30. **Status:** Decided (free and easy to change; builds on D-135, D-171 and D-173).

## D-177 US closes for research are asked from Tiingo one company at a time, inside its free limits
- **Decision:** `get_us_closes` gives the newest close of up to 20 US companies. A stored close of the last trading day is used as it is; the others are asked from Tiingo and kept only as the raw answer, not in the price store. Orion counts the different shares asked about in the calendar month, the morning job's included, and stops at 450 of the plan's 500. It stops at once when Tiingo refuses or its hourly limit is reached, and says so.
- **Why:** On 30 December 2026 research sessions said that one dated close for a small US company was their slowest step.
- **Alternatives:** iShares' US site also publishes fund lists, but BlackRock's US terms forbid any robot, unlike its Australian terms (D-175). SEC's failed-trades files are weeks old (D-156). EODHD's free calls are all used each morning. FMP's terms forbid keeping the data (D-092).
- **Trade-offs:** Nothing new is served until ollie opens the free Tiingo account and sets `TIINGO_API_KEY`. A screen of hundreds of companies would use up the month, so the tool is for companies about to be valued. The plan is for personal use, so a second user needs a key of their own.
- **Date:** 2026-12-30. **Status:** Built; waits for the key (extends D-151).

## D-178 A first screen of US companies is read from SEC's company facts, and the last twelve months by the rules of a full year
- **Decision:** `get_us_fact_sheets` reads up to 25 US companies at once from SEC's company facts and filing list. The last twelve months are put together tag by tag (last full year, plus this year so far, less the same months a year before as first reported) and then read by the same parser as a full year, so sales, profit, debt and cash mean the same in both. The share count comes from the newest report's cover; where the company facts leave it out, as for several share classes, it is read from the report itself. Doubts are marked, not hidden: restated figures, debt found in part, more interest than the debt explains, a likely share split. Nothing is stored. `list_first_looks` also finds a look saved under a ticker SEC no longer lists, by the company's present and former names at SEC.
- **Why:** On 1 January 2027 a research session said that checking data sites' share counts by hand was its slowest step in a screen: one site was out by 148 million shares, another missed a whole share class.
- **Alternatives:** Data sites (most forbid programs, and their counts are old). `check_share_count_and_debt` in brief (20 companies, but no sales, profit or history, and it reads far larger files). Storing every company's facts (the daily search already stores what it needs, D-078).
- **Trade-offs:** Company facts hold only standard tags for the whole company, so when debt is missing, partial or too small for the interest paid, the loans are listed from the report itself, not added up. Foreign companies are read once a year; international tags are read as the US tags that mean the same. It is a screen: the other tools are read before a value is given.
- **Date:** 2027-01-01. **Status:** Decided (free and easy to change; builds on D-171).

## D-179 A company is listed in its exchange's currency, whatever currency a look at it was in
- **Decision:** `save_first_looks` lists a company abroad in the currency its exchange trades in, except in London, where the look's currency stands, and for Toronto codes ending in .U, which are dollar lines. A look in another currency is kept as written, and the answer says that Orion cannot watch its price. Migration 0081 corrects companies saved before, where no price, trade or valuation rests on the currency yet.
- **Why:** On 1 January 2027 a Canadian company was valued from its US-traded shares. Orion then took US dollars for its Toronto listing, so its Canadian closes would have been stored as US dollars and the look-again alert would have come late.
- **Alternatives:** Converting each close into the look's currency (the two listings can also part ways, and a look in the right currency is easy to save). Refusing the look (a dollar price is often the only one a writer can find).
- **Trade-offs:** A real foreign-currency line on another exchange without a mark in its code would be listed in the usual currency; the check against the looked-up price does not see it.
- **Date:** 2027-01-01. **Status:** Decided (free and easy to change; builds on D-167).

## D-180 ASX share counts come from ASIC's daily short selling file
- **Decision:** `get_asx_closes` also gives each company's listed share count, the count about a year before and the market value. The counts are the "total product in issue" column of the daily short position file Orion already reads (issue #199). The older count comes from the file before the first of the same month a year ago, so one file serves a whole month.
- **Why:** On 1 January 2027 the research session said that an ASX company's share count was among its slowest steps, since most sites with one forbid programs. ASIC publishes the file free under CC BY 4.0. The file of 23 December 2026 held about 750 companies.
- **Alternatives:** The ASX website and data sites (their terms forbid programs). Share counts in stored annual accounts (up to a year old, and an average). FinancialFilings (its free credits are used up).
- **Trade-offs:** A company without a short position is not in the file. Shares not quoted on the ASX, options and rights are not counted, so the tool says to read those in the report.
- **Date:** 2027-01-01. **Status:** Decided (free and easy to change; builds on D-175).

## D-181 ASX share buy-backs are found by comparing ASIC's share counts a year apart
- **Decision:** `list_asx_share_changes` compares the listed share counts in ASIC's newest daily short selling file with those a year and three months before, and lists companies with fewer shares (buy-backs) or more (issues). Only ordinary and stapled shares count; splits, codes that passed to another company and falls of more than a third are left out. It is a reading list for screens, not a signal: nothing is scored on it.
- **Why:** Orion had lists of US companies to read but almost none for the ASX, whose announcements no free source lets a program read in bulk. Studies of buy-backs in many countries link them with somewhat better later returns; Orion has not measured that here. On 1 January 2027, 455 companies could be compared and 29 had at least 2% fewer shares.
- **Alternatives:** ASX buy-back notices (the site's terms forbid programs). FinancialFilings (its free credits are used up, and it covers followed companies only).
- **Trade-offs:** Companies without a short position, mostly the smallest, are missing. A count can also fall for other reasons, so the tool says to read the report.
- **Date:** 2027-01-01. **Status:** Decided (free and easy to change; builds on D-180).

## D-182 One research pipeline with a shared register and short sessions
- **Decision:** Every company goes through four stages (discovery, screen, assessment, deep) and stops at the first it fails. `research_leads` holds the end of each stage with its reason and source, `research_runs` each session with its cost and lesson. Work is done by short, fresh Claude sessions started on a schedule, never by a conversation kept going for days. Claims are checked in proportion to the stage and to what rests on them. This changes ollie's rule of 29 December 2026 that every claim is checked, at ollie's request of 2 January 2027. About 60% of screened companies are Australian. Limits and weights are constants in `src/core/research/pipeline.ts`; the method is in `docs/research/`.
- **Why:** Four conversations used about US$2,378 of Claude in under four days, some 90% of it on rereading their own history, for 15 companies worth a full case. They overlapped, 85% of their looks were outside Australia though ASX looks passed five times as often, nobody recorded where names came from, and 3 of about 3,360 checked claims were contradicted.
- **Alternatives:** One permanent coordinating conversation (ollie's suggestion): it would end the overlap but keep the largest cost, since any long conversation rereads itself. Paid API runs (D-018: no spending). A cheaper model for discovery (ollie's choice to make; the register works with any).
- **Trade-offs:** Far fewer companies are seen in a week, so more can be missed; the weekly review looks for that. Costs are estimates and arrive one session late. The priority (0 to 100) is judgement with fixed weights, untested, and orders reading only: the quality and opportunity scores (D-041) and the 43% bar are unchanged.
- **Date:** 2027-01-02. **Status:** Decided (asked for by ollie; replaces the daily claim check of D-094 and the weekday company steps of D-071, whose tools stay).

## D-183 Share issues and buy-backs of followed ASX companies are noticed from ASIC's share counts
- **Decision:** The daily short position job also compares each followed company's listed share count with the file before the first of last month, or with the count it told last. A move of 2% or more becomes an event (capital, notable; material from 5%), worded as an issue, a cancellation or a likely split. Each new count is told once, and "Early warnings" raises an alert for it (a look today from 5%, for the record below that). Funds, and codes that passed to another company, are left out.
- **Why:** ASX announcements come from a service whose free credits are used up (D-164), so a placement or a split could pass unseen for weeks. ASIC's file is free, already read daily, and states the count itself. Between 30 November and 23 December 2026, 46 companies in the whole file moved by 2% or more, 2 of them by a likely split.
- **Alternatives:** Waiting for the credits (gaps return each month). News searches (D-164 does this, a company at a time). A lower threshold (staff shares and dividend plans would fill the list).
- **Trade-offs:** The file is about four trading days late and covers companies with a short position only. It says that the count moved, not why, so the event links ASIC's file and the reason has to be read elsewhere.
- **Date:** 2027-01-01. **Status:** Decided (free and easy to change; builds on D-180).

## D-184 A broken limit comes with the sums for getting back within it
- **Decision:** For each company, group or sector over a limit, "Your rules" and `get_portfolio_review` show three sums: what to sell if the money goes into something else, what it takes if the money stays as cash, and how much new money elsewhere would do it with nothing sold. For one company held in one account they also give the shares and the capital gain, oldest parcels first (D-014), split at 12 months. Orion never picks a route, nor which company in a sector to sell.
- **Why:** Orion said a limit was broken and stopped there, so the next step needed a calculator. The cash case matters because limits are shares of the investments only: selling shrinks the total, and can push another company over.
- **Alternatives:** One recommended trade (that is ollie's decision, and close to personal advice if others use Orion). Counting cash in the limits (changes what every rule means). The tax itself (needs income Orion does not know).
- **Trade-offs:** Each limit is worked out on its own, apart from a line that says where a sector lands once each company is back at its limit. Brokerage on the sale, losses carried forward and price moves while selling are left out.
- **Date:** 2027-01-02. **Status:** Decided (free and easy to change; builds on D-014 and the limits of issue #236).

## D-185 An owned company without research is named
- **Decision:** The weekly briefing (a headline and `ownedUnresearched`) and `get_portfolio_review` (`research: "none"` and a line in `toDecide`) name each owned company that Orion holds no research on, drafts included. Funds are left out.
- **Why:** A missing valuation, score and thesis each showed as an empty field, so nothing said that a whole holding had never been looked at. What is owned matters more than the next idea.
- **Alternatives:** A row on Today (ollie cannot fix it; the research pipeline does). Counting only published research (a waiting draft already has its own row).
- **Trade-offs:** The briefing repeats it each week until the research is in.
- **Date:** 2027-01-02. **Status:** Decided (free and easy to change; builds on issue #116).

## D-186 Serious governance red flags stop a pick
- **Decision:** A company whose quality score judges governance at 0 of 10 ("Serious red flags") cannot be a buy candidate or a special situation, and so cannot be one of Orion's picks. The verdict says so. Both scores stay as they are, and a new judgement above 0 clears it. Recording a buy of such a company asks for a written reason, like the other buy checks.
- **Why:** Governance is worth under 4 of the 100 quality points, so the worst level hardly moves the total: on 2 January 2027 a company that had told investors not to rely on its opinion of its own financial controls still had quality grade A and would have become a pick after a 7% fall. When the figures or the people giving them are in doubt, the scores built on those figures are too.
- **Alternatives:** More weight for governance (weights change only in the quarterly review, D-041, and an average still hides it). A cap on the score (a made-up number). A warning on the card only (the alert about a new pick would still go out).
- **Trade-offs:** One judged factor decides, and the judgement is Claude's or ollie's, so it must name its source. Level 2.5 ("Several concerns") does not stop a pick. Explorers have no governance factor, so the rule cannot reach them.
- **Date:** 2027-01-02. **Status:** Decided (free and easy to change; extends the hard rules of D-041 and D-115, changes no weight).

## D-187 Every portfolio is compared with the ASX 200 and the S&P 500
- **Decision:** Performance and the portfolio review always compare an account with two index funds on the ASX, in Australian dollars: STW (ASX 200, the fund Orion's picks are measured against) and IVV (S&P 500, unhedged). A fund chosen for the account is shown as well, and is still the one beta and tracking error use.
- **Why:** An Australian investor's plain alternative is an Australian index fund. Until now that comparison appeared only after choosing a fund on the Performance screen, so the default answer to "am I beating the market?" used the American market alone.
- **Alternatives:** Setting the account's benchmark automatically (changes ollie's own setting, and hides that it was not their choice). IOZ or A200 (same index, but a second fund to price beside the one the picks use).
- **Trade-offs:** One more of the 20 free daily price calls, and a Sunday call for dividends.
- **Date:** 2027-01-02. **Status:** Decided (free and easy to change; extends D-121).

## D-188 The market comparison follows the money
- **Decision:** A portfolio is compared with what the same money would have made in the index fund, put in and taken out on the same days at that day's close. Each holding's "selection" is worked out the same way, so selections still add up to the difference. The fund's return over the whole period is still shown, as a fact beside it.
- **Why:** The earlier comparison took the gain over the average money invested and subtracted the fund's return over the whole period. For someone who adds money along the way those cover different stretches: a year in which the fund rose before most of the money arrived made the portfolio look worse than it was, and a fall made it look better.
- **Alternatives:** Comparing time-weighted returns only (fair to a fund manager, but it ignores when ollie chose to buy, which is part of the result). Yearly money-weighted returns of both (hard to picture, and unstable over short periods).
- **Trade-offs:** The fund needs a price within a week before every day money moved, or the comparison says which day is missing. Brokerage on the fund is left out, which favours the fund slightly.
- **Date:** 2027-01-02. **Status:** Decided (free and easy to change; changes the benchmark half of the attribution method).

## D-189 Big news at a followed company is an alert by default
- **Decision:** The daily early warnings also alert to every material announcement or filing (a takeover or purchase, a capital raising, a forecast, results, or one the source marks as important) at a company ollie owns or watches, once per story. A takeover, raising or forecast at a holding is "act now"; the rest are "review today". News with a red flag keeps that alert alone.
- **Why:** PRODUCT_SPEC §20 promises these alerts, but they came only from an "events" automation that has to be set up by hand, and none was. A bid for a watched company and a purchase by a holding were stored in December without any alert.
- **Alternatives:** Creating an "events" automation for ollie (a second automation to manage, and it alerts on every public event, followed or not). Leaving it to the weekly briefing (up to a week late).
- **Trade-offs:** An "events" automation set up later would tell the same story twice. News up to 14 days old counts when Orion only just received it, so a newly followed company can bring a few alerts at once.
- **Date:** 2027-01-02. **Status:** Decided (free and easy to change; carries out D-041).

## D-190 A proposed thesis goes out of date when newer work is accepted
- **Decision:** A proposed thesis written before research or a valuation that ollie has since accepted is marked out of date. It is left out of the button that saves them all, though it can still be saved on the company page, and `list_research_to_refresh` lists it for rewriting. Worked out on read from the dates; nothing is stored.
- **Why:** On 2 January ten proposals waited with values and facts that the work accepted that day had replaced, and one press would have saved them all as ollie's own reasons.
- **Alternatives:** Discarding them by program (loses pillars that are mostly still right). Swapping the figures in the text by program (the argument may no longer follow from them).
- **Trade-offs:** A new version that changes nothing that matters also marks the proposal out of date.
- **Date:** 2027-01-02. **Status:** Decided (free and easy to change; adds to D-064).

## D-191 Orion reads quarterly cash flow reports by itself
- **Decision:** The daily job `read-asx-cash` reads the Appendix 4C and 5B of ASX companies the licence holder follows from FinancialFilings and saves the figures straight to `cash_flow_reports`, with the source. Fixed rules read the form, not an AI, and a report counts only if its opening cash, flows and exchange rate effect add up to its closing cash. A mining company with none saved has its last four quarters looked up, one company a day. At most 5 reports a day at 6 credits each, never into the 100 credits kept back; companies ollie does not own are only caught up on above 250. Early warnings tell of under four quarters of cash, by the lower of the company's estimate and Orion's. Figures typed in by hand are never replaced.
- **Why:** Cash runway has worked since December from figures typed in by hand, and nobody typed any, so an explorer in the portfolio had none.
- **Alternatives:** A draft for ollie to accept, as annual accounts have (another press for figures that are copied by program and checked by their own sums). The company's website (often shows its announcements only through the ASX, whose terms forbid programs).
- **Trade-offs:** A corrected report does not replace the first one: delete the quarter on the company page and type it in. Software and biotech companies are read from their next report on, not looked up backwards.
- **Date:** 2027-01-02. **Status:** Decided (free and easy to change; adds to D-042 and D-058).

## D-192 Claude records management's promises, Orion checks the quotes and judges the numbers
- **Decision:** Two connector tools fill the management credibility ledger. `save_management_promises` records guidance and dated milestones, and what came of them, at once and without a press from ollie. Orion opens the cited page itself and refuses a record whose quote is not there or does not hold the number. A guided number is judged by a fixed rule (`judgeGuidance`): kept when it reached the near end of the guided range or did better, partly within 5% of that end, missed otherwise. A milestone's result is Claude's reading, with its quote. `list_management_promises` names promises past their date and followed companies with no record.
- **Taking back:** An outcome Claude recorded can be taken back whole on the company page (audited), which opens the promise again. It can't be altered, and one ollie recorded stays permanent as before.
- **On time:** A guided number counts as on time once it is met, because a company can only report it after the period has ended. Before, no annual guidance could ever be on time.
- **Why:** The ledger has worked since December and holds nothing, because each promise had to be typed in by hand. The track record of management is one of the questions every report has to answer.
- **Alternatives:** Drafts for ollie to accept (ten small presses a company for facts that are checked already). Reading guidance by program alone (D-173 quotes it for US companies, but which number is a commitment takes judgement).
- **Trade-offs:** Choosing only kept or only broken promises would mislead, and a program can't see that: the tool tells Claude to record everything one document commits to before looking at the results. A quote in a picture can't be checked, so it is refused.
- **Date:** 2027-01-02. **Status:** Decided (adds to PRODUCT_SPEC §18).

## D-193 A cross-check against what the market pays for similar US companies
- **Decision:** The connector tool `compare_us_peers` works out what one US company would be worth a share on the multiples of 3 to 10 peers Claude names. Figures come from SEC and closes from Orion's stored prices or Tiingo, all read when asked and not stored. The sums are those of the comparables screen (`valueByComparables`). Where some of a company's debt was probably not found, everything that rests on debt is left out for it. Banks, foreign filers and companies with no recent report are refused by name.
- **Why:** The comparables screen has been there since the MVP and holds nothing, because it needs peers, accounts and prices stored for companies nobody follows. Every value Orion holds rests on forecasts alone.
- **Alternatives:** Follow the peers so that the screen fills (takes price calls every morning for companies ollie has no interest in). A data site's ready-made multiples (terms, and no way to see the figures behind them).
- **Trade-offs:** US companies only: there is no free source of accounts for the rest of the ASX. It says what the market pays today, so it can't find a whole industry that is dear or cheap; the tool says never to use it alone.
- **Date:** 2027-01-02. **Status:** Decided (free; adds to PRODUCT_SPEC §5).

## D-194 A new version goes live only after its database changes
- **Decision:** On Vercel, a production build ends by asking the live database which migrations it has (`scripts/db/wait-for-migrations.ts`). While one that the code needs is missing, the build waits, up to 20 minutes, and the old version keeps running. After that the build fails and the old version stays. A database that never answers in 3 minutes, or a new copy that has no tables yet, doesn't stop the build. Production is still migrated by hand after the rehearsal (D-034).
- **Why:** Vercel finished a few minutes before the migration, so every save to a changed table failed in between. On 2 January the gap grew when approval for the migration took longer than usual.
- **Alternatives:** Migrate production during the build (no rehearsal, and it takes the person out). Merge every migration one release before its code (two merges each time, and a rule that is easy to forget). Turn off automatic deployments and start them from GitHub (needs a Vercel token).
- **Trade-offs:** The next deployment queues behind a waiting build. The old version runs against the new tables for a minute or so, so a migration may add but not drop or rename what the old version uses; that goes in a later merge.
- **Date:** 2027-01-02. **Status:** Decided (free and easy to undo; refines D-034).

## D-195 Every trade is judged against the index from its own day
- **Decision:** "How you're doing" and `get_portfolio_review` show, for each buy and sell, what the shares have returned since against the ASX 200 fund. The share side starts at the trade's own price with brokerage, the fund at that day's close, and both end on the same day. Dividends count on both sides or on neither. A buy is judged as if every share was kept; a sale helped when the shares then did worse than the index. Parts of one order on one day count as one trade.
- **Why:** Orion could say how the whole portfolio did and never which decisions helped. Looking back at decisions (PRODUCT_SPEC §12) waited for ollie to write each one down.
- **Alternatives:** Only judge trades with a written reason (almost none yet). Judge a buy up to its sale (a good sale would then hide a bad buy, and the other way round).
- **Trade-offs:** Trades from before the free price history (about a year) can't be compared, and the list says so. Under 30 judged trades the screen says luck explains the count as well as skill does.
- **Date:** 2027-01-02. **Status:** Decided (free; adds to PRODUCT_SPEC §12).

## D-196 Reported results are recorded without being asked
- **Decision:** Every day, before predictions are resolved, Orion takes from the accounts it already holds what each valued company reported for the years its valuations forecast, and stores it as an outcome. The source is the one with the most of those years. It never replaces a figure typed by hand or taken from another source; a restatement from the same source is a correction, as before. A year that ended more than 120 days before the first valuation that names it is left alone, because the label must be wrong. Year labels are compared in one spelling (`normalisePeriod`).
- **Why:** Forecasts are judged only against outcomes, and outcomes were stored only when someone pressed a button on each company's page after each result. Nobody had, and the first results for a forecast year arrive in 2027. Two valuations wrote their years as "FY27" and "2027", which would never have met "FY2027".
- **Alternatives:** Remind ollie to press the button (a chore with no judgement in it). Compare forecasts with the accounts directly (a later restatement would then silently change an old score).
- **Trade-offs:** ASX accounts still wait for ollie's yes before Orion holds them, so those results follow that.
- **Date:** 2027-01-02. **Status:** Decided (free; adds to PRODUCT_SPEC §12).

## D-197 US dividends and splits come from Tiingo, every morning
- **Decision:** With a `TIINGO_API_KEY`, the corporate actions job reads US shares from Tiingo: one call each, at most 5 on a weekday and 20 on a Sunday, and again after two days for shares someone traded. ASX shares stay with EODHD on Sundays. Without the key, or when Tiingo refuses it, US shares go back to EODHD on Sundays. Where both sources report the same dividend or split, it counts once. A Tiingo factor that is no plain ratio (1.2812, say) is left out, because Tiingo also writes one when part of a company is handed to its owners.
- **Why:** A split that Orion does not know of makes a share look as if it fell by two thirds, which spoils returns, forecasts and alerts. Orion waited up to a week to find out, and US shares used EODHD calls that only the ASX needs. Tiingo's price rows already carry both.
- **Alternatives:** Take them from the morning price call itself (no extra call, but it reads only the last few days, so gaps and past years would need a second path). Keep Sundays only.
- **Trade-offs:** Part of a company handed out to owners still shows as an unexplained price jump, as it should. Tiingo gives no payment date for a dividend.
- **Date:** 2027-01-02. **Status:** Decided (free and easy to undo; builds on D-119, D-120 and D-151).

## D-198 What the tags leave out, the balance sheet's sum shows
- **Decision:** When a US company's total assets exceed its liabilities, its shareholders' equity and the tagged claims between them by more than 1% of assets, the whole gap is taken as claims of outside owners and preferred holders (`other_equity_claims`). The line's label says it was worked out. Accounts with no equity at all (a business before it listed) are left alone.
- **Why:** SEC's company facts hold only standard tags. One followed company had US$136m of redeemable preferred shares under its own tag, more than its ordinary equity, and Orion's valuations, multiples and first screens left it out while only a data warning said the sheet did not add up. A balance sheet always adds up, so the gap is known exactly.
- **Alternatives:** Read every report's own data file for custom tags (slow, and each company names them differently). Leave it to the warning (nobody can act on it).
- **Trade-offs:** If a company tags its total liabilities wrongly, the error now appears as a claim instead of a warning. The label shows how the figure was reached. Book value can differ from what redeeming the shares would cost.
- **Date:** 2027-01-02. **Status:** Decided (free and easy to undo; builds on D-150 and D-171).

## D-199 Claude's comparison with peers is kept beside the valuation
- **Decision:** `save_us_peer_comparison` stores what `compare_us_peers` works out (D-193) as a comparables version: every figure, price and reason, so it can be worked out again. It is marked as made by Claude, in the snapshot and the audit log, and is saved at once without a press from ollie. The Peers tab shows it unless ollie has chosen peers, and the value page names it in one line as what the market pays. `get_valuations` returns it with the newest version.
- **Why:** The comparison was lost when the session ended, and the Peers tab has been empty since the MVP. A forecast is easier to doubt with the market's price for similar companies beside it.
- **Alternatives:** A draft for ollie to accept (one more press for something that decides nothing by itself). Filling ollie's peer set (the live comparison needs those companies followed and priced every day).
- **Trade-offs:** It ages: the date is shown, and a newer one is a new version. Peers are Claude's judgement; the reasons are one press away.
- **Date:** 2027-01-02. **Status:** Decided (free and easy to undo; builds on D-193).

## D-200 The most that fits within ollie's limits
- **Decision:** "What if I buy this?" and the tool `check_purchase_fit` say how much of one investment can be added before it goes over a limit: (limit x total - already there) / (1 - limit), for the company, shares that move with it, its sector and speculative ideas, whichever is smallest. The money is taken to be new. An amount is now optional. The check also counts shares that move together, as "Your rules" already did. A limit that can't be worked out (no sector, no risk tier, too few prices) is named, never taken as met.
- **Why:** The page could only test an amount ollie guessed, and it passed purchases that "Your rules" would then mark as over. The sum is easy to get wrong by hand because the total grows with the purchase.
- **Alternatives:** A suggested position size from conviction or expected return (advice, and the estimates are too rough to size by). Leaving the sum to Claude (an LLM never does arithmetic that software can do).
- **Trade-offs:** It is a ceiling, and a ceiling can be read as a target, so the page and the tool both say it is not an amount to aim for. Cash is not counted, as everywhere in the limits.
- **Date:** 2027-01-02. **Status:** Decided (free and easy to undo; builds on D-184).

## D-201 What a sale costs, and the tax law of July 2027
- **Decision:** "What if I sell this?" and the tool `check_sale` work out a sale of one holding: the gain with the oldest shares first, what it adds to the tax year's taxable gains after the gains and losses already made, the tax at ollie's own saved rate, and what waiting for the 12-month discount would save at the same price. They also show the limits before and after, with the money kept as cash. From 1 July 2027 gains build up under new rules: inflation added to the cost instead of the 50% discount, and at least 30% tax (Treasury Laws Amendment (Tax Reform No. 1) Act 2026; tax office page "Capital gains tax reform", read 2027-01-02). Gains made before that day keep the discount when sold later. Until Orion works out the new rules it gives no tax for a sale from that day, and says so.
- **Why:** Orion could say what a purchase does and not what a sale does, though tax is often the largest cost of selling. The same law makes Orion's 50% discount wrong for part of any gain after June 2027.
- **Alternatives:** Build the new rules now (nobody can sell under them for six months, they need the closes of 30 June 2027 and an inflation index, and the tax office has said more guidance is coming). Say when to sell (advice).
- **Trade-offs:** The saving from waiting assumes the price stays the same, which the page says. Medicare levy, other assets and brokerage on the sale are left out. The new rules must be built before July 2027: it is on the roadmap.
- **Date:** 2027-01-02. **Status:** Decided (free and easy to undo; builds on D-184 and D-200).

## D-202 A swap has to earn back its tax
- **Decision:** Where "Best use of new money" says another company has more to gain than one ollie owns, it also says what the tax on selling takes, what the replacement must return a year over three years to match keeping the holding, and which ideas reach that: (1 + expected return) / (1 - tax share)^(1/3) - 1. "What if I sell this?" and `check_sale` give the same figure. It needs the tax rate saved under "Your rules"; without one nothing is added.
- **Why:** The page said that holding costs the difference, which is only true before tax. On a holding with a large gain the tax can be more than the difference.
- **Alternatives:** Compare after-tax values at the end of three years (that needs the 2027 rules, an inflation forecast and a guess at when each is sold). Leave tax to ollie (the page then argues for swaps that lose money).
- **Trade-offs:** It leans towards keeping: selling now also settles tax that would come due later, which is not counted. Brokerage is not counted either.
- **Date:** 2027-01-02. **Status:** Decided (free and easy to undo; builds on D-201 and the ranking of issue #194).

## D-203 A trade with no reasons is asked about, and named on the scorecard
- **Decision:** A buy or sell since the proof period began (19 December 2026) with no decision of the same kind written down from 30 days before it onwards shows on Today for 60 days as "Why did you buy…?". It opens the decision form with the side and the date filled in. "Is Orion worth paying for?" names every such trade under measure 1. The measure and its threshold stay as D-037 set them.
- **Why:** Trades arrive from CommSec by themselves, and decisions only when ollie opens a company's notes. A trade without one was invisible, so the measure "every buy and sell" could read as met while trades were missing. Reasons written weeks later are coloured by what the price did.
- **Alternatives:** Count them against the measure (changes the scorecard ollie agreed to). Let Claude guess the reason (not ollie's reason). Ask in an alert (one more thing to rate).
- **Trade-offs:** A buy recorded after the fact still meets the buy checks, and asks why they did not fit when they fail.
- **Date:** 2027-01-02. **Status:** Decided (free and easy to undo; builds on D-033 and D-037).

## D-204 The tax rate is asked for where it is missed
- **Decision:** "What if I sell this?" and "Best use of new money" ask for the income band when no marginal tax rate is saved, and save the rate as a new version of "Your rules". Only the rate is kept. When ollie has saved no rules yet, the form says that Orion's suggested limits are saved with it. The bands are the tax office's resident rates for 2026-27, without the Medicare levy, and need checking each July.
- **Why:** Everything about tax stayed silent until a number was typed into a long form on another page, and few people know their marginal rate by heart.
- **Alternatives:** Assume a rate (a made-up figure about ollie). Keep the rate outside the rules (two places for one setting).
- **Trade-offs:** A gain can push income into the next band; the calculation uses one rate throughout.
- **Date:** 2027-01-02. **Status:** Decided (free and easy to undo; builds on D-201 and D-202).

## D-205 Finishing an alert says whether it was useful
- **Decision:** The "Done" button on a new alert becomes two: "Useful" and "Not useful". Either one finishes the alert and records the rating. Undo takes both back. "Mark all done" still clears alerts without rating them, and a rating can be changed later under "Done".
- **Why:** The proof scorecard (D-033, D-037) needs rated alerts, but rating was a separate step folded away on another screen, and the digest had none. One press now does both.
- **Alternatives:** Ask for ratings in a reminder (one more chore). Count alerts nobody rated as useful (flatters Orion).
- **Trade-offs:** Someone in a hurry may press without thinking; the rating can be changed.
- **Date:** 2027-01-02. **Status:** Decided (free and easy to undo).

## D-206 Every pick passes the same checks
- **Decision:** A company below the quality cut-off with a high opportunity score (a special situation) must also have an accepted case against, no broken kill criterion and no policy breach before it can be one of Orion's picks. Without them it is "not now", and the reason is named. Screens say "cheap, but not a top business: keep it small" in place of "special situation".
- **Why:** The checks covered buy candidates only, while every pick so far has been a special situation. The weaker businesses were the ones let through unchecked. The old label said nothing about why the company was different or what to do about it.
- **Alternatives:** Stop special situations from being picks (D-052's record would then hold nothing).
- **Trade-offs:** A cheap company waits until its case against is written and accepted. No pick of 2 January 2027 changes: all have one.
- **Date:** 2027-01-02. **Status:** Decided (tightens D-041's rules; free and easy to undo).

## D-207 A holding below the required return gets a question
- **Decision:** When the newest valuation of a company held expects less a year over three years than the policy's required return, Today and the portfolio review ask whether it is still worth keeping, with the expected return, the bad case and its share of the portfolio. Writing down a hold, buy or sell on or after the day of that valuation settles it until the company is valued again. Funds are left out, because they have no valuation.
- **Why:** The required return was applied to companies to buy and never to the ones already owned, so a large holding could sit below the bar without a word outside the ranking on "Best use of new money".
- **Alternatives:** An alert (repeats with every price move). A rule to sell (a valuation is an estimate, and tax and reasons count too).
- **Trade-offs:** It is only as good as the valuation, and a small price move around the bar can make the row come and go until a decision is written down.
- **Date:** 2027-01-02. **Status:** Decided (free and easy to undo).

## D-208 Decisions are measured against the ASX 200 by default, in one currency
- **Decision:** Each recorded decision is compared with the account's benchmark, or with STW (ASX 200) when no account has one. The company's return is turned into the benchmark's currency at the rates of the first and last day. With no rate for a day, the decision waits and says so.
- **Why:** D-187 gave performance and trades a market to compare with, but decisions still waited for a setting. A US share's return in US dollars was also set against a fund in Australian dollars, so a currency move could turn a loss into a win on screen.
- **Alternatives:** Ask ollie to choose a benchmark first (one more step for the answer D-187 already gives).
- **Trade-offs:** A US decision's verdict can change with the dollar alone, as the money itself does.
- **Date:** 2027-01-02. **Status:** Decided (free and easy to change; extends D-187).

## D-209 The quality score reads how often management kept its word from Orion's own record
- **Decision:** Once the record of a company's promises (D-192) has four known results, the quality score's "Promises and guidance kept" comes from it: kept counts 1, partly half, missed 0. It wins over a figure given with a score, follows each new result at the next daily refresh, and the score form no longer asks for it. With fewer results a figure with its source can still be given.
- **Why:** The same question had two answers. Figures typed into scores were counted by hand from different years and by different rules, while the record has the company's own words and page for every promise and one rule for judging them.
- **Alternatives:** Keep both (they disagree on the same page). Use the record from its first result (one result says little). Count only production and cost guidance for miners, as that template's label says (the record does not sort promises by kind, and capital guidance matters too).
- **Trade-offs:** A record is only as complete as what was entered, so scores can move when older years are added. Promises are not weighted by importance.
- **Date:** 2027-01-02. **Status:** Decided (free and easy to undo).

## D-210 Source data is compressed after a month, and Orion watches how full its free database is
- **Decision:** Provider responses are gzip-compressed 30 days after they were last received, not a year. Nothing is deleted, and every byte can be read back. Short ones and each company's newest SEC filing list stay as text. Orion shows the database's size and warns at 80% of the free plan's 500 MB.
- **Why:** On 2 January 2027 the database held 193 MB. Company accounts from SEC alone added about 20 MB in ten days, so the limit could be reached before the first response turned a year old, and above it the host can refuse requests. Nothing told ollie how full it was.
- **Alternatives:** Delete old responses (breaks tracing a figure to its source). A paid plan (no money until Orion is proven). Compress at once (the newest copies are read most).
- **Trade-offs:** Reading an old response takes slightly longer. The yearly figures of the US search (97 MB) are not touched.
- **Date:** 2027-01-02. **Status:** Decided (free and easy to undo; refines issue #257).

## D-211 The stress test uses exposures a company reports before ollie accepts the link
- **Decision:** A proposed link to a commodity or an interest rate counts in the stress test at once when its evidence is the company's own report or a verified fact. The page says how many links still wait. Links resting on a judgement wait for ollie, as every link does everywhere else. Discarding one takes it out.
- **Why:** A scenario answers "not known: nothing you own is linked to it" for as long as a well-sourced link waits for one button. An understated risk is worse than one shown with its status.
- **Alternatives:** Accept such links automatically (drafts are ollie's to accept). Leave it (the answer is wrong until then).
- **Trade-offs:** A wrong proposal would move one scenario until it is discarded.
- **Date:** 2027-01-02. **Status:** Decided (free and easy to undo).

## D-212 Profit leaves out businesses sold or being sold
- **Decision:** A new line, `discontinued_operations`, holds the profit or loss after tax of businesses a company has sold, closed or is selling, with the gain or loss on the sale. What the business itself earned (`businessProfit`, D-097) leaves it out in full, so the price check on a found company and the quality score's EPS growth and cash conversion do too. US accounts take it from two SEC tags, the owners' part first; for other companies the copying instructions ask for it, and Orion adds the parts up.
- **Why:** A company that sells half of itself can report a profit many times what it will earn next year, and looked very cheap on it. One that closes a loss-making arm looked worse than what is left.
- **Alternatives:** Take the gap between net income and profit before tax less tax (that gap also holds other owners' share of the profit). Put it in `investment_gains` (that line is inside profit before tax, so operating income worked out from it would be wrong).
- **How stored accounts get it:** Like D-095, the line is recognised by its printed label ("Profit from discontinued operations"), and counted only when it explains part of the gap between net income and profit before tax less tax. Nothing is imported again.
- **Trade-offs:** Accounts copied without that line lack it until they are copied again. Net margin, return on equity and the payout ratio stay on reported net income, as labelled. The cash flow of a business sold stays in operating cash flow, because few reports split it out. A year before the sale that was never restated still holds the sold business, so growth measured from it reads lower than what is left has grown.
- **Date:** 2027-01-02. **Status:** Decided (free and easy to change; extends D-097).
