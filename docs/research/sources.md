# Sources and how each has done

`get_research_pipeline` (view review) counts, for each source of names, how many were found, screened, valued and worth a full case. Before 2 January 2027 nobody recorded where a name came from, so the notes below are from memory and logs.

## Where names come from
| Source (code) | How | So far |
| --- | --- | --- |
| Unread ASX companies (`asx_sweep`) | 15 a day in the daily view; about 1,700 have never been read | New. ASX looks passed five times as often as others |
| Results and guidance (`results`) | Web search by industry and month; `list_recent_filings`; company pages | New as a source |
| Contracts and funding (`contract`) | Web search ("awarded", "grant", "ARENA", "Defence"); Orion's AusTender reading | AusTender found no ASX company yet: contracts are signed by units under other names |
| Approvals, trials, policy (`regulator`) | TGA, FDA, ClinicalTrials, mining leases, budget papers | One ASX hint so far |
| Growing industry (`industry`) | Start from the shortage, list who supplies it | New |
| Fewer shares (`share_count`) | `list_asx_share_changes` | 29 of 455 had 2% fewer shares; not read yet |
| Cheap on past figures (`cheap_list`) | `list_cheap_companies`, `get_us_fact_sheets` | Looks outside Australia, by every route, gave 8 full cases in 2,617. Use for the US part only |
| Special situations (`deal`, `insider`) | `list_special_situations` | Little: split-offs, notices and insider buys gave no full case |
| Sharp falls (`price_fall`) | News of the day | Not recorded by source; large US falls gave very little |
| Look again (`look_again`) | Prices and dates that have come, in the daily view | Cheapest of all: most of the work is done |

ollie's CommSec alert emails reach Orion and may be read there. smallcaps.com.au and kalkinemedia.com allow reading; treat both as second hand. 6ix.com shows prices of small ASX companies, often days or weeks old; its terms do not forbid reading (read 2 January 2027): one page at a time, always with the date.

## Where figures come from
- **ASX:** the company's own website and PDFs (`read_web_page`, `read_report_pages`); `get_asx_closes` for prices of about 300 companies and share counts of about 750. For a small one about to be valued, name it in askNow: two such questions a day are free. After that use a dated news story or the company's own page, or say there is none.
- **US:** `get_us_fact_sheets`, `check_share_count_and_debt`, `get_company_guidance`, sec.gov, `get_us_closes`, MarketCrew. Alpha Vantage 25 calls a day, FMP 250; both are US only.
- FinancialFilings: its free credits renew on the 1st of each month, and Orion's hourly reading of ASX announcements needs them. No calls of your own.

## Never open
Their terms forbid programs, or the terms could not be read. Read a new site's terms before first use and add it here if they do.

asx.com.au and announcements.asx.com.au, stockanalysis.com, marketindex.com.au, gloom.sh, finsee.ai, finance.yahoo.com, quartr.com, fool.com, fool.com.au, grafa.com, stockwirex.com, fnarena.com, stocktitan.net, webull.com, tradingview.com, shorted.com.au, allmind.ai, itiger.com, sgx.com, listedcompany.com, minichart.com.sg, aol.com, earningswhispers.com, tradingkey.com, 247wallst.com, dripcalc.com, futureplc.com, investegate.co.uk, investormeetcompany.com, fca.org.uk, cov.com and its blogs, asktraders.com, biospace.com, virginiabusiness.com, investorpa.com, markitdigital.com, sina.com.cn, guancha.cn, weblink.com.au.

A search result that quotes one of these may be read as a hint. Find the fact elsewhere before using it.
