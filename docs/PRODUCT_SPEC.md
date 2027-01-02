# Orion product specification

Status: APPROVED by ollie on 2026-12-13 (PR 1 merged; decisions of 2026-12-10 applied). Source: ollie's "Master product vision, architecture and development directive" (2026-12-09). Supersedes the earlier tracker-style draft.

Amendment APPROVED by ollie on 2026-12-19: §1 rewritten from ollie's long-term vision message of 2026-12-19; §7 delivery note (D-031); §16 to §19 added. Nothing already approved is removed.

Which features ship when is in `ROADMAP.md`; how they are built is in `ARCHITECTURE.md`. This document says what Orion must do.

## 1. Vision and user

Orion is ollie's personal investment intelligence system: an analyst, a sceptic and a record keeper in one place, which keeps working when ollie is not looking at it. Its purpose is better long-term investment decisions, ambitious on returns and disciplined on risk. Every output shows its evidence, its assumptions and its uncertainty.

Its five jobs, in order of importance to ollie:

1. **Find opportunities early**: watch filings, announcements, results, news, macro and themes across a wide universe; surface what changed, why it may matter and which companies look mispriced, before they are widely recognised (§16).
2. **Understand companies in depth**: deep enough to state the bull and bear case and what would change the view (§4).
3. **Judge risk and reward honestly**: probability of success, upside, downside, what the price already implies, and what would invalidate the thesis; back speculative ideas when the asymmetry justifies it and say plainly when an idea is bad (§5, §17).
4. **Manage the portfolio as a whole**: concentration, overlapping risks, portfolio fit and opportunity cost of every idea (§8, §17).
5. **Get better over time**: keep every forecast, thesis and decision, score them against outcomes and turn lessons into better methods (§12, §18).

Orion is not a screener, a statement summariser, a buy/sell signal service or an autonomous trader. A private investor's realistic edge is depth and discipline on companies few analysts cover, over a longer horizon than most traders, not speed: Orion is designed to understand earlier, not to read faster. A daily cycle is enough; real-time feeds are out of scope (§15).

- **User now:** ollie, an Australian individual investor using CommSec, researching ASX and international equities. Markets: ASX and US. Reporting currency: AUD (D-012).
- **Later:** possibly other users. The data model is user-scoped from day one. No public registration until a deliberate decision is made (see §12 on licensing and regulation).
- **Never in scope without a new decision:** automatic trading, moving money.

## 2. Modules

One application, nine modules. Each has its own screens; all share one database and the shared services in ARCHITECTURE §3. ollie reaches them through five places: Today, Portfolio, Companies, Watchlist and More (D-069).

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

- First delivery (D-031): an Orion connector (remote MCP server) that ollie's Claude subscription uses, so Claude in ollie's normal chats reads Orion's data and runs Orion's tools at no API cost. The in-app chat screen follows when API spend is approved (D-018). Everything below applies to both.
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

The screen is called Today. It answers, in this order: what should I do, how is my portfolio going, what changed this week, which company is closest to its buy price, what does Orion suggest, and what is coming up. To do and the portfolio value cannot be hidden; the rest can be reordered or hidden.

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

## 16. Discovery and intelligence intake (added 2026-12-19)

- **Coverage tiers**: every security is in the universe (cheap data only), monitored (holdings and watchlists: events and alerts) or covered (full research and valuation). Data calls and AI time are spent by tier.
- **Event pipeline**: every incoming item (announcement, filing, result, insider trade, substantial holder notice, short position change, news article, macro release, price move, an item ollie shares from a phone) becomes one dated, sourced event linked to the companies and themes it touches, with a materiality rating. Alerts, thesis checks and research refreshes read events; a new source is a new adapter, not a new feature. Free sources first: SEC EDGAR filings and insider trades, ASIC short positions, RBA and ABS series, email alerts read from Gmail where their terms allow, a "share to Orion" capture.
- **Research pipeline** (D-182): every company goes through discovery, screen, assessment and deep research and stops at the first it fails, with the reason on record. Companies found, screened, passed on and rejected, the cost of each stage and of each good company, the results of each source and the split between Australian and US companies are shown on Discover. Method: `docs/research/`.
- **Discovery**: transparent screens over the universe (every criterion visible, no black-box scores), an idea pipeline (spotted, triaged, researched, decided, with the reason at each step) and themes (emerging industries or trends with their member companies and the evidence for them).
- **Relationships**: companies linked to competitors, suppliers, customers, themes, industries and directors, each link sourced and dated, so an event at one company reaches the theses it affects.

