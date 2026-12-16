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

### Pending

EODHD prices, dividends, splits and fundamentals probe (need the `EODHD_API_KEY` secret). ASX annual report checks follow once EODHD data is in.

## Decision

- FX: Reserve Bank of Australia, with ECB (Frankfurter) as fallback. US statements: SEC EDGAR. Recorded as D-021 (proposed); adapters built.
- ASX prices, dividends and splits, and ASX statements: pending the EODHD runs.
