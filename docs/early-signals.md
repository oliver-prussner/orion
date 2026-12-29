# Early signals from public sources

Which public sources Orion watches for early news about a company, what studies say usually follows, and how Orion checks itself (D-054). Sources and studies checked 2026-12-24 to 2026-12-25; re-check a source's terms before relying on it for another user (`data-licences.md`).

## What to expect

Public news is read by many people within minutes. The effects studies find are small on average, mostly shrink after they are published, and hide wide ranges. Orion therefore never says a share "will" rise: it gives a range against the market index for 1, 3, 6 and 12 months, the reason it may be wrong, and later marks itself.

## How a signal becomes an estimate and a mark

1. A job reads a source and stores what happened as an event (kind `public_record` for registers and contracts, `filing` for company filings), with its link.
2. A rule in `src/core/research/signals.ts` decides whether it is worth a signal: a kind, a direction (opportunity or warning) and the day the news was first public.
3. The daily job `record-signal-outlooks` writes one estimate per signal and never changes it (`signal_outlooks`).
   - **Centre:** for a US company of known size and a tested rule, the average of Orion's own test on past data, moved one standard error towards zero (D-059, below). Otherwise the average effect a study measured, cut by 58% (the fall McLean and Pontiff found in returns after publication). With neither, zero.
   - **Width:** the share's own price moves over the past year, or an assumed 60% a year when too few prices are stored.
4. After 1, 3, 6 and 12 months the share's return from the first close after the estimate is compared with an index fund on the same market.
5. From ten measured results of a kind, Orion's own average starts to move the centre of later estimates; the study counts as 20 results. Below 20 results Orion says it is too early to judge.
6. Claude then looks up why a signal was right or wrong and saves one main cause with its sources (D-055). A cause shared by five different signals is shown as a lesson beside new ones.

There is no 24-hour or 7-day mark: over days, a share's ordinary moves drown any effect this small.

## Orion's own test on past data (backtest)

Four US rules were run over every filing from January 2010 to November 2025 (D-059). It is history, not Orion's live record. Average against the S&P 500 fund, dividends left out; in brackets, against companies of the same size in the same months. "Beat" is the share of cases that beat the fund.

| Rule | Company worth | Cases (12 months) | After 3 months | After 12 months | Beat over 12 months |
| --- | --- | --- | --- | --- | --- |
| Late report | under US$300m | 2,775 | -9.1% (-6.5%) | -27.5% (-19.8%) | 26% |
| Late report | US$300m to US$2bn | 921 | -5.7% (-3.4%) | -11.4% (-7.0%) | 36% |
| Late report | US$2bn or more | 327 | -4.0% (-3.4%) | -14.8% (-11.9%) | 34% |
| Auditor change | under US$300m | 1,724 | -5.7% (-3.8%) | -24.4% (-17.4%) | 27% |
| Auditor change | US$300m to US$2bn | 754 | -1.4% (-0.3%) | -6.9% (-4.5%) | 37% |
| Auditor change | US$2bn or more | 298 | -1.4% (-0.4%) | -2.9% (+0.2%) | 38% |
| Withdrawn figures | under US$300m | 654 | -6.0% (-2.0%) | -13.0% (-3.4%) | 39% |
| Withdrawn figures | US$300m to US$2bn | 435 | -4.4% (-1.0%) | -7.3% (-2.0%) | 50% |
| Withdrawn figures | US$2bn or more | 122 | -2.4% (-1.5%) | -12.5% (-9.1%) | 33% |
| Insiders buying | under US$300m | 8,845 | +0.3% (+2.1%) | -1.4% (+4.1%) | 40% |
| Insiders buying | US$300m to US$2bn | 7,385 | -0.3% (+0.6%) | -1.5% (+1.4%) | 41% |
| Insiders buying | US$2bn or more | 6,968 | -0.3% (+0.3%) | -3.4% (-0.7%) | 42% |

What to take from it: a late report was the clearest warning, at every size. An auditor change mattered at small companies and not measurably at large ones. Insider buying helped a little against similar companies when they were small, but not against simply holding the index. The stricter rule for the whole-market scan (three buyers, US$200,000) did no better: 1% to 6% behind the index over a year.

To run it again: the "Backtest" workflow, part `signals` (about 15 minutes), then replace `src/core/research/signal-backtest-data.ts` with the new log's figures. The Australian rules can't be tested for free: no free source has more than a year of ASX prices.

## Studies behind the estimates

