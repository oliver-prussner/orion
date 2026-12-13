# Orion development roadmap

Status: DRAFT for ollie's approval (2026-12-09). Nothing beyond Stage 0 starts until ollie approves PRODUCT_SPEC, ARCHITECTURE and this roadmap.

## 1. Principle

Build shared foundations first, then a **narrow but deep** MVP that proves Orion's core purpose end to end: one company researched properly with sources, valued with tested maths, discussed in chat, and connected to a real CommSec portfolio. Breadth (more modules, automations, more data) comes after that loop works.

## 2. Stages and milestones

### Stage 0 — Definition (now)

- 0.1 Six project documents drafted and approved.
- 0.2 Outstanding decisions answered (§6). Done 2026-12-10; P13 decided 2026-12-13.
- 0.3 Provisional GitHub issues rebuilt from the approved roadmap.

### Stage A — Essential foundations

Depends on Stage 0. Everything later depends on these.

| # | Milestone | Depends on |
| --- | --- | --- |
| A1 | Repository scaffold: Next.js, TypeScript strict, Tailwind, lint boundaries, Vitest, Playwright, CI, Dependabot, secret scanning, PWA shell with module navigation | 0 |
| A2 | Supabase dev and prod projects; Drizzle schema and migrations for users, audit log, securities, identifiers, prices, FX; row-level security pattern | A1 |
| A3 | Auth: allow-listed sign-in, sign-ups off, user scope in every repository | A2 |
| A4 | Finance library core: decimal money, FX conversion, date and period utilities, with golden tests | A1 |
| A5 | Market data interfaces, raw-response store, cache, one adapter, nightly sync job | A2 |
| A6 | Provider evaluation: free tiers (and a one-month paid trial if needed) scored on 10 ASX and 5 US companies against annual reports; decision recorded | A5 |
| A7 | Job runner: jobs table, scheduler, idempotent steps, run history | A2 |
| A8 | AI gateway: Claude client, versioned prompts, structured outputs, run logging, cost caps | A2 |
| A9 | Source and evidence store: documents in storage, `sources` and `claims` tables, 8 evidence categories | A2 |

### Stage B — Initial MVP

The smallest version that is genuinely useful for both research and portfolio management.

| # | Milestone | Depends on |
| --- | --- | --- |
| B1 | Security search and security page (price history, key facts, research status) | A5 |
| B2 | Accounts and manual transactions (buy, sell, deposit, withdrawal, dividend with franking, fee, split, scrip-for-scrip takeover with cost carried over) | A3, A4 |
| B3 | CommSec import: (a) one-off Transactions CSV for history, (b) automatic contract-note email import for new trades, (c) Holdings CSV reconciliation that flags differences; all with preview, validation and duplicate detection | B2, A7 |
| B4 | Portfolio engine: lots, cost basis, cash, realised and unrealised gains, daily valuations in AUD, TWR and IRR (golden tests) | B2, A4, A5 |
| B5 | Portfolio screens: holdings, performance over any period, allocation, sector, country, currency and concentration | B4 |
| B6 | Financial statements ingestion: as-reported storage, standard metric definitions, multi-year ratios computed by the finance library | A5, A4 |
| B7 | Research v1 (first via structured-file import from Claude sessions, D-018; then API runs): research producing all seven sections with claims, categories, citations and a "why this could fail" section; review and publish; immutable versions | A7, A8, A9, B6 |
| B8 | Theses, notes and investment decisions linked to holdings and research | B7 |
| B9 | Valuation v1: DCF with bear/base/bull scenarios, WACC inputs, sensitivity table, margin of safety; versioned with input snapshot; forecasts stored | A4, B6 |
| B10 | Watchlists with price, research status, valuation and thesis | B1, B7, B9 |
| B11 | Chat v1: grounded in research store, portfolio and valuations through tools; provenance labels; can start a research run | A8, B7, B9 |
| B12 | Dashboard v1: portfolio summary, recent research, research due for review, watchlist moves, valuation gaps | B5, B7, B9, B10 |
| B13 | Backups on, restore rehearsed, production deploy | all of B |

Deliberately not in the MVP: comparisons, comparables valuation, automations beyond the nightly sync, alerts, retrospectives, announcement monitoring, broker sync.

### Stage C — Subsequent development

- C1 Stock comparisons with period alignment and reasoned conclusions.
- C2 Comparable-company valuation and peer sets.
- C3 Automations module: schedules, run history, daily portfolio summary, watchlist and valuation threshold monitoring.
- C4 Alerts with materiality rules and evidence; PWA notifications.
- C5 Results monitoring and retrospectives: forecast vs outcome, lessons, research template updates.
- C6 Announcement monitoring (requires a licensed announcements source; decision needed).
- C7 Corporate actions beyond splits and scrip takeovers (rights, bonus, DRP, capital returns, demergers).
- C8 Configurable dashboard.
- C9 Research refresh workflow and "review due" scheduling.