## 17. Decision quality (added 2026-12-19)

- **Investment policy**: ollie's goals, horizon, maximum position size, maximum share in speculative ideas and required return, stored as versioned data. Orion checks decisions against it and says when one breaks it. The Dashboard shows each limit as a pass/fail rule for the current portfolio (over, near or within the limit). For a broken limit, "Your rules" shows the sums for getting back within it (sell part, or add new money elsewhere) without picking one.
- **Structured theses**: each thesis version has pillars; each pillar has indicators (a stored metric with a threshold, or a manual check) and kill criteria. Orion tracks each indicator's status over time and shows thesis health. Sell conditions are recorded before a buy.
- **Risk and reward per idea**: probabilities on bear, base and bull are required before a buy decision; expected return over 1, 3 and 5 years; downside-to-upside ratio; a risk tier (quality, value, growth, speculative).
- **Market-implied expectations**: a reverse DCF shows the growth and margins the current price requires.
- **Independent challenge**: a separate bear-case pass, produced apart from the research that argues for the idea, is required before a buy decision is recorded. A company whose governance is judged to have serious red flags also needs a written reason to buy anyway (D-186).
- **Bull, bear and judge rounds** (issue #235, learned from TradingAgents and FinRobot): on a published bear case, a new Claude chat writes a bull rebuttal and one bear reply per argument, then a judge marks each point answered, partly answered or unanswered and suggests a kill criterion for open points. Imported as a draft file (`orion-debate`), same evidence rules, immutable once published. The company page shows the latest debate's open points next to the bear case, and each open point can be added to the current thesis as a kill criterion in one click (a new thesis version).
- **Portfolio fit and opportunity cost**: a "what if I add this" check (concentration, exposures, policy limits) and one expected-return ranking across holdings and watchlist.

## 18. Learning from decisions (added 2026-12-19)

- Every forward-looking statement (forecast figure, scenario probability, dated event, expected return) is stored with a resolution rule and scored when it resolves; probabilities get a calibration score (Brier score) by sector and risk tier.
- Decisions, sales and passed ideas are tracked against a benchmark index, so missed opportunities count as well as losses.
- Bias checks on ollie's own record: thesis rewritten after a price fall, conviction rising without new evidence, averaging down without new information, anchoring to purchase price, concentration creep.
- Management credibility: guidance and promised milestones against what was delivered and when. Source track record: which publishers and commentators proved right.
- Claims age: research shows how much of its evidence is older than its review window.

## 19. Methods by company type (added 2026-12-19)

A DCF assumes positive, forecastable cash flows. For companies without them Orion uses methods that fit: cash runway and expected dilution from quarterly cash flow reports (ASX Appendix 4C and 5B) for explorers and early-stage companies; resource-based valuation for miners; milestone-risked value for biotech. The method used is part of each valuation version.

Research follows a playbook for the company's type (explorer or developer, producing miner, biotech, bank, property trust, software, or general): what the report must cover and which valuation method fits. Playbooks are versioned, and each research version records the playbook and version it followed (issue #237).

## 20. Intelligence, scores and signals (added 2026-12-19, D-041)

Full design and reasoning: Claude Doc "Orion intelligence, scoring and opportunity system: design" (https://claude.ai/artifact/7oaKXJWLAGZsXc1Q7nZiZ1).

- **Intelligence layer**: every item from every source is one dated event (when it happened, when it was published, when Orion learnt it). Events are de-duplicated and grouped into developments, linked to companies and through the relationship map to competitors, suppliers, customers and themes (second-order links labelled), and turned into facts (metric, value, unit, period, evidence category, excerpt). Each fact is compared with what Orion expected (thesis indicators, predictions, guidance, consensus where captured); differences and contradictions are flagged; Claude proposes any assumption change and the finance library computes its effect on value per share, scores and thesis status. Any past view can be rebuilt as it stood on a date.
- **Company quality score (0 to 100)**: how good the business is, regardless of price. Pillars and weights by industry template (standard: business quality and moat 25, financial strength 20, growth 20, management and capital allocation 15, industry and durability 20; explorer or developer: asset quality 30, funding runway and dilution 25, management 20, path to production 15, commodity and jurisdiction 10; producing miner, biotech, bank or insurer and property or infrastructure templates as in the design). Sub-factors score 0 to 10 from written metric thresholds or anchored rubrics; missing data scores 5 and lowers confidence. Shown with a range, pillar points, strongest and weakest pillar, evidence per sub-factor, what would move it, and a confidence grade A to D (D shows "insufficient evidence", no number).
- **Risk rating (1 to 5)**: separate from quality; measured volatility and drawdown, balance-sheet stress and the research risk register (financial, operational, regulatory, competitive, geopolitical, execution).
- **Opportunity score (0 to 100)**: whether buying now is likely to reward the risk. Risk-adjusted expected return and upside 35, downside protection 10, expectation gap 20, catalysts and timing 15, evidence strength 10, tradability and portfolio fit 10 (version 2, D-079; the last rewards adding a sector or currency ollie lacks). Hard rules: expected return below the required return caps it at 50; no bear case, a broken kill criterion or a policy breach stops a pick, buy candidate or special situation (D-206); results or big news after the valuation hold a pick back until it is redone (D-115); governance judged "Serious red flags" stops a pick whatever the score (D-186); quality grade D hides it. Quality and opportunity cut-offs start at 65: buy candidates, wait for the price (entry price set), special situations (small size, firm exits), not now. The measured half follows the latest price, valuation and quality score every day (D-073); the judgements stay as ollie saved them.
- **Signals**: rules defined in advance over events and data (director buying cluster, contract at least 10% of revenue, quarterly cash receipts accelerating, guidance raised, new substantial holder, short interest turning, price below the bear case, a strong reaction to results on heavy trading (D-108), sales growth and margin turning in the newest quarter (US, D-109); later government contracts, trial milestones, theme momentum). A firing opens an idea carrying the ten opportunity questions (what happened, evidence, first available, why overlooked, what next, financial impact, price impact, timeframe, invalidation, how much is priced in), each answer labelled by evidence category. Each signal shows its own hit rate.
- **Timing**: entry price = where probability-weighted expected return equals the required return plus 3 points; staged entry for speculative and catalyst ideas; holding style (catalyst trade, medium-term re-rating, long-term compounder) set by the evidence; exits written before a buy; technical levels shown as context only. Catalyst trades are "untested" until a signal has a measured record.
- **Alerts**: act now (push; broken kill criterion, halt, raise, takeover or guidance cut at a holding, buy candidate entering its entry range, or a company the daily scoring turns into one of Orion's picks), review today (daily digest), for the record (weekly briefing). Each alert gives what happened, what was expected, the difference, the effect on value and thesis, and a review step, never a trade instruction.
- **Learning**: every score run, signal firing, recommendation and entry is stored and judged against later returns against a benchmark; quarterly report by score band and rank correlation per pillar and signal, with uncertainty shown. Point-in-time backtests only for quantitative pillars. Weights change only through the quarterly review, must improve a later period they were not fitted to, move at most 5 points per review, and each change is a new weights version with a decision record.
