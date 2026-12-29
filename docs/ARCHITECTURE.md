# Orion technical architecture

Status: APPROVED by ollie on 2026-12-13 (PR 1 merged). §12 APPROVED by ollie on 2026-12-19. Decisions referenced as D-xxx live in `DECISIONS.md`; decided choices as P/T numbers are listed in `ROADMAP.md` §6.

## 1. Shape of the system

Orion is a **modular monolith**: one Next.js application, one PostgreSQL database, a small set of shared services, and a background job runner for long or scheduled work. This is the simplest structure that meets the directive: modules are independent at the screen and code level, share one data model, and new modules can be added without restructuring.

```mermaid
flowchart TB
  subgraph UI["Next.js app (PWA)"]
    DASH[Dashboard] --- RES[Research] --- CHAT[Chat] --- PORT[Portfolio]
    CMP[Comparisons] --- VAL[Valuation] --- WL[Watchlists] --- AUTO[Automations] --- SET[Settings]
  end
  subgraph CORE["Shared services (src/core)"]
    SEC[Security master]
    MD[Market data service]
    FIN[Finance library - pure, tested]
    SRC[Source and evidence store]
    RSTORE[Research store]
    AI[AI gateway - Claude]
    JOBS[Job runner and scheduler]
    AUDIT[Audit log]
    AUTH[Auth and user scope]
  end
  DB[(Supabase Postgres + Storage)]
  EXT1[Market data providers]
  EXT2[Company documents, filings, announcements]
  CLAUDE[Claude API]
  UI --> CORE
  CORE --> DB
  MD --> EXT1
  SRC --> EXT2
  AI --> CLAUDE
  JOBS --> CORE
```

Modules never call each other directly. They call shared services, which own the data. Example: Chat does not ask the Research module for a report; it asks the research store, which Research also writes to.

## 2. Code layout

```
src/
  app/                      Next.js routes (thin: call module services, render)
  modules/
    dashboard/ research/ chat/ portfolio/ comparisons/
    valuation/ watchlists/ automations/ settings/
      ui/        components for this module
      service/   module use-cases (orchestrate core services)
  core/
    auth/        session, user scope, allow-list
    db/          Drizzle schema, migrations, repositories (all queries)
    finance/     decimal money, returns, cost basis, ratios, DCF, comps (no I/O)
    marketdata/  provider interfaces + adapters + cache
    sources/     document fetch, storage, claims and citations
    research/    research store (reports, versions, sections, claims)
    ai/          Claude client, prompts (versioned), tool definitions, run log
    jobs/        job queue, scheduler, workers
    audit/       audit log writer
  lib/           generic helpers (dates, validation)
tests/           unit, integration, e2e
docs/            the six project documents
```

A lint rule enforces the boundaries: `modules/a` may not import `modules/b`; `core/finance` may not import anything with I/O.

## 3. Shared services

| Service | Responsibility | Notes |
| --- | --- | --- |
| Auth and user scope | Sign-in, allow-list, current user | Supabase Auth, sign-ups disabled. Every repository call takes the user id. |
| Security master | One record per security (ticker, exchange, ISIN where known, name, currency, sector, country) and identifier mapping across providers | Everything references `security_id`, never a raw ticker. |
| Market data service | Prices, FX, fundamentals, corporate actions, calendars via provider adapters; caching; data-quality checks | §6. |
| Finance library | All calculations: money, FX conversion, lots and cost basis, holdings, cash, TWR, IRR, ratios, DCF, WACC, comps, scenarios, sensitivities | Pure functions, decimal maths, golden tests. The only place maths happens. |
| Source and evidence store | Fetch and store documents (PDF, HTML), metadata, hashes, excerpts; claims with evidence categories and citations | Documents in Supabase Storage. |
| Research store | Reports, versions, sections, claims, theses, notes, decisions, forecasts, retrospectives | Append-only versions. |
| AI gateway | Every Claude call: model choice, versioned prompts, tools, structured output schemas, cost and token logging, run records | §5. |
| Job runner | Queued and scheduled work: research runs, nightly price sync, automations, retrospectives | §7. |
| Audit log | Who changed what and when; automation run records | Append-only table. |

## 4. Data model (high level)

All tables have `id` (UUID), `created_at`, `updated_at`. User-owned tables have `user_id`. Reference data (securities, prices, statements) is shared across users but tagged with its provider and licence.

