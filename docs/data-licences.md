# Data licences and other users

Who may see each source's data (issue #118). Checked 2026-12-24 against each provider's own pages. Re-check before anyone other than ollie uses Orion. Every stored provider row carries its licence tag (`personal`, `public` or `redistributable`, `src/core/marketdata/types.ts`).

| Source | What Orion uses it for | Tag | Shown to another user? |
| --- | --- | --- | --- |
| EODHD (free plan) | ASX and US end-of-day prices, dividends, splits | personal | **No.** Its personal-use page allows private display to yourself only. It bans "an app used by others" and sharing a key, even with family. ([personal use](https://eodhd.com/help/personal-use)) |
| FinancialFilings (free plan) | ASX announcements, ASX pre-screen statements | personal | **No.** Personal and internal use only (D-042). Already kept to the licence holder (D-053). |
| Tiingo (free plan) | Share returns for the discovery backtest, in GitHub Actions only | personal | **No.** Basic and Power data "is for internal and personal use only". The exception is software where each user enters their own Tiingo token. ([documentation 1.1.6](https://www.tiingo.com/documentation/)) |
| RBA | Exchange rates, cash rate | personal (FX), public (cash rate) | Probably yes. RBA content is generally under Creative Commons Attribution, but the FX adapter is tagged personal to be safe. Check the RBA copyright page before relying on it. |
| ASX listed companies list | The ASX security master | personal | Unclear. Treat as personal until checked. |
| SEC EDGAR, frames, data sets | US statements, filings, insider trades, the discovery universe | public | Yes. US government data. |
| ASIC short positions | Short interest | redistributable | Yes, with attribution (CC BY 4.0). |
| AusTender | Australian Government contracts | public | Yes, with attribution (CC BY 3.0 AU). Contact names and emails are not stored. |
| USAspending | US federal contracts | public | Yes. US government data. |
| ABS | Macro releases | redistributable | Yes, with attribution (CC BY 4.0). |
| Morningstar, IBISWorld (State Library Victoria) | Research ollie reads under their own library membership | none stored | No. Library licences are for the member. Research files quote them under ollie's own use only. |

## What this means for a second user

On ollie's Orion, a second account would see no prices, so it couldn't value a portfolio. There are two free ways round that:

1. **Their own copy of Orion** (`docs/own-copy.md`). They use their own free accounts and keys, so every licence is personal to them. No code changes are needed.
2. **Their own keys on ollie's Orion.** Prices, FX and the ASX list would be stored per key holder and shown only to that holder, the way D-053 does for FinancialFilings. This is a rebuild of the price store.

A paid redistribution licence is the third way, ruled out while ollie spends nothing.

## Financial advice rules (not legal advice)

Under ASIC's licensing guide, you need an AFS licence if you "carry on a financial services business". That test is met by "system, repetition and continuity". The guide adds: "There is no requirement for a profit motive" (RG 36.13, 36.57, 36.59, [RG 36](https://download.asic.gov.au/media/wdnk4aja/rg36-published-8-june-2016-20220328.pdf)).

Orion's picks, verdicts and buy-below prices are written to influence decisions. So if ollie hosted them for someone else on a regular basis, that could count, even unpaid and within the family. A copy someone runs for themselves is their own tool. Get a lawyer's view before hosting Orion's recommendations for anyone else.
