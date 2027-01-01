# Data licences and other users

Who may see each source's data (issue #118). Checked 2026-12-24 and 2026-12-25 against each provider's own pages. Re-check before anyone other than ollie uses Orion. Every stored provider row carries its licence tag (`personal`, `public` or `redistributable`, `src/core/marketdata/types.ts`).

| Source | What Orion uses it for | Tag | Shown to another user? |
| --- | --- | --- | --- |
| EODHD (free plan) | ASX and US end-of-day prices, dividends, splits | personal | **No.** Its personal-use page allows private display to yourself only. It bans "an app used by others" and sharing a key, even with family. ([personal use](https://eodhd.com/help/personal-use)) |
| FinancialFilings (free plan) | ASX announcements, ASX pre-screen statements | personal | **No.** Personal and internal use only (D-042). Already kept to the licence holder (D-053). |
| Tiingo (free plan) | Daily US closes once ollie has a key (D-151), and closes Claude asks for (D-177); share returns for the discovery backtest, in GitHub Actions | personal | **No.** Basic and Power data "is for internal and personal use only". The exception is software where each user enters their own Tiingo token. ([documentation 1.1.6](https://www.tiingo.com/documentation/)) |
| RBA | Exchange rates, cash rate, and its copies of ABS headline figures while the ABS does not answer | personal (FX), public (cash rate) | Yes, with the credit "Source: RBA". Most RBA material is CC BY 4.0. The cash rate tables have their own terms: don't suggest the RBA endorses Orion, and don't present the rate as coming from anyone else. Other statistics carry no warranty. ([copyright](https://www.rba.gov.au/copyright/), checked 2026-12-25) |
| ASX listed companies list | The ASX security master (weekly job `sync-asx-listings`) | personal | **No.** Now read from EODHD's symbol list, under the EODHD terms above. asx.com.au itself allows its content only for "your own personal and private decision making" and forbids using a "robot" to download it ([terms of use](https://www.asx.com.au/legals/terms-of-use), checked 2026-12-25), so Orion no longer reads it. |
| SEC EDGAR, frames, data sets, fails-to-deliver files | US statements, filings, insider trades, the discovery universe and its rough closes (D-156) | public | Yes. US government data. |
| ASIC short positions | Short interest | redistributable | Yes, with attribution (CC BY 4.0). |
| AusTender | Australian Government contracts | public | Yes, with attribution (CC BY 3.0 AU). Contact names and emails are not stored. |
| USAspending | US federal contracts | public | Yes. US government data. |
| WA tenement register (DEMIRS) | Mining leases applied for, granted or ended | public | Yes, with attribution (CC BY 4.0). Only company holders are stored. |
| ABS | Macro releases | redistributable | Yes, with attribution (CC BY 4.0). |
| Companies' own websites | Annual reports, read a few pages at a time when Claude copies figures (`read_report_pages`, D-089) | none stored | Not applicable: only the figures ollie imports are kept, each with the report as its source. robots.txt is respected and asx.com.au is refused. |
| Web pages Claude reads for research | One page at a time when Claude asks (`read_web_page`, D-134) | none stored | Not applicable: only claims with their source are kept. robots.txt is respected for Orion and for Claude; asx.com.au, its document site, fnarena.com, stockanalysis.com ([terms](https://stockanalysis.com/terms-of-use/): manual use only, checked 2026-12-30) marketindex.com.au ([terms](https://www.marketindex.com.au/terms-of-use): only "human" traffic, checked 2026-12-30), gloom.sh and finsee.ai (terms forbid scraping, checked 2026-12-30), quartr.com ([terms](https://quartr.com/terms-of-service): no data mining, robots or scrapers, checked 2026-12-30), itiger.com ([terms](https://www.itiger.com/sg/info/terms-n-conditions): no storing, reproducing or display without permission, checked 2026-12-30) listedcompany.com, stocktitan.net, 247wallst.com, tradingview.com, shorted.com.au, allmind.ai, dripcalc.com, fool.com, fool.com.au, grafa.com, stockwirex.com, earningswhispers.com, aol.com, tradingkey.com and chartmill.com (terms forbid robots or scraping, as reported by research sessions on 2026-12-30), substack.com and the newsletters it hosts under other addresses ([terms](https://substack.com/tos) of 6 October 2026: no crawling or scraping, by hand or by program, checked 2026-12-30), avisonyoung.us and fxcintel.com (terms forbid robots and automatic means, as reported by a research session on 2026-12-31 Sydney time), insurancejournal.com, claimsjournal.com and ir.flagstar.com (terms forbid access by program, as reported by a research session on 2026-12-31 Sydney time; ir.flagstar.com's look like the standard terms of Q4 Inc, which hosts many US investor sites, so read a Q4 site's terms before opening it and take US company releases from sec.gov), businessnewsaustralia.com (terms bar AI tools from copying its content, as reported by a research session on 2026-12-30) and Yahoo Finance (terms forbid automated use) are never opened. sgx.com is left alone too, but not blocked: its robots.txt allows readers, its terms could not be read without a browser |
| iShares fund lists (BlackRock Australia) | Dated ASX closes when Claude asks (`get_asx_closes`, D-175) | none stored | No. A copy may be saved "solely for your own information, research or study", unchanged and with its copyright notice; no other use. Interactive Data's figures on the same site are for personal use only. ([terms](https://www.blackrock.com/au/resources/terms-and-conditions-no-frame), checked 2026-12-30) |
| SEC filing search | Titles, dates and addresses of US filings that contain given words, when Claude asks (`search_us_filings`, D-135) | none stored | Public service, no account. Orion names its contact as SEC asks, and searches only on request |
| FMP (free plan) | Analysts' forecasts for large US companies, read by Claude through ollie's own connector (D-092) | none stored | No. Licensed for "personal, non-business and non-commercial purposes", and its terms forbid storing or compiling a copy of the data. Only the short finding is kept, in a score proposal. ([terms](https://site.financialmodelingprep.com/terms-of-service), checked 2026-12-29) |
| Morningstar, IBISWorld (State Library Victoria) | Research ollie reads under their own library membership | none stored | No. Library licences are for the member. Research files quote them under ollie's own use only. |

## The ASX list now comes from EODHD

Until 2026-12-25 `sync-asx-listings` downloaded `ASXListedCompanies.csv` from asx.com.au every day. ASX's terms forbid automated downloading without its written consent, so that broke them even for ollie's own use. The job now reads EODHD's exchange symbol list instead, once a week on Saturdays. It's on all plans and costs 1 of the 20 daily calls. It gives the code, name, type and ISIN but no industry group, so new ASX listings get no shared sector; sectors already stored stay. The data is personal to the key holder, like EODHD's prices.

## What this means for a second user

On ollie's Orion, a second account would see no prices, so it couldn't value a portfolio. There are two free ways round that:

1. **Their own copy of Orion** (`docs/own-copy.md`). They use their own free accounts and keys, so every licence is personal to them. No code changes are needed.
2. **Their own keys on ollie's Orion.** Prices, FX and the ASX list would be stored per key holder and shown only to that holder, the way D-053 does for FinancialFilings. This is a rebuild of the price store.

For an own copy, each source above is used under that person's own account or as public data: their own EODHD, FinancialFilings and (if used) Tiingo keys, and their own library membership for Morningstar or IBISWorld. Nothing of ollie's is shared.

A paid redistribution licence is the third way, ruled out while ollie spends nothing.

## Financial advice rules (not legal advice)

Under ASIC's licensing guide, you need an AFS licence if you "carry on a financial services business". That test is met by "system, repetition and continuity". The guide adds: "There is no requirement for a profit motive" (RG 36.13, 36.57, 36.59, [RG 36](https://download.asic.gov.au/media/wdnk4aja/rg36-published-8-june-2016-20220328.pdf)).

Orion's picks, verdicts and buy-below prices are written to influence decisions. So if ollie hosted them for someone else on a regular basis, that could count, even unpaid and within the family. A copy someone runs for themselves is their own tool. Get a lawyer's view before hosting Orion's recommendations for anyone else.