### Stage D — Long-term platform

- D1 Read-only broker integration (if a CommSec-compatible aggregator exists and is trustworthy).
- D2 Advanced analytics: risk, factor exposure, scenario stress tests (possibly a Python service).
- D3 Proactive intelligence: periodic portfolio reviews, recurring company research, catalyst calendar.
- D4 Multi-user: invitations, per-user settings, business data licences, legal review of advice obligations.
- D5 Any trade execution only with a separate decision, human approval, risk controls and audit.

## 3. Reassessment of the provisional MVP issue list

The earlier 26-issue list described a portfolio tracker. Against the directive:

| Earlier items | Verdict |
| --- | --- |
| 1 Scaffold, 2 schema, 3 seed data | Keep, in Stage A (A1, A2). Schema now much broader (§4 of ARCHITECTURE). |
| 3a user-scoped data, 3b single-user sign-in | Keep (A2, A3). |
| 4 provider interface | Keep, widened to fundamentals, corporate actions and announcements (A5). |
| 5 EODHD adapter | Change: no provider is approved; adapter follows the A6 evaluation. |
| 6 price/FX cache and daily job | Keep (A5) on the shared job runner (A7, new). |
| 7-9 accounts, transactions, dividends, splits | Keep (B2); add franking credits and AUD reporting. |
| 10-11 generic CSV import and mappings | Change: CommSec first (B3), generic mappings second. |
| 12-15 holdings, FX, valuations, TWR | Keep (B4); add IRR, realised gains and lots. |
| 16-18 portfolio UI | Keep (B5); add concentration and currency exposure. |
| 19-20 search and security page | Keep (B1). |
| 21 watchlists | Keep, later in the MVP so it can show research and valuation (B10). |
| 22 Markdown notes with thesis | Replace with versioned theses, notes and decisions linked to research (B8). |
| 23 finance unit tests | Keep and expand into the finance library (A4) with golden tests for every calculation. |
| 24 README | Replace with the six mandatory documents. |
| Missing | Job runner, AI gateway, evidence store, financial statements, research, valuation, chat, dashboard, audit log, backups. Now A7-A9, B6-B13. |
| Out-of-scope list | "Fundamentals", "AI summaries" and "multi-user-ready" were excluded before; they are now core. |

## 4. Priorities

1. Data integrity and evidence standards before features.
2. Research and valuation quality before breadth.
3. Portfolio correctness (tested maths) before charts.
4. Free first: every milestone is built on free tiers or free workarounds; a paid service needs a recorded decision showing there is no adequate free option (D-015).

## 5. Rough effort

Estimates assume Claude writes the code and ollie reviews and tests: Stage A about 3-5 weeks, Stage B about 8-12 weeks, at a steady part-time pace. These are guesses to be revised in PROGRESS.md as work completes.

## 6. Decisions

Answered by ollie on 2026-12-10 unless marked open. Details in DECISIONS.md.

| # | Decision | Outcome | Status |
| --- | --- | --- | --- |
| P2 | Markets | ASX and US | Decided (D-012) |
| P3 | Reporting currency | AUD | Decided (D-012) |
| P4 | Asset types in MVP | ASX and US stocks and ETFs; no options or crypto | Decided (D-012) |
| P5 | Transaction entry | Automatic where possible: CommSec contract-note emails for new trades, one-off Transactions CSV for history, holdings CSV as a reconciliation check; manual entry as fallback | Decided in principle (D-013); needs the Transactions CSV and a sample contract-note email |
| P10 | Cost-basis method | Track each purchase parcel; sales use oldest parcels first by default | Decided (D-014) |
| P11 | Spending | Build first on free tiers and workarounds; spend only when there is no free option | Decided (D-015) |
| P12 | Research review | Reports stay draft until ollie publishes them | Decided (D-016) |
| T1 | Stack | As proposed in D-006 | Decided |
| T2 | Market data | No subscription; evaluate free tiers in A6 | Decided (D-009) |
| T5 | Sign-in | Email magic link plus passkey | Decided (D-017) |
| T6 | Background jobs | Postgres job table plus scheduler | Decided (D-010) |
| T7 | Monthly budget | No fixed running budget. Near zero during the build; paid services only when automated and justified by results | Decided (D-015) |
| P13 | Claude API spend during the build | No API spend for now. Research is produced in ollie's Claude subscription sessions and imported into Orion as structured files; an API key with a hard cap is added only when automated research is wanted | Decided (D-018) |
