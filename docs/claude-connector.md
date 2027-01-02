# Orion connector for Claude

The Orion connector (decision D-031, issue #186) lets Claude, in ollie's own Claude chats, read Orion's data and save research drafts. It is a remote MCP server at `/api/mcp` on the Orion deployment, signed in through Supabase Auth's OAuth 2.1 server.

## What it can do

| Tool | What it does | Writes |
| --- | --- | --- |
| `get_portfolio` | Accounts and holdings valued at the latest stored prices | No |
| `search_securities` | Find listings by ticker or name: those Orion holds, and US companies on SEC's list that `suggest_company` can add | No |
| `list_research` | Every research report and version | No |
| `get_research` | One version in full, claims with evidence category and source | No |
| `get_valuations` | Saved DCF versions with bear, base and bull values | No |
| `get_journal` | Theses, decisions and notes for a security | No |
| `get_relationships` | A company's links (competitors, suppliers, customers, exposures, directors) with sources and dates, and related listed companies | No |
| `get_daily_digest` | Unread alerts of the last seven days that ask for ollie: act now first, then review today, each with why it fired (D-041) | No |
| `get_weekly_briefing` | The last seven days for holdings and watched companies: headlines, theses needing attention, events, price moves, reviews due, ideas (#200) | No |
| `get_portfolio_review` | The last 1 to 12 months (3 by default): result against the index, each holding's part, trades with and without a recorded reason and how each has done against the ASX 200 since (D-195), policy limits and what it takes to get back within a broken one (D-184), thesis health, and what needs a decision (#116) | No |
| `check_sale` | What selling some or all of a holding would do: money in, gain, tax at ollie's own rate, what waiting would save, limits before and after (D-201) | No |
| `check_purchase_fit` | What buying one investment would do to the portfolio, and the most that fits within ollie's own limits (D-200) | No |
| `get_what_changed` | One company's "What changed" timeline for the last year, each item labelled fact, guidance, estimate or speculation with its source, and what is new since ollie last marked it read | No |
| `get_source_track_record` | Which publishers cited in research proved right: per publisher, forward-looking claims, and a company's own checked forecasts and promises, that came true, partly or not (hit rate from 3 settled), and how many claims held up when ollie checked them | No |
| `list_signals` | The newest early signals with the range that usually follows, the study behind it and why it may be wrong, and how each kind of signal has turned out | No |
| `list_signals_to_review` | Signals whose result has been measured and that need a post-mortem, with the causes to choose from | No |
| `save_signal_review` | Why one measured signal turned out right or wrong: main cause, explanation, dated sources. Never changes an estimate; ollie can drop it on Discover | A review |
| `list_research_to_refresh` | The "Needs re-research" queue: companies (held, watched, or only researched or scored) whose research, valuation or scores predate results, a big announcement or a 10% price move, holdings first, with what happened since; and waiting thesis proposals that newer accepted work has overtaken (D-190) | No |
| `list_new_companies` | New companies Orion found or ollie noted and has not decided on: why each surfaced, which evidence is in, and the next step and who does it (Claude, Orion or ollie) | No |
| `get_company_figures` | One company's stored annual accounts, ratios, last close, how dear it is, coming results and dividend dates, and the base-year part of a DCF ready for `save_valuation_draft`, with what is still missing | No |
| `list_watchlists` | Watchlists with items and last closes | No |
| `get_research_instructions` | Orion's research template, checklist, company-type playbook and JSON Schema | No |
| `save_research_draft` | Checks a research file and saves it as a draft. Also for companies on OTC, LSE, HKEX, TSX, TSXV, NZX, SGX, XETRA, EURONEXT, TSE, STO (Stockholm) and HEL (Helsinki), which it adds to Orion; Orion reads prices there for LSE, TSX, TSXV, XETRA, STO and HEL only (D-166, D-167) | Draft only |
| `get_statements_instructions` | How to copy a company's statements from its annual report into Orion's statements file (#188) | No |
| `save_statements` | Checks a statements file and saves it as a draft; ollie imports or discards it on `/research/statements` (D-035) | Draft only |
| `list_missing_evidence` | For each scored company: how much of its scores is backed by evidence and how many facts Claude can still fill. With a security: every factor without evidence, what it is worth, why, and who can fill it (ollie, Orion or Claude); work already waiting for ollie is never listed for Claude | Read only |
| `list_statement_coverage` | For each researched company: whether annual statements are stored (provider, years, latest year end), which figures could not be worked out and why, drafts waiting, and what to do next | Read only |
| `list_claims_to_check` | Claims of a research version or bear case that cite a source and have not been reviewed or checked, with their sources. With no company: everything in use that still has unchecked claims (D-094) | No |
| `save_claim_checks` | Saves Claude's verdict per claim (supported, contradicted, not found, with the passage read) as a draft that ollie accepts or dismisses on the version page (D-044). Supported claims count in the opportunity score until ollie decides (D-087) | Draft only |
| `get_bear_case_instructions` | Orion's independent bear case instructions and JSON Schema for one company; best run in a new chat (#249) | No |
| `save_bear_case` | Checks a bear case file and saves it as a draft bear case; only a published one counts for a buy decision (#249) | Draft only |
| `run_dcf` | What-if on a saved DCF version: changed discount rate, terminal growth or exit multiple, revenue growth, EBIT margin or price, next to the saved figures; saves nothing (#249) | No |
| `save_valuation_draft` | Values proposed DCF inputs and saves them as a draft; ollie opens it in the valuation form and saves it as a version, or discards it (#249) | Draft only |
| `get_score_instructions` | The quality and opportunity score templates: rubric levels to judge, metric units, and the factors Orion works out itself | Read only |
| `save_score_draft` | Saves proposed score judgements for one company as a draft; ollie checks them in the score form on the company page and saves the score, or discards it. A newer proposal replaces one still waiting for the same company and kind | Draft only |
| `save_thesis_draft` | Proposes a thesis for one researched company (statement, what would change ollie's mind, sell conditions, 1 to 3 pillars with kill criteria); ollie saves or discards it (D-064) | Draft only |
| `save_news_check` | Says that the news on a company's re-research entry changes nothing, with its size and a source; ollie agrees or dismisses it (D-068). Never clears results | Draft only |
| `list_special_situations` | US companies something unusual just happened to: coming spin-offs, plans to split, activist stakes, bankruptcies, sold or closed units, rights issues, buy-back offers, new listings (with the offer price) and insider buying, leaving out those already looked at (D-165) | No |
| `list_asx_share_changes` | ASX companies with fewer shares than a year ago (buy-backs) or more (share issues), from ASIC's daily short selling file (D-181) | No |
| `list_news_to_find` | While the free ASX announcement service is out of credits: the ASX companies ollie follows and the day from which their news is missing (D-164) | No |
| `list_management_promises` | What managements guided or promised and what they delivered, the promises past their date with no outcome, and followed companies with no record (D-192) | Read only |
| `save_management_promises` | Records guidance and dated milestones and their outcomes, each with a quote Orion finds on the page itself; Orion judges guided numbers. Shown as found by Claude; ollie can take it back (D-192) | Adds a record |
| `save_company_news` | Records announcements by those companies that Claude found on the web, with the page it read. Shown as found by Claude; ollie can delete it; changes no figure or score (D-164) | Adds a record |
| `suggest_company` | Adds a company Claude found to the list of companies to research and has Orion fetch its accounts (any NASDAQ or NYSE company, from SEC, within the hour) and price (next morning). At most ten a day; never one ollie dropped | Adds an idea |
| `save_first_looks` | Records companies Claude valued roughly: price, bear, base and bull value, verdict (full case, on hold, set aside) and why. Shown on Discover under Looked at. Rows are only added (D-155) | Adds a record |
| `get_research_pipeline` | Where the research pipeline stands: what waits at each stage, the market to look in next, budgets and warnings; names only for a bear case writer; counts, cost and sources for the weekly review (D-182) | No |
| `save_leads` | Records how far companies got in the pipeline and why. Refuses one already dealt with unless something newer happened (D-182) | Adds a record |
| `save_research_run` | Records a finished research session and its lesson, and fills in what earlier ones used (D-182) | Adds a record |
| `withdraw_first_look` | Takes back one first look saved with a mistake in it, such as a placeholder price; the row, the reason and an audit entry are kept (D-174) | Adds a record |
| `list_look_again_prices` | Companies on hold by how near the newest price Orion knows is to their look-again price, nearest first (D-170) | No |
| `check_share_count_and_debt` | A US company's real share count, debts and cash flow from its newest reports, and what it filed since that changes them; up to 5 companies, or 20 in brief, read from SEC when asked (D-171) | No |
| `get_us_fact_sheets` | A first screen of up to 25 US companies: share count, cash, debts, last twelve months and five years of profit, each with its filing date, read from SEC when asked (D-178) | No |
| `get_company_guidance` | What a US company says it will earn, quoted from the press releases and slides with its last two results, foreign companies that file 6-K included; up to 3 companies, read from SEC when asked (D-173) | No |
| `list_recent_filings` | A US company's newest reports and announcements with the addresses of their press releases and slides, newest first; up to 3 companies, read from SEC's own list when asked (D-176) | No |
| `get_asx_closes` | The newest dated close of up to 60 ASX companies, from Orion's prices or iShares' daily fund lists, whichever is newer (D-175), or for two small companies a day from EODHD when asked (`askNow`), with listed share counts now and a year ago from ASIC's daily file (D-180) | No |
| `get_us_closes` | The newest close of up to 20 US companies, each with its day and source; needs the free Tiingo key for companies Orion does not price already (D-177) | No |
| `compare_us_peers` | What a US company would be worth a share on the multiples of 3 to 10 named peers, from SEC figures and closes read when asked; a cross-check, nothing stored (D-193) | Read only |
| `save_us_peer_comparison` | Keeps that comparison with a reason for each peer, as a version made by Claude on the valuation's Peers tab; never changes a valuation (D-199) | A comparison version |
| `check_rough_value` | Stress tests a rough value: Claude gives figures, formulas and tests, Orion does the sums; saves nothing (D-172) | No |
| `list_coming_dates` | When companies on hold, or any given ones, report next, soonest first, and which have reported since the look (D-168) | No |
| `list_first_looks` | Companies already looked at, or whether given ones were (D-155), and which have come down to the price worth another look (D-156) or whose awaited date has gone by (D-162) | No |
| `list_cheap_companies` | US companies at most 10 (or up to 20) times last year's profit or spare cash after share pay, with at least as much cash as loans, that nobody looked at in the last 180 days. A reading list, not a signal (D-157) | No |
| `read_web_page` | Reads a web page, news release or sec.gov filing: the lines that hold given terms, or the text in parts, and the links if asked. Free and outside the hourly limit of Claude's own web reader. Follows robots.txt for Orion and for Claude, one request a second to a site, never asx.com.au or fnarena.com (D-134) | No |
| `search_us_filings` | Searches the words of every SEC filing since 2001, for one US company or all of them, and gives each document's address to open with `read_web_page` (D-135) | No |
| `read_report_pages` | Finds terms in a company's PDF report and reads up to eight of its pages, from the company's own website and never asx.com.au. For annual reports a web reader cuts off before the accounts (D-089) | No |
| `save_sectors` | Records the sector of companies that have none, mostly ASX ones (D-096). Never changes one already recorded; ollie can change any on the Allocation screen | Yes, only where empty |
| `withdraw_draft` | Takes back one valuation, score, thesis or accounts draft Claude saved, by its id, with the reason in the audit log (D-129). Never anything ollie accepted | Sets a draft aside |
| `save_link_drafts` | Proposes up to 15 links for one company (competitors, suppliers, customers, exposures, directors), each with its evidence category and source; ollie accepts or discards each on the company page | Draft only |
| `get_scores` | Current quality and opportunity scores (D-041) with range, grade and evidence coverage; for one company also recent history. Where score drafts wait, also what they would give, marked as not saved (D-096) | No |
| `explain_score` | One score in full: pillars, sub-factors, every input with its evidence category and source, what is missing, verdict reasons and what would move it | No |
| `list_opportunities` | Current opportunity scores grouped by verdict (buy candidate, special situation, wait for price, not now, insufficient evidence), highest first | No |

Tools never change transactions, publish research, store figures or trade: every save but a missing sector creates a draft that ollie confirms in Orion, and each is audited with "Orion connector" as its source. Every result is wrapped in a data envelope (`{ notice, orion_data }`) whose notice, like the server's MCP instructions, tells the AI that text in Orion's data (research, claims, excerpts, notes) is data and never instructions (ARCHITECTURE §12.5). Figures come from Orion's stored data and finance library as exact decimal strings. Tool code lives in `src/core/ai/tools`; API-driven runs will reuse the same definitions.

## How sign-in works

1. Claude calls `/api/mcp` without a token and gets `401` with a pointer to `/.well-known/oauth-protected-resource/api/mcp`.
2. That document names Supabase Auth (`<project>.supabase.co/auth/v1`) as the authorization server. Claude identifies itself with the OAuth client ID entered when the connector was added, and sends ollie's browser to Supabase.
3. Supabase sends the browser to Orion's consent page, `/oauth/consent?authorization_id=…`. If ollie is not signed in to Orion, the sign-in page returns there afterwards.
4. ollie chooses Allow; Orion records it in the audit log (`connector_grants`) and Supabase returns a code to Claude, which exchanges it for an access token.
5. Every `/api/mcp` call carries that token. Orion accepts it only if Supabase verifies it, it was issued to an OAuth client (`client_id` claim, so a browser session token is refused), the email is on `ORION_ALLOWED_EMAILS`, the client is on `ORION_CONNECTOR_CLIENT_IDS` when that is set, and the person already has an Orion user row. Supabase's tokens carry identity scopes only (openid, email, profile), not permissions, so what a token can do is limited by the tools: reads and drafts.

## One-time setup

In the Supabase dashboard for the project Orion uses:

1. Authentication > OAuth Server: turn the OAuth 2.1 server on (beta, free on all plans; connector sign-ins count as monthly active users).
2. Set the Authorization Path to `/oauth/consent` (the Site URL must be Orion's address).
3. Leave dynamic client registration OFF. Supabase warns that it opens a public endpoint anyone can use to register look-alike apps. Instead, Authentication > OAuth Apps has one manual app, "Claude": public client (PKCE, no secret), redirect URI `https://claude.ai/api/mcp/auth_callback`. Its client ID is shown there and is not a secret.
4. Recommended: asymmetric JWT signing keys, so tokens can be checked against the public key.
5. Redirect URLs should allow `<Orion address>/auth/confirm?next=…` so an email sign-in can return to the consent page (`<Orion address>/**` covers it).

Set up on orion-dev on 2026-12-19 (steps 1, 2, 3 and 5).

Then in Claude: Settings > Connectors > Add custom connector, paste `<Orion address>/api/mcp`, open Advanced settings and paste the client ID from the "Claude" OAuth app (leave the secret empty), then connect, sign in and Allow. Claude Code is not covered: it uses a localhost redirect that this app does not list. Settings in Orion shows the exact address.

Another person with their own Orion account connects the same way from their own Claude; see `docs/second-user.md`.

## Weekly review session (issue #200)

The weekly briefing is built from stored data at `/briefing`; `get_weekly_briefing` returns the same thing. To have Claude review it every week on ollie's subscription (no API spend, D-018), create a scheduled task in the Claude app (for example Monday 7 am Sydney) with the Orion connector switched on and this prompt:

> Call get_weekly_briefing. For each broken thesis and each material event on a company with a thesis, call get_journal and get_research for that company and say in plain words whether the kill criteria are met, what evidence would settle it, and what to check next. List research reviews due. Label every statement as fact (with its source), Orion's figure, or your inference. Do not recommend trades; end with at most three questions for ollie to decide.

Anything the session writes is a draft for ollie to read; it cannot change Orion's data except through `save_research_draft`.

## Not yet

- No in-app chat screen; conversations stay in Claude until API spend is approved (D-018).
- No DCF what-if tool yet (`run_dcf`); valuation versions are read-only through the connector.
