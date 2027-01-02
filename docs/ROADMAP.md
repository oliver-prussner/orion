# Orion development roadmap

Status: APPROVED by ollie on 2026-12-13 (PR 1 merged). Restaging after Stage B APPROVED by ollie on 2026-12-19 (D-032): see §2a.

## 1. Principle

Build shared foundations first, then a **narrow but deep** MVP that proves Orion's core purpose end to end: one company researched properly with sources, valued with tested maths, discussed in chat, and connected to a real CommSec portfolio. Breadth (more modules, automations, more data) comes after that loop works.

## 2. Stages and milestones

### Stage 0 — Definition (done 2026-12-13)

- 0.1 Six project documents drafted and approved.
- 0.2 Outstanding decisions answered (§6). Done 2026-12-10; P13 decided 2026-12-13.
- 0.3 Provisional GitHub issues rebuilt from the approved roadmap.

### Stage A — Essential foundations (done 2026-12-19)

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

### Stage B — Initial MVP (done 2026-12-19; production checklist #49 finishes with the production database)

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

- C1 Stock comparisons with period alignment and reasoned conclusions. Started early, alongside Stage B (D-024).
- C2 Comparable-company valuation and peer sets.
- C3 Automations module: schedules, run history, daily portfolio summary, watchlist and valuation threshold monitoring.
- C4 Alerts with materiality rules and evidence; PWA notifications.
- C5 Results monitoring and retrospectives: forecast vs outcome, lessons, research template updates.
- C6 Announcement monitoring (requires a licensed announcements source; decision needed).
- C7 Corporate actions beyond splits and scrip takeovers (rights, bonus, DRP, capital returns, demergers).
- C8 Configurable dashboard.
- C9 Research refresh workflow and "review due" scheduling.

### Stage D — Long-term platform

- D1 Read-only broker integration. Looked at 2026-12-29 and not built: it would mean sharing the CommSec password (D-066).
- D2 Advanced analytics: risk, factor exposure, scenario stress tests (possibly a Python service).
- D3 Proactive intelligence: periodic portfolio reviews, recurring company research, catalyst calendar.
- D4 Multi-user: invitations, per-user settings, business data licences, legal review of advice obligations.
- D5 Any trade execution only with a separate decision, human approval, risk controls and audit.

## 2a. Restaged plan after Stage B (approved 2026-12-19, D-032)

ollie's vision message of 2026-12-19 makes opportunity discovery the most important job, which the original Stage C and D lists did not cover. Stages A and B and the original C items stay as they are (most are built; see PROGRESS). The remaining work is restaged so that better decisions come before more information, and nothing costs money until Orion has proved itself on ollie's real portfolio.

