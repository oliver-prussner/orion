# Orion product specification

Status: DRAFT for ollie's approval (2026-12-09; ollie's decisions of 2026-12-10 applied). Source: ollie's "Master product vision, architecture and development directive" (2026-12-09). Supersedes the earlier tracker-style draft.

Which features ship when is in `ROADMAP.md`; how they are built is in `ARCHITECTURE.md`. This document says what Orion must do.

## 1. Vision and user

Orion is an integrated investment intelligence system. It researches listed companies in depth, models their value, compares opportunities, manages and monitors a portfolio, and learns from its own past forecasts. Every output shows its evidence, its assumptions and its uncertainty.

- **User now:** ollie, an Australian individual investor using CommSec, researching ASX and international equities. Markets: ASX and US. Reporting currency: AUD (D-012).
- **Later:** possibly other users. The data model is user-scoped from day one. No public registration until a deliberate decision is made (see §12 on licensing and regulation).
- **Never in scope without a new decision:** automatic trading, moving money.

## 2. Modules

One application, nine modules. Each has its own screens; all share one database and the shared services in ARCHITECTURE §3.

| Module | Responsibility | Owns | Reads from |
| --- | --- | --- | --- |
| Dashboard | Shows what matters now and what needs attention | Dashboard layout and widget settings | Every other module, read-only |
| Research | Produces and maintains structured, sourced company research and theses | Research reports, sections, claims, theses | Securities, financial data, sources, valuations |
| Chat | Conversational access to everything Orion knows; can start new research | Conversations, messages | Research, portfolio, valuations, comparisons, financial data |
| Portfolio | Accounts, transactions, holdings, performance, exposure | Accounts, transactions, lots, portfolio snapshots | Securities, prices, FX, research (links) |
| Comparisons | Side-by-side evaluation of several companies | Comparison sets and their conclusions | Financial data, research, valuations |
| Valuation | DCF, comparables, scenarios, sensitivities, intrinsic value | Valuation models, assumptions, forecasts | Financial data, prices, research |
| Watchlists | Monitored securities not necessarily owned | Watchlists and items | Securities, prices, research status, valuations |
| Automations | Scheduled and triggered jobs, alerts, run history | Automation definitions, runs, alerts | Everything, through shared services |
| Settings | Preferences, data providers, API keys status, users | Settings | — |

A watchlist company must move naturally into research, valuation and comparison: each of those screens opens from a security with one click and reuses the same security record.

## 3. Evidence standards (apply to every module)

Every statement Orion stores or shows that matters to a decision is a **claim** with exactly one evidence category:

1. Verified fact
2. Company-reported historical information
3. Company guidance
4. Analyst consensus
5. External research or opinion
6. Orion assumption
7. Analytical inference
8. Speculation

Rules:

- Categories are shown in the UI (label or colour) and never merged.
- Each material factual claim links to a source with: source name, URL or document reference, publisher, publication date, reporting period, financial period, retrieval date, and a supporting excerpt where useful.
- Orion flags outdated, conflicting, incomplete or unverified information instead of hiding it.
- Orion never invents figures, sources, estimates or guidance. If it cannot verify something it says so.
- Source priority: annual, half-year and quarterly reports; financial statements; regulatory filings; company announcements; investor presentations; earnings calls and transcripts; official government and regulator publications. Reputable secondary sources only supplement these.
- Financial data keeps its original currency, units, reporting period and accounting basis. Any normalisation or period adjustment is recorded and visible.

## 4. Research

A research report on a company covers, as structured sections:

1. **Business analysis**: overview and history, business model, revenue generation and segments, products and services, customers, geographic exposure, cost structure, distribution, suppliers and dependencies, cyclicality, industry positioning.
2. **Competitive advantages**: moat sources (brand, switching costs, network effects, scale, cost, IP, barriers to entry), threats and durability. Must separate evidence of an advantage from management's claims about one.
3. **Management and capital allocation**: experience and track record, incentives, insider ownership, acquisitions and divestments, buybacks, dividends, debt management, governance, delivery against past stated goals.
4. **Financial analysis** across multiple years: revenue growth, gross profit and margin, operating income and margin, EBITDA where relevant, net income, EPS, operating cash flow, free cash flow, capex, working capital, ROE, ROIC, ROA, leverage, liquidity, interest cover, dilution, capital structure. Identifies trends, inconsistencies, deterioration and improvement, and tests earnings quality (do profits become cash?). All ratios are computed by the finance library from stored statements, not by the AI.
5. **Industry and macro**: market size, growth, structure, market share, supply and demand, regulation, disruption, sensitivity to the economy, rates, currencies and commodities.
6. **Growth and risks**: drivers and catalysts; operational, financial, competitive, regulatory, management, technology, customer and supplier concentration, execution and macro risks; paths to permanent loss of capital. Includes an explicit **"why this could fail"** section that argues against the thesis.
7. **Overall assessment**: business quality, financial strength, competitive position, management quality, growth prospects, risk, valuation (linked to the Valuation module) and attractiveness, each with reasoning and stated uncertainty. Orion may conclude "insufficient evidence" and must not force a positive or negative view.

Research workflow:

- Start research from a security (search, watchlist, holding or chat).
- Orion gathers sources (provider data, filings, announcements, company documents), drafts sections with claims, and runs the financial analysis through the finance library.
- ollie reviews; a report version is **published** and becomes immutable. Later updates create a new version with a summary of what changed and why.
- Each holding or watchlist item shows its research status: none, draft, published (date), review due.

## 5. Valuation

