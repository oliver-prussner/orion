# Provider evaluation (A6)

Roadmap item A6, issue #19. Decides which free data sources Orion uses first (D-009, D-015). Results are filled in as each part runs.

## Sample

10 ASX companies (BHP, CBA, CSL, WES, WOW, MQG, TLS, FMG, RIO, GMG) and 5 US companies (AAPL, MSFT, KO, JNJ, PG). The list lives in `scripts/provider-eval/universe.ts`. Large, long-listed names so figures can be checked against annual reports; not a recommendation.

## Candidates

| Need | Candidate | Free tier (checked 2026-12-16) |
| --- | --- | --- |
| ASX and US daily prices | EODHD free plan | 20 calls a day, last 12 months of end-of-day prices, dividends and splits; no fundamentals |
| US financial statements | SEC EDGAR XBRL company facts | Free, no key; asks for an identifying User-Agent and at most 10 requests a second |
| ASX financial statements | None free | EODHD Fundamentals plan (US$59.99/month, one-month minimum) and FMP Premium (US$69/month) are paid; ASX coverage unconfirmed. Not used without ollie's approval |
| FX (AUD/USD) | Frankfurter (European Central Bank reference rates); Reserve Bank of Australia F11.1 table | Both free, no key |

## How it runs

The build environment cannot reach the providers, so `.github/workflows/provider-eval.yml` calls them from GitHub's servers (Actions tab, "Provider evaluation", "Run workflow", choose a part). Each run prints one JSON summary per company to the job log; the API key is never printed. EODHD parts use 15 calls each, so run one EODHD part a day.

## Scoring

Each source is scored per company on:

1. Coverage: is the company there at all?
2. Completeness: trading days without a price (beyond exchange holidays), gaps, duplicates.
3. Accuracy: closing price on a sample date, dividends and splits, and (for statements) revenue, net profit, total assets, equity and operating cash flow compared with the company's own annual report or ASX announcement.
4. Usability: currency and units stated, adjusted versus unadjusted values, how errors are reported.

## Results

### SEC EDGAR, US financial statements (run 2026-12-16)

All 5 companies returned data. Latest full-year 10-K values compared with each company's own results release:

| Company | Period end | Figure | SEC EDGAR (US$ m) | Company release | Match |
| --- | --- | --- | --- | --- | --- |
| Apple | 2026-09-26 | Revenue | 478,834 | "$479 billion" (Q4 FY2026 release) | Yes (rounded) |
| Microsoft | 2026-06-30 | Revenue / net income | 331,839 / 133,749 | 331,839 / 133,749 | Yes |
| Coca-Cola | 2025-12-31 | Revenue / operating cash flow | 47,941 / 7,408 | $47.9 bn / $7.4 bn | Yes (rounded) |
| Johnson & Johnson | 2025-12-28 | Sales / net earnings | 94,193 / 26,804 | 94,193 / 26,804 | Yes |
| Procter & Gamble | 2026-06-30 | Sales / net earnings / total assets / operating cash flow | 87,032 / 16,046 / 126,521 / 19,556 | same | Yes |

Findings:

- Accuracy is exact where the release gives full figures. These are the companies' own filings, so this is expected.
- Companies tag the same line differently. Revenue is `Revenues` for Coca-Cola and P&G but `RevenueFromContractWithCustomerExcludingAssessedTax` for Apple, Microsoft and J&J; Apple and Microsoft also have old, abandoned `Revenues` values (2018 and 2010). J&J and P&G report equity under a different tag than `StockholdersEquity`. The adapter needs a per-line mapping that prefers the most recent filing, not a single tag.
- Values are in whole US dollars with the unit stated; periods and filing dates are included.

### FX (run 2026-12-16)

- Frankfurter (ECB): 255 daily AUD/USD rates for the last 12 months, last 0.6442 on 2026-12-15. ECB rates are set against the euro at 14:15 CET, so AUD/USD is a cross rate, not a quoted one.
- Reserve Bank of Australia F11.1: 995 daily rows from 3 Jan 2023 to 16 Dec 2026 for 22 currencies; AUD/USD 0.6425 on 16 Dec 2026. The RBA quotes AUD/USD directly at about 4 pm Sydney time, which suits Australian tax reporting better. Its AUD/USD series is sourced from WM/Reuters.

### EODHD prices (run 2026-12-16)

- 15 of 15 requests succeeded (10 ASX, 5 US), 12 months of end-of-day bars each.
- ASX: 254 bars per security. That is 7 fewer than the weekdays in the window, against about 8 ASX trading holidays, so no trading days appear to be missing; the exact holiday match still needs checking against the ASX calendar.

### EODHD dividends (run 2026-12-18)

15 of 15 requests succeeded. Each row has ex-date, payment date, amount and currency; `value` and `unadjustedValue` agree (no splits in the window). Two ASX dividends a year for each ASX company (three for Goodman, including one already declared for 30 Dec 2026) and four a year for each US company, including declared future payments (for example Microsoft's February 2027 dividend).

| Security | Ex-dates and amounts (AUD or USD per share) |
| --- | --- |
| BHP | 2026-03-05 1.03847; 2026-09-03 1.37989 |
| CBA | 2026-02-18 2.35; 2026-08-19 2.70 |
| CSL | 2026-03-10 1.80983; 2026-09-09 2.24377 |
| WES | 2026-02-24 1.02; 2026-09-01 1.20 |
| WOW | 2026-03-04 0.45; 2026-09-01 0.52 |
| MQG | 2026-05-18 4.20; 2026-11-11 3.25 |
| TLS | 2026-02-25 0.105; 2026-08-26 0.105 |
| FMG | 2026-03-02 0.62; 2026-09-01 0.46 |
| RIO | 2026-03-05 3.67079; 2026-08-13 2.96411 |
| GMG | 2025-12-30 0.15; 2026-06-29 0.15; 2026-12-30 0.15 |

Findings:

- Franking is included in the raw response (for example BHP "franking": "100%"), with the period (interim or final); the evaluation summary had left it out. The adapter reads it. It should still be checked against the CommSec statement, which is what the tax return uses.
- BHP, CSL and RIO pay in US dollars; EODHD gives the AUD amount, converted by EODHD. The rate it used is not stated, so the AUD amount actually received should come from the holding statement.
- Not yet checked against the companies' announcements: this environment cannot open asx.com.au or company sites. Press coverage describes Telstra's FY26 final dividend as an increase, while EODHD shows 0.105 for both halves; that needs checking against Telstra's 3A.1 before EODHD dividends are trusted.

### Raw samples (2026-12-18)

The `eodhd-sample` part recorded raw responses for the adapter tests (`src/core/marketdata/adapters/fixtures/eodhd-*.json`). Splits come as "new/old" text (AAPL 2014 "7.000000/1.000000"); dividends carry both `value` (adjusted for later splits) and `unadjustedValue` (as paid), and the adapter uses the amount as paid.

### EODHD splits (run 2026-12-19)

15 of 15 requests succeeded and returned no splits for the last 12 months, which matches these companies (none split in that window). The recorded Apple sample (2014 7-for-1, 2020 4-for-1) shows the format when a split exists.

### Pending

Fundamentals probe (expected to be refused on the free plan). Dividend amounts checked against ASX announcements.

## Decision

- FX: Reserve Bank of Australia, with ECB (Frankfurter) as fallback. US statements: SEC EDGAR. Recorded as D-021 (proposed); adapters built.
- ASX and US prices, dividends and splits: EODHD free plan (D-030, proposed). ASX statements: no free source; entered by hand from annual reports until a paid source is approved.
