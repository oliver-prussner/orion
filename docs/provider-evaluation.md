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
| FX (AUD/USD) | Frankfurter (European Central Bank reference rates) | Free, no key |

## How it runs

The build environment cannot reach the providers, so `.github/workflows/provider-eval.yml` calls them from GitHub's servers (Actions tab, "Provider evaluation", "Run workflow", choose a part). Each run prints one JSON summary per company to the job log; the API key is never printed. EODHD parts use 15 calls each, so run one EODHD part a day.

## Scoring

Each source is scored per company on:

1. Coverage: is the company there at all?
2. Completeness: trading days without a price (beyond exchange holidays), gaps, duplicates.
3. Accuracy: closing price on a sample date, dividends and splits, and (for statements) revenue, net profit, total assets, equity and operating cash flow compared with the company's own annual report or ASX announcement.
4. Usability: currency and units stated, adjusted versus unadjusted values, how errors are reported.

## Results

Pending: prices, dividends, splits and fundamentals probe (need the `EODHD_API_KEY` secret); SEC EDGAR; FX.

## Decision

Pending the results above.