- **DCF**: revenue projections, margins, tax, capex, D&A, working capital, free cash flow, discount rate (WACC with its inputs shown), terminal growth and value, enterprise value, net debt bridge, equity value, shares outstanding, value per share.
- **Comparable companies**: peer selection with reasons, market cap, EV, EV/revenue, EV/EBITDA, P/E, P/FCF, growth and profitability comparisons, relative value.
- **Scenarios**: bear, base and bull, each a full set of explicit assumptions (not a percentage haircut).
- **Sensitivity**: tables for revenue growth, margin, discount rate, terminal growth and exit multiple.
- **Conclusions**: intrinsic value range, current price, margin of safety, potential entry price, expected return, upside and downside, risk/reward, and the reasons for under, fair or over valuation, always shown with assumptions, limitations and uncertainties.
- **Integrity**: all maths runs in the tested finance library; the AI may propose assumptions with reasons, labelled as Orion assumptions. Each valuation version stores its inputs, outputs and the data snapshot used, so it can be reproduced exactly.

## 6. Comparisons

- Compare two or more companies on business quality, moat, management, growth, profitability, margins, cash flow, ROIC, balance sheet, debt, industry position, growth opportunities, risks, valuation and expected return.
- Use aligned reporting periods; show where fiscal years, accounting standards (e.g. IFRS vs US GAAP) or data availability differ.
- Explain relative strengths and weaknesses and which company is strongest under the stated assumptions. Never rank on a single metric, and decline to rank when evidence is insufficient.

## 7. Chat

- A dedicated chat screen, plus a "discuss" entry point from any research report, valuation, holding or comparison.
- Uses the same research store and services as Research: if a report exists, Chat retrieves and discusses it without it being pasted in.
- Can answer about companies, markets, the portfolio, holdings, past research, valuations, decisions, industries, concepts, risks and comparisons.
- Can run what-if scenarios by calling the Valuation service (deterministic maths), and can start a new research job.
- Every answer distinguishes: retrieved from Orion's records, verified data, new research done for this answer, and its own reasoning. Sources are cited.
- Conversations are stored and searchable, linked to the companies they discuss.

## 8. Portfolio

- Multiple accounts, each with a base currency.
- Transactions: buy, sell, deposit, withdrawal, dividend (with franking credits recorded for ASX), fee, interest, corporate actions (splits, consolidations, bonus issues, rights issues, DRP allocations, capital returns, mergers and spin-offs as later work).
- Entry, automatic where possible (D-013): CommSec trade confirmation emails imported automatically for new trades; a one-off CommSec Transactions CSV for history; CommSec Holdings CSV uploads as a reconciliation check; manual forms as fallback. All imports show a preview or review state, validate, and detect duplicates. Other brokers via saved CSV mappings later. Broker sync later and read-only.
- Derived, never hand-edited: holdings, parcels (lots), cost basis, cash balances, realised and unrealised gains, daily portfolio valuations.
- Performance: time-weighted return, money-weighted return (IRR), annualised returns, any date range; contributions and withdrawals separated from investment performance.
- Exposure: asset class, sector, country, currency, account, single-holding concentration.
- Each holding links to its research, thesis, valuation and notes.
- Cost basis: each purchase is its own parcel; sales use the oldest parcels first by default (D-014). Performance figures are not tax figures; no tax reports in the MVP.

## 9. Watchlists

- Multiple watchlists; add and remove securities.
- Per item: company summary, current and historical price, latest valuation and margin of safety, research status, thesis, catalysts, notable changes in fundamentals.
- One click into research, valuation or comparison.

## 10. Dashboard

Eventually: portfolio value and performance, holding performance, allocation, sector and geographic exposure, concentration, important announcements, upcoming catalysts, research needing review, valuation opportunities, watchlist developments, material fundamental changes, portfolio risks, recent Orion activity. Configurable; shows what needs attention rather than everything.

## 11. Automations and proactive intelligence

- Configurable recurring or triggered jobs: daily portfolio summary, announcement monitoring, results monitoring, watchlist monitoring, valuation thresholds, research refresh, fundamental change detection, risk alerts, catalyst reminders, periodic portfolio reviews, recurring company research.
- Each automation has a schedule, a run history, error handling and a record of what it did and what it cost.
- Alerts explain why they fired and link to evidence. Materiality thresholds keep noise down.

## 12. Continuous improvement and retrospectives

- Orion keeps every version of research, assumptions, valuations, forecasts, theses, conclusions, recommendations and decisions, with the market context at the time.
- When new results arrive, Orion compares them to earlier forecasts: what was right, what was wrong, which assumptions failed, what was missed, whether the thesis or the method should change, and what lessons apply to future work.
- Forecasts and observed outcomes are stored separately; old research is never edited to look better.
- Lessons feed back into research templates and checklists through documented, versioned changes.

## 13. Decisions and recommendations log

- ollie can record an investment decision (buy, sell, hold, watch, pass) with reasons, linked to the research and valuation versions it relied on. Retrospectives evaluate these later.
- Orion's "recommendations" are structured assessments for ollie's own decisions. If Orion is ever used by other people, recommendations may count as financial product advice under Australian law and need legal review first.

## 14. Non-functional requirements

- Responsive Progressive Web App for Chrome on desktop and mobile.
- Security as in CLAUDE.md §6 and ARCHITECTURE §9.
- Every figure reproducible: stored inputs, versioned methods, logged AI runs.
- Daily backups of the database once real portfolio data is stored.
- Cost: free tiers and free workarounds first; paid services only by explicit decision (D-015).

## 15. Out of scope until a later decision

Automatic trading; public registration; tax reporting; options, futures and crypto analytics; real-time streaming quotes; native mobile apps.