**Stage B, finish (free).** B13 production deploy and backups; full CommSec history loaded; B5 sector, country and currency exposure (needs Orion's own sector field: SEC industry codes for US companies, research for ASX ones; official GICS is licensed); B11 Chat delivered as the Orion connector (D-031); ASX statements imported from annual reports through a checked statements file (no free ASX fundamentals source).

**Proof period (about three months, alongside Stage C).** Every real decision goes through Orion. The scorecard below was set on 2026-12-19 from the proposed defaults (D-033) and revised the same day after the independent review (D-037), so every measure is one Orion can actually produce; ollie can change any number at any time, recorded as a new decision.

| # | Measure | Threshold | How it is measured |
| --- | --- | --- | --- |
| 1 | Buy and sell decisions with a recorded thesis | Every one (100%) | Decisions in the journal with a linked thesis |
| 2 | Companies with published research, a valuation and a bear case | At least 5 | Published research version, at least one valuation version and a published bear case per company |
| 3 | Event alerts worth reading | At least half of rated event alerts, from at least 10 ratings | ollie's rating on alerts from news, announcements, early warnings raised by a filing or news (D-067) and broken theses; not measured (and not holding the gate) until Orion raises one |
| 4 | Decisions changed or stopped by something Orion surfaced | At least 1 | Marked by ollie on the decision |
| 5 | Review time per company | Shorter than before Orion | ollie's own judgement at the end of the period |

The period runs from 2026-12-19 to 2027-03-19. The gate opens when measures 1, 2 and 4 are met and measure 3 is met or not yet measurable (measure 5 informs the decision but cannot be counted automatically). Met gate = the first paid step is allowed, capped at about US$100 a month as proposed in the vision assessment, and still needs ollie's approval of the specific service.

**Stage C, decision quality (free).** Investment policy and portfolio-fit check; structured theses with indicators and kill criteria; required probabilities, expected returns and risk tiers; reverse DCF; opportunity-cost ranking; independent bear-case pass; decision scoring (benchmark, passed ideas, calibration, bias checks); cash runway and dilution method; event pipeline v1 on free sources.

**Due before 1 July 2027 (D-201).** Capital gains under the new law: each parcel's gain up to 30 June 2027 (from that day's close, or the tax office's apportioning method) with the 50% discount, later gains with the cost raised for inflation, losses off the older gains first, and the 30% minimum tax. It touches `capitalGainsSummary`, `summariseFinancialYears`, `saleEffect`, `estimateSale` and `crystallisedTaxShare`. Keep every held share's close for 30 June 2027. Read from the law on 2 January 2027 ([the Act](https://www.legislation.gov.au/C2026A00049), sections 102-5, 112-155, 112-160, 119-10 and 960-275; [the apportioning rules](https://www.legislation.gov.au/F2026L01736), section 5), for an individual's listed shares:

- A share held through 30 June 2027 is treated as sold and bought back at that day's closing price. Listed shares have no other method to choose. Both parts are taxed in the year of the real sale, and a gain before with a loss after stay separate.
- The older gain gets the 50% discount when the share was held 12 months by the real sale, not by 30 June 2027.
- The newer gain: the closing price (or the cost, for shares bought later) times CPI for the quarter of the sale, divided by CPI for the quarter of 1 July 2027 (or of the purchase), when held at least 12 months. CPI for the sale's quarter is out about a month after it ends, so a recent sale has no final figure yet. Check the rounding and a falling index in section 960-275.
- Losses of the year, then older losses, come off the older gains first, then the newer ones. There is no choice.
- Minimum tax: 30% of the newer net gain, less the income tax that gain really added, when that is above zero. It needs the year's other income, which Orion does not hold; people on listed government payments are exempt.
- Read the tax office's guidance again before building, planned for May 2027: it had not published its examples yet.

**Stage D, proactive intelligence (first spending, after the gate).** Scheduled research (weekly briefing, refreshes, recurring reviews; first as scheduled Claude sessions on ollie's subscription, API when limits bite); event triage for materiality and thesis impact; ASX announcements feed (email alerts if terms allow, otherwise licensed); discovery (universe, screens, idea pipeline, themes; needs whole-ASX fundamentals, the most likely first paid item); relationship map.

**Intelligence and scoring (D-041, approved 2026-12-19).** Phase 1, free, inside the proof period: FinancialFilings feed into the event spine (D-042); quality and opportunity scores v1 (standard and explorer templates) with score history; signals v1 opening ideas; three alert levels and the opportunity card. Phase 2, free: facts and expectation comparison, developments, the remaining templates, second-order links, AusTender, trial and ABS adapters, the management credibility ledger (#254), a forward-test report. Phase 3, after the gate and only with ollie's approval: a capped Claude API for unattended document reading and more FinancialFilings credits (recommended as the first paid step instead of EODHD fundamentals; decided at the gate), longer price history for backtests, consensus data if it proves worth its cost. Phase 4: patents, news events, hiring data, weight revisions once two years of record exist.

**Stage E, long-term platform.** Analyst consensus data; screens tested on point-in-time history; correlation and factor risk once two years of prices exist (D-029); read-only broker sync (D1); multi-user with business data licences and legal review (D4); trade execution only under D-028 (D5).

Where the original items go: C1 to C5, C7 to C9 and D3's catalyst calendar are built or in progress and stay as they are. C6 announcements: manual part in Stage C (event pipeline), feed in Stage D. D2 risk: measures and stress tests built; factors in Stage E. D1, D4 and D5 move to Stage E.

### Review follow-up (approved by ollie 2026-12-19)

The independent review of 2026-12-19 ([doc](https://claude.ai/artifact/4P34WGNpZkgj4Lkbn3aLhj)) was accepted in full: the essential fixes (T1 to T6, T10, T11, T14, I1, I10; D-034 to D-037), then every "valuable" improvement and every free opportunity and capability it listed. They slot into the stages above as follows; every item is free. Dates are targets for Claude threads working in parallel, one PR at a time.

- **Now (essential, in progress):** release process D-034 (done), production database T2 (orion-prod created; switch pending), point-in-time rows T5, expected returns T11 (PR 231), connector drafts-only T14 (PR 230), source checks and claim review I1 (PR 233), stable thesis indicators T6 (PR 212), proof scorecard D-037 (done), per-parcel roll-over T10 (done).
- **Stage C, by 27 December:** hourly job runs #243, stale-price handling #246, buy-gate override #252, Morningstar sources #255 (20 to 21 Dec); hardening #244, coverage tooling #245, tighter research schema #247 (21 to 22 Dec); structured analyst fields #248, connector tools #249, methods by company type #198 (23 Dec); free event feed #250 (24 Dec); §12 structures #253 (26 Dec); event-driven alerts #251 (27 Dec); plus the open-source ideas #235 to #238.
- **Stage D, free part, by 29 December:** scheduled Claude Code tasks #200 (28 Dec, after the connector is connected to production), management credibility ledger #254 (29 Dec).
- **Later, with a trigger each:** net friction in decision scores #256 (January, once the scorecard has a month of decisions); raw store retention and security master #257 (with discovery); RLS-enforcing connection #258 (before a second user); first paid step #259 (when the proof gate opens: capped API spend before whole-ASX fundamentals, a decision for ollie); correlation and factor exposure (two years of prices, D-029).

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

Estimates assume Claude writes the code and ollie reviews and tests: Stage A about 3-5 weeks, Stage B about 8-12 weeks, at a steady part-time pace. These are guesses; actual dates are in CHANGELOG.md.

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