| News | What was found | Source |
| --- | --- | --- |
| US insiders buying | About 0.4% a month better than the market for a year (1975 to 1996). Sales said little. | [Jeng, Metrick and Zeckhauser](https://www.nber.org/papers/w6913) |
| Several US insiders buying together | Over 2% in the following month | [Alldredge and Blank, 2019](https://econpapers.repec.org/RePEc:bla:jfnres:v:42:y:2019:i:2:p:331-360) |
| Australian directors buying | Large companies +2.3% over 6 months; small companies 17% worse after a year (2005 to 2015) | [Study of 21,387 trades](https://core.ac.uk/download/212722098.pdf) |
| Australian directors selling | Large companies fell short of similar-sized ones by 1.8% in the 20 trading days after the notice, 5% by 60 days and 11% by 250 days after the sale (2005 to 2015) | [Same study](https://core.ac.uk/download/212722098.pdf) |
| Activist takes 5% or more (13D) | 7 to 8% around the filing, much of it before the filing; 62% rose (2001 to 2006) | Brav, Jiang, Partnoy and Thomas, 2008 |
| US company files its report late | Shares lagged for months, more so when the reason was not about accounting | Bartov and Konchitchki |
| Report wording changes a lot | Those companies lagged others by 0.31 to 0.56% a month (1995 to 2014) | [Cohen, Malloy and Nguyen, "Lazy Prices"](https://www.nber.org/papers/w25084) |
| Auditor resigns or is dismissed | A fall on the day in some cases, no drift after | [Lynch, 2008](https://core.ac.uk/download/211326746.pdf) |
| ASX short positions | Level matters, change does not: the least shorted fifth of the ASX 200 beat the most shorted by about 0.85 to 1.2% a month after adjusting for risk, nearly all of it from the least shorted (2012 to 2014) | [Comerton-Forde, Do, Gray and Manton](https://minerva-access.unimelb.edu.au/server/api/core/bitstreams/2acb73ae-2c88-5de3-83c2-a7a9c8cc2fed/content) |
| US class action filed | About 4% down around the filing, then 0.6% a month behind over a year; no gap by two years (1996 to 2007). A second study found nothing in the first 30 trading days | [Bauer and Braun, 2010](https://core.ac.uk/download/357562143.pdf); [Klock, 2015](https://core.ac.uk/download/228477267.pdf) |
| Contract worth 10% of sales or more | +1.8% over the 15 days around the award; smaller contracts nothing | Ferris and others, 2024 |
| Trial result, early-stage biotech | Large move on the day; no reliable drift found | [Study of 13,807 trials](https://pmc.ncbi.nlm.nih.gov/articles/PMC9439234/) |
| Big share price move at results | US, 1987 to 2004: the strongest reactions beat the weakest by 7.55% a year. Later work found drift gone by 2006 outside the smallest companies, so Orion's centre is zero | [Brandt and others, summarised by Quantpedia](https://quantpedia.com/strategies/post-earnings-announcement-effect/); [Martineau and Subrahmanyam, reviewed by UCLA Anderson](https://anderson-review.ucla.edu/is-post-earnings-announcement-drift-a-thing-again) |
| Any published effect | Returns 58% lower after publication | McLean and Pontiff, 2016 |

The figures a signal uses, with its caution, are in `src/core/research/signal-effects.ts`.

## Source map

**Watched today:** WA mining leases applied for, granted or ended (the daily public-records sync), SEC filings and insider trades, ASX announcements for followed companies (within the free credits), ASIC short positions, quarterly cash reports, SEC financial statements for every US filer.

Also watched: Australian and US federal government contracts (AusTender, CC BY 3.0 AU; USAspending), read daily.

Across the whole US market: every Form 4 from companies on NASDAQ and NYSE, read each afternoon (Sydney time) for several insiders buying together (D-057). A company that told SEC in the past year that a report would be late goes after the others and carries a caution (D-060). After a day SEC was closed, the last published day is read again for the next strongest company. New annual and quarterly reports of followed US companies are compared, word by word, with the same report a year earlier (D-056).

ASX director and substantial-holder notices of followed companies: the text of each is read, a few a day within the free credits, for directors buying or selling on market and new or growing holders (D-058). Selling warns when one director sells A$1 million or more, or two or more sell, within 30 days, as a signal and an alert. Index funds, custodians and banks' trading desks are left out.

ASX companies announcing a class action: read from the announcement titles Orion already stores, once a month per company at most. Titles about a settlement, ruling or update are left out. Federal Court lists are not used (updated every two to three months, reuse reserved).

A strong reaction to results or guidance: a one-day move of 8% or more on at least twice the usual trading, on the day of the notice or the next trading day, for companies with stored prices (D-108). No new source is read.

The newest quarter of followed US companies: sales growth and operating margin both turning the same way, from the SEC accounts Orion already reads (D-109).

**Free, tested, being built:**

| Source | What it gives | Terms |
| --- | --- | --- |
| SEC daily index | Late-report notices, auditor changes and activist stakes at companies nobody follows yet (insider buys are read, see above) | US government data; contact in the User-Agent, 10 requests a second at most |

**Also read every day** (`sync-public-records`): stored as an event for any listed company it names, and a signal when ollie follows that company.

| Source | What it gives | Terms |
| --- | --- | --- |
| ClinicalTrials.gov | Trials stopped, delayed or finished | Credit the source, show the date read, say what was changed |
| openFDA | Class I drug and device recalls, 45 days back because the FDA's data runs one to three weeks late | US government data; not for medical decisions |
| WA mining tenements (DEMIRS, DMIRS-003 via the state map service SLIP) | Mining leases, general purpose leases and retention licences applied for, granted or ended, with company holders | CC BY 4.0 with credit; private holders' names are not kept |

**Needs ollie's account:** US patents (the patent office's data site has needed a USPTO.gov account since June 2026).

**Parked, costs money or not allowed:** options flow and dark-pool trades, shipping manifests, ship and aircraft tracking, app downloads, card spending, US court dockets (PACER charges per page), automated reading of the ASX site (its terms forbid it, so ASX news comes through FinancialFilings), ACCC product recalls (productsafety.gov.au refuses automated reads from GitHub's servers, checked 25 Dec 2026), IP Australia patent filings (the weekly IP RAPID dataset lists no download file on data.gov.au, and its patent search API needs a registration that IP Australia approves by hand after checking the applicant's identity, checked 25 Dec 2026), and anything that needs to get around a site's blocks.

**Not planned until the above has a record:** product stock levels and new web domains (noisy, and most shop sites forbid automated reading), and job adverts. A rise in a company's own job adverts did go with better results later ([Gutierrez, Lourie, Nekrasov and Shevlin](https://papers.ssrn.com/abstract=3342669)), but investors already reacted to it. Some hiring systems offer a public job list, but each company's list has to be found by hand, no history comes with it, and each provider's terms still have to be read.

**Looked at and left out:** a separate signal for sudden jumps in short positions. In ASIC's reports for 16 September to 18 December 2026, 61 ASX shares rose a full point within five report days in the last 20 report days alone, and the ASX 200 study found that changes did not predict returns. The two existing rules stay, with that finding shown beside them (evaluation part `shorts-scan`).

Also left out: new activist stakes (13D) across the whole US market. In 1,964 cases from 1994 to 2011 most of the gain came around the filing, and for all but the smallest fifth of companies nothing was left after about three months ([deHaan, Larcker and McClure, 2019](https://www.law.nyu.edu/sites/default/files/McClure_Long-term%20economic%20consequences%20of%20hedge%20fund%20activist%20interventions_2.18.2019_0.pdf)). For followed US companies a first 13D is read and is a signal with no expected gain.

## What other companies say

Every morning (`find-filing-mentions`, D-136) Orion searches the week's US reports and announcements for the name of each company someone holds or watches, ASX companies included, and keeps who named it and the words they used. In a test on well-known companies it found, among others, a new marketing agreement, a purchase of part of a mine's output and a senior manager leaving for another company. It is for the record and for research, not a signal: no study says what a mention is worth. A company named by more than ten filers in a week is passed over, and so are contracts, fund holdings and the company's own filings.

## Linked companies

Material news at a supplier, customer, competitor or a company sharing a theme or commodity, as recorded in your own links on the company page, raises a `linked_news` alert on the company you follow (risk-signals automation). It is a prompt to read, not a signal with an estimate: the link and its direction are yours to judge.

## Report tone

The daily wording comparison (`compare-filing-wording`) also counts cautious words in each 10-K and 10-Q and the same report a year earlier (`src/core/research/report-tone.ts`, Orion's own short list such as "headwinds", "impairment", "uncertainty", not a licensed dictionary). A rise of at least 5 hits per 10,000 words and a quarter, or a newly present "going concern" or "material weakness", becomes a `cautious_tone` warning. Orion has not read a study of its own list, so the estimate is centred on the market; a new severe phrase matters more than the rate.

## Company names

Registers name companies, not share codes. `src/core/research/company-match.ts` matches the whole name only, ignoring legal endings, plus a short list of known subsidiaries. A name that fits two listings matches neither.
