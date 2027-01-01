# Sources and how each has done

`get_research_pipeline` (view review) counts, for each source of names, how many were found, screened, valued and worth a full case. Before 2 January 2027 nobody recorded where a name came from, so the notes below are from memory and logs.

## Where names come from
| Source (code) | How | So far |
| --- | --- | --- |
| Unread ASX companies (`asx_sweep`) | 15 a day in the daily view; about 1,450 companies have never been read | New. ASX looks passed five times as often as others |
| Results and guidance (`results`) | Web search by industry and month; `list_recent_filings`; company pages | New as a source |
| Contracts and funding (`contract`) | Web search ("awarded", "grant", "ARENA", "Defence"); Orion's AusTender reading | AusTender found no ASX company yet: contracts are signed by units under other names |
| Approvals, trials, policy (`regulator`) | TGA, FDA, ClinicalTrials, mining leases, budget papers | One ASX hint so far |
| Growing industry (`industry`) | Start from the shortage, list who supplies it | New |
| Fewer shares (`share_count`) | `list_asx_share_changes` | 29 of 455 had 2% fewer shares; not read yet |
| Cheap on past figures (`cheap_list`) | `list_cheap_companies`, `get_us_fact_sheets` | Looks outside Australia, by every route, gave 8 full cases in 2,617. Use for the US part only |
| Special situations (`deal`, `insider`) | `list_special_situations` | Little: split-offs, notices and insider buys gave no full case |
| Sharp falls (`price_fall`) | News of the day | Not recorded by source; large US falls gave very little |
| Look again (`look_again`) | Prices and dates that have come, in the daily view | Cheapest of all: most of the work is done |

ollie's CommSec alert emails reach Orion and may be read there. smallcaps.com.au and kalkinemedia.com allow reading; treat both as second hand. Smallcaps sector pages show no dates: check how old a headline is before screening it.

## Where figures come from
- **ASX:** the company's own website and PDFs (`read_web_page`, `read_report_pages`); `get_asx_closes` for prices of about 300 companies and share counts of about 750. Many of the smallest have no allowed price source: use a dated news story or the company's own page, or say there is none.
- **US:** `get_us_fact_sheets`, `check_share_count_and_debt`, `get_company_guidance`, sec.gov, `get_us_closes`, MarketCrew. Alpha Vantage 25 calls a day, FMP 250; both are US only.
- **Small ASX companies:** 6ix.com has prices for many (1 to 16 days old, so give the date; its terms say nothing against programs), kalkinemedia.com has quarterly cash and share counts. Both are second hand: a figure the answer rests on needs the company's own report at assessment.
- FinancialFilings: no calls from a session. Its free credits renew on the first of each month, and Orion's hourly job needs them to read the announcements of followed ASX companies by itself.

## Never open
Their terms forbid programs, or the terms could not be read. Read a new site's terms before first use and add it here if they do.

Refused by `read_web_page` and `read_report_pages` too (the list in `src/core/sources/polite-fetch.ts`; change both together), subdomains included: asx.com.au, markitdigital.com, fnarena.com, stockanalysis.com, marketindex.com.au, gloom.sh, finsee.ai, quartr.com, itiger.com, listedcompany.com, stocktitan.net, finance.yahoo.com, 247wallst.com, tradingview.com, shorted.com.au, allmind.ai, dripcalc.com, fool.com.au, fool.com, grafa.com, stockwirex.com, earningswhispers.com, aol.com, tradingkey.com, chartmill.com, substack.com, businessnewsaustralia.com, avisonyoung.us, fxcintel.com, insurancejournal.com, claimsjournal.com, ir.flagstar.com, futureplc.com, investegate.co.uk, investormeetcompany.com, fca.org.uk, asktraders.com, globes.co.il, calcalistech.com, calcalist.co.il, jpost.com, weblink.com.au, equibles.com, gold.org, kpmg.com, eqs-news.com, bloomburton.com, singjupost.com, insideretail.com.au, scidevltd.com, botanixpharma.com, insurancebusinessmag.com, sequoia.com.au, nvidia.com, eqvista.com, police.gov.sg, analyticsindiamag.com, cov.com, covingtonblogs.com, globalpolicywatch.com, insideglobaltech.com, insidegovernmentcontracts.com.

Also leave alone, because the terms could not be read or the site turns Claude away: webull.com, sgx.com, biospace.com, minichart.com.sg, virginiabusiness.com, investorpa.com, sina.com.cn, guancha.cn, cbc.ca, pwc.com, igfmining.org, metal.com, mediaweek.com.au, mi-3.com.au, adnews.com.au, marketbeat.com, gurufocus.com, tipranks.com.

A search result that quotes one of these may be read as a hint. Find the fact elsewhere before using it.