**Identity and audit**: `users`, `user_settings`, `audit_log`.

**Reference and market data**: `exchanges`, `securities`, `security_identifiers` (provider symbol mapping), `prices_daily` (security, date, OHLC, adjusted close, volume, provider, retrieved_at), `fx_rates_daily`, `corporate_actions` (type, ex-date, ratio or amount, franking, provider), `data_quality_issues`.

**Financial statements**: `financial_reports` (security, fiscal period label, period start and end, calendar months, report type, currency, units, accounting standard, source_id, provider), `financial_line_items` (report, line code, as-reported label, value), `metric_definitions` (Orion's standard definitions, e.g. ROIC formula), `normalisation_adjustments` (what was adjusted and why).

**Sources and evidence**: `sources` (type, title, publisher, URL or storage path, published_at, retrieved_at, period covered, content hash, licence), `claims` (text, evidence_category enum of the 8 categories, source_id, excerpt, period, status: current/outdated/conflicting/unverified), `claim_links` (which report section, valuation or chat message uses the claim).

**Research**: `research_reports` (security, status), `research_versions` (immutable once published; template version; ai_run ids), `research_sections`, `theses` (versioned), `notes`, `catalysts`.

**Valuation and forecasts**: `valuation_models` (security, method), `valuation_versions` (immutable; inputs snapshot; outputs), `valuation_scenarios`, `assumptions` (name, value, unit, rationale, evidence category), `forecasts` (metric, period, value, made_at, valuation_version), `outcomes` (actual values when reported), `retrospectives` (forecast vs outcome, lessons).

**Comparisons**: `comparison_sets`, `comparison_members`, `comparison_versions` (conclusion, criteria, period alignment notes).

**Portfolio**: `accounts` (base currency, broker), `transactions` (type, date, security, quantity, price, amount, currency, fees, FX rate, franking, import batch, external reference), `import_batches` (file hash, mapping, status), `lots` (derived), `portfolio_snapshots_daily` (derived, rebuildable).

**Watchlists**: `watchlists`, `watchlist_items`.

**Chat**: `conversations`, `messages` (role, content, linked entities, ai_run id, provenance labels).

**Decisions**: `investment_decisions` (action, reasons, linked research and valuation versions, date).

**Automations**: `automations` (type, schedule, config, enabled), `automation_runs` (status, started, finished, cost, output, error), `alerts` (reason, evidence links, materiality, read state).

**AI**: `ai_runs` (model, prompt id and version, input references, output, tokens, cost, duration, status).

Rules: derived tables (`lots`, `portfolio_snapshots_daily`) can always be rebuilt from transactions and prices. Versioned tables are insert-only after publish. Money columns are `numeric`, never float.

## 5. AI and intelligence architecture

- **One gateway** (`core/ai`) for every Claude call. Server-side only. Default model Claude Opus 5.5 for research and valuation reasoning; Claude Haiku 5.5 for cheap extraction and classification where quality allows (measured, not assumed).
- **Structured outputs**: research sections and claims are returned as schema-validated JSON (each claim with category and source reference), then stored. Free text is never parsed with regexes.
- **Tools, not memory**: Claude gets tools that read Orion's data (get_financials, get_research, get_holdings, run_dcf, search_sources...). The database is the memory. This is how Research and Chat share knowledge.
- **Web access**: Claude's server-side web search and web fetch tools for primary documents, restricted by allowed domains where practical; every fetched page becomes a `source` row.
- **Citations**: documents passed to Claude use the API's citation feature so each claim maps to a document location.
- **Maths stays in code**: Claude proposes assumptions; `core/finance` computes. Tool results return computed numbers.
- **Traceability**: each `ai_run` stores prompt version, model, inputs (ids of data and sources used), output and cost. Every report version and chat message links to its runs.
- **Prompts are code**: versioned files in `core/ai/prompts`, changed via pull request, with the template version stored on each output.
- **Cost control**: prompt caching for long stable context (system prompts, a company's source pack); Message Batches (half price) for non-urgent automation work; per-run and monthly budget caps in settings.
- **Retrieval**: start with Postgres full-text search plus structured queries. Add vector search (pgvector) only when measured retrieval quality needs it.

### Research and Chat sharing

1. Research run writes a report version, sections, claims and sources to the research store.
2. Chat, when a company is mentioned or a report is open, calls `get_research(security)` and receives the latest published version with its claims and sources, plus portfolio context if relevant.
3. Chat answers label each part: retrieved (from Orion), verified data, new research (fetched now, stored as new sources), reasoning.
4. If Chat produces something worth keeping (a new risk, an updated assumption), it is saved as a draft note or proposed change to the research, which ollie can accept into a new version.

## 6. Market data architecture

- **Interfaces** in `core/marketdata`: `PriceProvider`, `FxProvider`, `FundamentalsProvider`, `CorporateActionsProvider`, `CalendarProvider`, `NewsAnnouncementsProvider`, `SecuritySearchProvider`. Each adapter implements one or more. Several providers can be active; a routing table decides which provider serves which exchange and data type.
- **Raw first**: provider responses are stored as received (with provider, retrieved_at, licence tag) before normalisation, so errors can be traced and providers switched.
- **Quality checks**: missing days, price jumps without corporate actions, statement totals that do not add up, cross-checks between two providers for a sample. Problems go to `data_quality_issues` and are shown, not hidden.
- **Licence tags** on every stored row: `personal`, `public`, `redistributable`. Multi-user features must check them before showing data to other users.
- **Caching**: daily prices and FX fetched once per day; fundamentals refreshed after results; on-demand fetch for new securities.

### Provider evaluation (as of 2026-12-09; no subscription committed)

| Need | Candidates | Assessment |
| --- | --- | --- |
| ASX + global EOD prices, splits, dividends | EODHD (Historian $19.99/mo personal; free 20 calls/day), FMP ($22-$149/mo; global on top tier), Twelve Data (Grow $29/mo EOD global; ASX delayed on Pro $99/mo) | EODHD strongest fit for ASX at low cost; verify accuracy in Stage A. |
| ASX corporate actions incl. franking | EODHD ASX corporate actions (beta) | Only candidate found with franking data; beta, so verify. |
| Fundamentals (statements, ratios), ASX + international | EODHD ($59.99 fundamentals or $99.99 all-in-one), FMP (strongest US/global depth; global on $149 Ultimate), Twelve Data Pro | Quality for ASX small caps is the key unknown; test against annual reports. |
| US filings | SEC EDGAR | Free, public, primary source. |
| ASX announcements | ASX website (personal use only; automated scraping prohibited without written consent), licensed feeds | Biggest gap: automated ASX announcement monitoring needs a licensed source. Evaluate provider news feeds and ASX licensing in Stage C. |
| Company reports and presentations | Company investor-relations sites, fetched on demand for personal research | Store as sources; personal use. |
| FX | Provider FX (EODHD), Reserve Bank of Australia published rates as cross-check | |
| Analyst consensus | Mostly in higher-priced tiers (FMP, Twelve Data Ultra) | Later; label as category 4. |

Licensing: every personal plan reviewed allows personal or internal use only. Showing data to other users needs business licences (EODHD commercial plans start around €499/month and include ASX redistribution rights). This is a major cost step before any multi-user launch.

Recommendation: no paid subscription now. In Stage A, run a two-week evaluation on free tiers and, if needed, one month of EODHD All-in-one ($99.99) and FMP, scored against 10 ASX and 5 US companies by checking figures against their annual reports. Then record a decision.

Sources: [EODHD pricing](https://eodhd.com/pricing), [EODHD ASX data](https://eodhd.com/asx-data), [Twelve Data pricing](https://twelvedata.com/pricing), [FMP pricing summary](https://multiples.vc/compare/fmp-api-alternatives), [Massive pricing](https://massive.com/pricing), [ASX terms of use](https://www.asx.com.au/legals/terms-of-use).

## 7. Background jobs

Long or scheduled work does not run inside a web request.

- A `jobs` table in Postgres is the queue (type, payload, status, attempts, run_after, result). Work is split into steps that each finish well inside hosting time limits, and every step is idempotent (safe to retry).
- A scheduler (Vercel Cron or Supabase pg_cron) enqueues recurring jobs: nightly prices and FX, automation schedules, retrospectives after results.
- Workers run as server functions triggered by the scheduler and by new jobs. Vercel functions run up to 300 seconds on the Hobby plan and up to 800 seconds on Pro; a deep research run is split into steps (gather sources, analyse financials, draft each section, assemble) so no step needs longer.
- If step-splitting becomes awkward, move workers to a managed durable-workflow service; this is decision T6.

## 8. Data flows

- **Price sync (nightly)**: scheduler → job → market data service → provider → raw store → normalise → `prices_daily` → quality checks → portfolio snapshots rebuilt for affected days.
- **CommSec history import**: upload Transactions CSV → validate and preview → map to transactions → duplicate check (file hash and broker reference) → commit as one import batch → lots and snapshots rebuilt → audit log.
- **CommSec new trades (automatic)**: Gmail rule forwards trade confirmation emails to Orion's import address (or Orion reads a Gmail label with read-only access) → job parses the contract note → validated transaction created as a pending import → auto-committed when it parses cleanly, otherwise flagged for review → lots and snapshots rebuilt.
- **Reconciliation**: ollie uploads a CommSec Holdings CSV whenever convenient → Orion compares units per security with its derived holdings → differences shown as data-quality issues. The Holdings CSV has no trade dates, so it never creates transactions except as an explicitly confirmed opening balance.
- **Research run**: request (UI or chat) → job → gather sources and financials → finance library computes metrics → Claude drafts sections and claims with citations → stored as draft version → ollie reviews and publishes.
- **Valuation**: pick or draft assumptions (Claude may suggest, labelled) → finance library computes DCF, scenarios, sensitivities → version stored with input snapshot → forecasts stored → later compared with outcomes.
- **Alert**: automation job → detects change → materiality check → alert with evidence links → dashboard and optional notification.

## 9. Security architecture

- Supabase Auth with sign-ups disabled and an allow-list. Sign-in by email magic link or passkey (decision T5). Sessions in secure, HTTP-only cookies.
- Row-level security on every user-owned table; server-side repositories also filter by user. The Supabase service-role key is used only in server code for jobs.
- Secrets in Vercel and Supabase environment settings; `.env.local` for local work and git-ignored. Secrets are scanned by Gitleaks in CI on every pull request (GitHub secret scanning needs a paid plan for private personal repositories).
- Zod validation for every input, including LLM output and provider responses. Upload size and type limits.
- LLM safety: documents fetched from the web are data, never instructions; Claude's tools are read-only except for writing drafts, and cannot change portfolio data.
- Audit log for all writes and automation runs. No trading code paths.
- Backups: nightly logical export by GitHub Actions to private storage while on the free tier (Supabase Pro adds managed daily backups if adopted later). A restore is rehearsed before the MVP is relied on.
- Dependency updates via Dependabot; CI runs lint, type check, tests.

## 10. Deployment architecture

- GitHub `oliver-prussner/orion` is the source of truth. Local development in `C:\Claude\Projects\Orion`. Pull requests run CI; `main` deploys to Vercel production; each pull request gets a Vercel preview.
- Environments: local (Supabase local or a dev project), preview, production. Separate Supabase projects for dev and production.
- Vercel Hobby is acceptable for personal non-commercial use; move to Pro if function limits or commercial use require it.
- Free first (D-015): Supabase free tier during the build. It pauses after 7 days without activity and has no backups, so the nightly job keeps it active and a scheduled GitHub Actions job exports the database each night to private storage. Upgrade to Supabase Pro (from US$25/month) only when ollie decides the cost is justified.

## 11. Technology stack evaluation

ollie's proposal: Next.js, TypeScript, Tailwind CSS, Supabase, PostgreSQL, Claude API, GitHub, Vercel. Recommendation: **keep it**, with the additions and caveats below.

| Criterion | Assessment |
| --- | --- |
| Performance | Ample for one user and modest multi-user growth. Heavy work runs in jobs, not page requests. |
| Security | Strong if row-level security and server-only secrets are applied consistently (rules in §9). |
| Scalability | Postgres and Vercel scale far beyond Orion's needs; the limiting factor is data licensing cost, not infrastructure. |
| Maintainability | One language end to end, typed from database to UI. Good fit for a single developer working with Claude. |
| Development complexity | Moderate. Supabase gives auth, database, storage and scheduling in one service, which avoids extra vendors. |
| API integration | First-class TypeScript SDK for Claude; HTTP providers are easy to wrap. |
| Database | PostgreSQL is the right choice: relational integrity, `numeric` for money, row-level security, full-text search, optional pgvector. |
| AI integration | Good. Server-side SDK with structured outputs, tools, web search and citations. |
| Hosting cost | US$0 on free tiers with the workarounds in §10; about US$25-45/month if Supabase Pro and Vercel Pro are adopted later. Claude API usage is the only unavoidable cost. |
| Long-term flexibility | If heavy quantitative analytics arrive later, a small Python service can be added behind the same job runner without rewriting the app. |

Additions (each small and justified): Drizzle ORM and migrations (typed queries, migrations in git), Zod (validation), decimal.js or equivalent (exact money maths), Vitest and Playwright (tests), Recharts or similar (charts), a PWA manifest and service worker.

Not added: a separate vector database, message broker, Redis, microservices, or a second language. None is needed now.

## 12. Structures for the long-term platform (approved 2026-12-19)

The architecture above scales to ollie's full vision; the limit is data licences, not software. Seven structures are added now because they are cheap to add early and expensive to retrofit once data has piled up in another shape.

1. **Event spine**: one `events` table (kind, occurred_at, published_at, retrieved_at, source_id, materiality, status) with `event_links` to securities and entities. Every intake adapter writes here; alerts, thesis checks and research refreshes read from here. Announcements are one kind of event.
2. **Entities and relationships**: `entities` for themes, industries, people, commodities and macro series beside securities; `relationships` (from, to, kind such as competitor_of, supplier_to, customer_of, exposed_to, director_of; source_id; valid_from, valid_to).
3. **Structured theses**: pillars, indicators (metric definition and threshold, or manual check) and kill criteria, versioned with the thesis, and indicator status history. Built as validated JSON inside each thesis version with a stable UUID per indicator, and the append-only `thesis_checks` table for status history (D-045).
4. **Predictions ledger**: one `predictions` table for every forward-looking statement (figure, probability, dated event, expected return) with a resolution rule, and `prediction_resolutions`. Existing forecasts and outcomes feed it. Scenario probabilities are scored on reported results, price moves separately as `price_convergence` (D-036).
5. **Agent tool layer**: one set of typed tools in `src/core/ai/tools` (read holdings, research, valuations, theses, events; run DCF and other finance functions; search sources; save drafts), exposed through the Orion MCP server now (D-031) and to API-driven runs later. Tools read the user's data and write only drafts, never transactions or published versions. Fetched content is data, never instructions.
6. **Coverage tiers**: a per-user tier on each security (universe, monitored, covered) that jobs use to budget provider calls and AI time. Built (issue #253): worked out from holdings, watchlists, research and valuations, with a hand-set pin in `coverage_tiers` (`coverageRepository`); price syncs spend calls held first, then on the company longest without a new price, covered ones first among equals (D-117).
7. **Point-in-time rule**: every new table records when a fact became known as well as the period it describes; restated figures are new rows, never updates. `financial_reports` and `corporate_actions` follow it with `known_at` and a `supersedes_id` chain; daily prices are corrected in place (D-039).

Not added: a separate vector database (pgvector in the same Postgres when document search needs it), a Python service (D-029), queues or microservices.

## 13. Intelligence and scoring (approved 2026-12-19, D-041, D-042)

Builds on §12; no new service.

- **Intake**: `src/core/sources` FinancialFilings adapter (ASX and other exchange filings, director dealings, substantial holder notices, transcripts, standardised statements); an hourly job writes events into the spine with provider ids, a personal-use licence tag and a monthly credit budget with a hard stop. Raw payloads go to the raw store. Later adapters (AusTender, ClinicalTrials.gov, ABS, grants) follow the same shape.
- **New tables** (point-in-time, §12.7): `developments` (a named thread of events), `event_facts` (structured facts extracted from events, with evidence category, excerpt and check status), `score_runs` (every quality and opportunity score with inputs, template, weights version, confidence, as-of date; immutable), `signal_firings` (signal, security, date, price, later outcomes).
- **Scoring engine**: `src/core/finance/scoring`, pure functions with golden tests. Templates, weights and thresholds are versioned data, so any past score can be recomputed exactly. Inputs come only through repositories (statements, valuations, expected returns, theses, risk, policy, events).
- **Extraction and impact**: Claude extracts facts and proposes assumption changes through the connector in scheduled sessions (drafts only, D-031) until API spend is approved; afterwards through the AI gateway. Arithmetic stays in the finance library.
- **Signals**: definitions in code, evaluated by a job over events and stored data; firings open ideas in the idea pipeline.
- **Alerts**: three levels on the existing alerts; a daily digest automation; the weekly briefing for the lowest level.
- **Connector tools**: `get_scores`, `explain_score`, `list_opportunities`; `save_event_facts` (drafts) in Phase 2.
