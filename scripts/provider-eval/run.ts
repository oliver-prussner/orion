/**
 * A6 provider evaluation runner (issue #19). Runs in GitHub Actions only
 * (.github/workflows/provider-eval.yml), because the build environment cannot
 * reach the providers. Prints one JSON summary per company to the job log;
 * the scores and the decision are written up in docs/provider-evaluation.md.
 *
 * Usage: node scripts/provider-eval/run.ts <part>
 *   prices     EODHD end-of-day prices, last 12 months (15 calls)
 *   dividends  EODHD dividends, last 12 months (15 calls)
 *   splits     EODHD splits, last 12 months (15 calls)
 *   probe      EODHD fundamentals for one ASX symbol, to confirm what the plan allows
 *   sec        SEC EDGAR company facts for the 5 US companies (no key)
 *   fx         Frankfurter (ECB reference rates) AUD/USD, last 12 months (no key)
 *   sec-sample A trimmed Coca-Cola company-facts response, recorded for adapter tests
 *   eodhd-sample Raw EODHD prices, dividends and splits for one symbol each, recorded for adapter tests (3 calls)
 *   eodhd-abroad Whether the free plan serves London and Toronto closes, and in which unit (2 calls)
 *   eodhd-symbols EODHD's ASX symbol list (1 call): counts by type and the first and last rows, to record its layout
 *   rba        Reserve Bank of Australia F11.1 daily exchange rates, current year (no key)
 *   asic       ASIC daily aggregated short position report (CSV), latest available day (no key)
 *   macro      RBA F1.1 cash rate layout, and the ABS Data API's dataflow list plus the latest
 *              observations of a few headline flows (no key), to record layouts for adapter tests
 *   early-signals Layouts of the free early-signal sources (docs/early-signals.md): ClinicalTrials.gov,
 *              AusTender, USAspending, openFDA recalls and SEC's daily filing index (SEC_USER_AGENT)
 *   wording    How much US annual and quarterly reports change from a year earlier, on a spread of listed
 *              companies: prints percentiles only, used to set the filing-wording cut-offs (SEC_USER_AGENT)
 *   asx-share-changes  How far listed share counts on the ASX moved in a year, from ASIC's daily reports: counts only
 *   shorts-scan  How often short positions jump or collapse on the ASX, from ASIC's daily reports: counts only
 *   schedule-13d  Which fields 13D filings carry, from SEC's daily indexes: tag names and counts only (SEC_USER_AGENT)
 *   insider-scan  How many listed US companies have several insiders buying, from SEC's daily indexes: counts only (SEC_USER_AGENT)
 *   situations    How SEC's filing search lists spin-offs, stakes, bankruptcies and sold units: counts and field names only (SEC_USER_AGENT)
 *   report-dates  When well-known US companies are expected to report next, from SEC's filing lists, and how long the reading takes (SEC_USER_AGENT)
 *   form4-failures Why Form 4s of the last days could not be read, by reason, and which days have an index (SEC_USER_AGENT)
 *   capital-check What list_share_count_and_debt answers for well-known US companies (SEC_USER_AGENT)
 *   fact-sheets   What get_us_fact_sheets answers for well-known US companies, and how long 25 take (SEC_USER_AGENT)
 *   fact-tags     Which tags banks, property trusts and a foreign company use for the lines they name differently (SEC_USER_AGENT)
 *   fact-gaps     How often get_us_fact_sheets leaves a figure out, over 200 listed US companies taken at even steps: counts and tag names only (SEC_USER_AGENT)
 *   recent-filings  What list_recent_filings and the share count tool answer for well-known US and foreign companies (SEC_USER_AGENT)
 *   guidance     What get_company_guidance answers for well-known US companies (SEC_USER_AGENT)
 *   xbrl-filings Whether filings.xbrl.org lets programs read its list of UK and EU annual reports, and what one holds
 *   au-registers Layouts of ACCC product safety recalls (RSS) and WA mining tenements (DEMIRS via SLIP);
 *              holder names that are not companies are redacted
 *
 * The EODHD free plan allows 20 calls a day, so run at most one EODHD part a day.
 * Never logs the API key: request URLs are redacted before printing.
 */
import { createHash } from "node:crypto";
import {
  latestAnnualFacts,
  redactUrl,
  summariseDividends,
  summarisePrices,
  summariseSplits,
  summariseFx,
  summariseRbaCsv,
  trimCompanyFacts,
} from "./summarise.ts";
import { measureInsiderScan } from "./insider-scan.ts";
import { measureShortsScan } from "./shorts-scan.ts";
import { measureSchedule13d } from "./schedule-13d.ts";
import { measureWording } from "./wording.ts";
import { EVAL_UNIVERSE, SEC_CONCEPTS, SEC_SAMPLE_CONCEPTS } from "./universe.ts";

const PARTS = ["prices", "dividends", "splits", "probe", "eodhd-sample", "eodhd-symbols", "eodhd-abroad", "sec", "sec-sample", "fx", "rba", "asic", "macro", "rba-macro", "early-signals", "au-registers", "wording", "insider-scan", "schedule-13d", "shorts-scan", "asx-share-changes", "situations", "report-dates", "form4-failures", "capital-check", "fact-sheets", "fact-gaps", "fact-tags", "guidance", "recent-filings", "xbrl-filings"] as const;
type Part = (typeof PARTS)[number];

function isPart(value: string | undefined): value is Part {
  return PARTS.some((part) => part === value);
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

const today = new Date();
const to = isoDate(new Date(today.getTime() - 86_400_000));
const from = isoDate(new Date(Date.UTC(today.getUTCFullYear() - 1, today.getUTCMonth(), today.getUTCDate())));

interface Fetched {
  status: number;
  contentType: string;
  text: string;
}

async function get(url: string, headers: Record<string, string> = {}): Promise<Fetched> {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
  return {
    status: response.status,
    contentType: response.headers.get("content-type") ?? "",
    text: await response.text(),
  };
}

function log(record: Record<string, unknown>): void {
  console.log(JSON.stringify(record));
}

function digest(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

/** Fetches, parses JSON and summarises; records failures instead of stopping. */
async function evaluate(
  label: Record<string, unknown>,
  url: string,
  summarise: (body: unknown) => unknown,
  headers?: Record<string, string>,
  parse: (text: string) => unknown = JSON.parse,
): Promise<boolean> {
  try {
    const fetched = await get(url, headers);
    const base = { ...label, request: redactUrl(url), status: fetched.status, bytes: fetched.text.length, sha256: digest(fetched.text) };
    if (fetched.status !== 200) {
      log({ ...base, ok: false, error: fetched.text.slice(0, 300) });
      return false;
    }
    log({ ...base, ok: true, summary: summarise(parse(fetched.text)) });
    return true;
  } catch (error) {
    log({ ...label, request: redactUrl(url), ok: false, error: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

function eodhdKey(): string {
  const key = process.env.EODHD_API_KEY;
  if (!key) {
    console.error("::error::EODHD_API_KEY is not set. Add it as a repository secret (see docs/provider-evaluation.md).");
    process.exit(1);
  }
  return key;
}

function eodhdUrl(path: string, params: Record<string, string>): string {
  const url = new URL(`https://eodhd.com/api/${path}`);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  url.searchParams.set("fmt", "json");
  url.searchParams.set("api_token", eodhdKey());
  return url.toString();
}

async function main(): Promise<void> {
  const part = process.argv[2];
  if (!isPart(part)) {
    console.error(`Usage: run.ts <${PARTS.join("|")}>`);
    process.exit(2);
  }
  log({ part, from, to, startedAt: new Date().toISOString() });
  const results: boolean[] = [];

  switch (part) {
    case "prices":
      for (const company of EVAL_UNIVERSE) {
        const url = eodhdUrl(`eod/${company.eodhd}`, { from, to, period: "d" });
        results.push(await evaluate({ provider: "eodhd", symbol: company.eodhd }, url, (body) => summarisePrices(body, from, to)));
      }
      break;
    case "dividends":
      for (const company of EVAL_UNIVERSE) {
        const url = eodhdUrl(`div/${company.eodhd}`, { from });
        results.push(await evaluate({ provider: "eodhd", symbol: company.eodhd }, url, summariseDividends));
      }
      break;
    case "splits":
      for (const company of EVAL_UNIVERSE) {
        const url = eodhdUrl(`splits/${company.eodhd}`, { from });
        results.push(await evaluate({ provider: "eodhd", symbol: company.eodhd }, url, summariseSplits));
      }
      break;
    case "probe": {
      // Expected to be refused on the free plan; the status code is the finding.
      const url = eodhdUrl("fundamentals/BHP.AU", { filter: "General::Name,General::CurrencyCode" });
      results.push(await evaluate({ provider: "eodhd", symbol: "BHP.AU", endpoint: "fundamentals" }, url, (body) => body));
      break;
    }
    case "sec": {
      // SEC asks automated clients to identify themselves. Set the SEC_USER_AGENT
      // repository variable to "Orion <contact email>" if SEC refuses the default.
      const userAgent = process.env.SEC_USER_AGENT || "Orion provider evaluation (private, non-commercial research tool)";
      for (const company of EVAL_UNIVERSE) {
        if (company.cik === undefined) continue;
        const cik = String(company.cik).padStart(10, "0");
        const url = `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`;
        results.push(
          await evaluate({ provider: "sec-edgar", symbol: company.eodhd }, url, (body) => latestAnnualFacts(body, SEC_CONCEPTS), {
            "User-Agent": userAgent,
            Accept: "application/json",
          }),
        );
        await new Promise((resolve) => setTimeout(resolve, 250)); // SEC limit: 10 requests a second.
      }
      break;
    }
    case "sec-sample": {
      const userAgent = process.env.SEC_USER_AGENT || "Orion provider evaluation (private, non-commercial research tool)";
      const url = "https://data.sec.gov/api/xbrl/companyfacts/CIK0000021344.json";
      const keep = new Set(SEC_SAMPLE_CONCEPTS);
      results.push(
        await evaluate({ provider: "sec-edgar", symbol: "KO.US", endpoint: "sample" }, url, (body) => trimCompanyFacts(body, keep, "2025-01-01"), {
          "User-Agent": userAgent,
          Accept: "application/json",
        }),
      );
      break;
    }
    case "eodhd-sample": {
      // Raw bodies (small) so the adapter can be tested against real responses.
      const samples: [string, string, Record<string, string>][] = [
        ["BHP.AU", "eod/BHP.AU", { from: "2026-12-01", to: "2026-12-12", period: "d" }],
        ["BHP.AU", "div/BHP.AU", { from: "2025-01-01" }],
        ["AAPL.US", "splits/AAPL.US", { from: "2010-01-01" }],
      ];
      for (const [symbol, path, params] of samples) {
        results.push(await evaluate({ provider: "eodhd", symbol, endpoint: path.split("/")[0], sample: true }, eodhdUrl(path, params), (body) => body));
      }
      break;
    }
    case "eodhd-symbols": {
      results.push(
        await evaluate({ provider: "eodhd", endpoint: "exchange-symbol-list", exchange: "AU" }, eodhdUrl("exchange-symbol-list/AU", {}), (body) => {
          const rows = (typeof body === "string" ? JSON.parse(body) : body) as Record<string, unknown>[];
          const types: Record<string, number> = {};
          for (const r of rows) types[String(r.Type)] = (types[String(r.Type)] ?? 0) + 1;
          return { rows: rows.length, types, keys: Object.keys(rows[0] ?? {}), head: rows.slice(0, 3), tail: rows.slice(-2), withIsin: rows.filter((r) => r.Isin).length };
        }),
      );
      break;
    }
    case "eodhd-abroad": {
      // BP trades near £5 and Royal Bank of Canada in the hundreds of dollars, so the size of a close tells its unit.
      for (const symbol of ["BP.LSE", "RY.TO"]) {
        results.push(
          await evaluate({ provider: "eodhd", symbol, endpoint: "eod" }, eodhdUrl(`eod/${symbol}`, { from, to, period: "d" }), (body) => {
            const rows = (typeof body === "string" ? JSON.parse(body) : body) as { date: string; close: number; volume: number }[];
            return { rows: rows.length, first: rows[0]?.date, last: rows.at(-1)?.date, digitsBeforePoint: String(Math.trunc(rows.at(-1)?.close ?? 0)).length, withVolume: rows.filter((r) => r.volume > 0).length };
          }),
        );
      }
      break;
    }
    case "fx": {
      const url = `https://api.frankfurter.dev/v1/${from}..${to}?base=AUD&symbols=USD`;
      results.push(await evaluate({ provider: "frankfurter", pair: "AUD/USD" }, url, (body) => summariseFx(body, "USD")));
      break;
    }
    case "rba": {
      const url = "https://www.rba.gov.au/statistics/tables/csv/f11.1-data.csv";
      results.push(
        await evaluate(
          { provider: "rba", pair: "AUD/USD" },
          url,
          (text) => {
            const lines = String(text).split(/\r?\n/);
            // Header rows and the latest rows, to record the file layout for adapter tests.
            return { ...summariseRbaCsv(String(text), "FXRUSD"), head: lines.slice(0, 12), tail: lines.filter((l) => l.trim() !== "").slice(-3) };
          },
          { "User-Agent": "Orion provider evaluation" },
          (text) => text,
        ),
      );
      break;
    }
    case "asic": {
      // ASIC publishes one CSV per trade day, a few business days late. Try back up to 12 days.
      for (let back = 1; back <= 12; back += 1) {
        const day = new Date(today.getTime() - back * 86_400_000);
        if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
        const stamp = isoDate(day).replaceAll("-", "");
        const url = `https://download.asic.gov.au/short-selling/RR${stamp}-001-SSDailyAggShortPos.csv`;
        const ok = await evaluate(
          { provider: "asic", day: isoDate(day) },
          url,
          (text) => {
            const lines = String(text).split(/\r?\n/).filter((l) => l.trim() !== "");
            return { rows: lines.length, head: lines.slice(0, 6), tail: lines.slice(-2) };
          },
          { "User-Agent": "Orion provider evaluation" },
          (text) => text,
        );
        if (ok) {
          results.push(true);
          break;
        }
      }
      if (results.length === 0) results.push(false);
      break;
    }
    case "wording": {
      log({ provider: "sec-edgar", what: "wording change", ...(await measureWording(process.env.SEC_USER_AGENT ?? "")) });
      results.push(true);
      break;
    }
    case "insider-scan": {
      log({ provider: "sec-edgar", what: "insider buying across the market", ...(await measureInsiderScan(process.env.SEC_USER_AGENT ?? "", today)) });
      results.push(true);
      break;
    }
    case "asx-share-changes": {
      const { loadAsxShareChanges } = await import("../../src/core/marketdata/asx-share-counts.ts");
      const { InMemoryRawResponseStore } = await import("../../src/core/marketdata/index.ts");
      const { plainDate } = await import("../../src/core/finance/index.ts");
      const r = await loadAsxShareChanges({ store: new InMemoryRawResponseStore() }, plainDate(isoDate(today)));
      // How many companies the daily job would tell of (D-182), if it followed them all.
      const { monthAgoDay, shareMoves } = await import("../../src/core/marketdata/asx-share-counts.ts");
      const { latestAsicShortPositions } = await import("../../src/core/marketdata/index.ts");
      const store = new InMemoryRawResponseStore();
      const day = plainDate(isoDate(today));
      const [newest, older] = [await latestAsicShortPositions({ store }, day, 12), await latestAsicShortPositions({ store }, monthAgoDay(day), 12)];
      if (newest && older) {
        const moves = shareMoves(newest.data.positions.map((p) => p.code), newest.data, older.data, new Map());
        log({ provider: "asic", from: older.data.tradeDate, to: newest.data.tradeDate, moved: moves.length, up: moves.filter((m) => m.change.greaterThan(0)).length, large: moves.filter((m) => m.large).length, splits: moves.filter((m) => m.split).length });
      }
      // A day whose layout Orion cannot read is passed over in silence by the tool, so count how common that is.
      const { fetchAsicShortPositions } = await import("../../src/core/marketdata/index.ts");
      const unread: Record<string, string> = {};
      for (let back = 5; back <= 400; back += 9) {
        const day = new Date(today.getTime() - back * 86_400_000);
        if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
        await fetchAsicShortPositions({ store: new InMemoryRawResponseStore() }, plainDate(isoDate(day))).catch((e: unknown) => (unread[isoDate(day)] = e instanceof Error ? e.message.slice(0, 200) : String(e)));
      }
      await fetchAsicShortPositions({ store: new InMemoryRawResponseStore() }, plainDate("2026-09-30")).catch((e: unknown) => (unread["2026-09-30"] = String(e).slice(0, 300)));
      log({ provider: "asic-short-selling", unread });
      const edges = [-0.1, -0.05, -0.03, -0.02, -0.01, 0.01, 0.03, 0.1, 0.25, 0.5, 1, 3];
      const bands: Record<string, number> = {};
      for (const c of r?.changes ?? []) {
        const i = edges.findIndex((e) => c.change.lessThan(e));
        const band = i === 0 ? `under ${edges[0]}` : i < 0 ? `over ${edges.at(-1)}` : `${edges[i - 1]} to ${edges[i]}`;
        bands[band] = (bands[band] ?? 0) + 1;
      }
      log({ provider: "asic-short-selling", on: r?.on, yearBefore: r?.yearBefore, quarterBefore: r?.quarterBefore, companies: r?.changes.length, bands });
      results.push(r !== null);
      break;
    }
    case "shorts-scan": {
      log({ provider: "asic", what: "short position jumps", ...(await measureShortsScan(today)) });
      results.push(true);
      break;
    }
    case "situations": {
      // The rules the connector tool uses, on the last 45 days. Everything printed is public at SEC.
      const { FILED_SITUATION_KINDS, filedSituations } = await import("../../src/core/sources/special-situations.ts");
      for (const [kind, days] of [...FILED_SITUATION_KINDS.map((k) => [k, 45] as const), ["left_bankruptcy", 240] as const, ["new_listing", 360] as const]) {
        const started = Date.now();
        try {
          const { companies, cutShort } = await filedSituations(kind, isoDate(new Date(today.getTime() - days * 86_400_000)), to, process.env.SEC_USER_AGENT ? { secUserAgent: process.env.SEC_USER_AGENT } : {});
          log({ provider: "sec-search", kind, days, ms: Date.now() - started, companies: companies.length, cutShort, listed: companies.filter((c) => c.tickers.length > 0).length, first: companies.slice(0, 12).map((c) => [c.name, c.tickers.join(","), c.filed, c.form, c.items.join(","), c.by.join("; ").slice(0, 40), c.filings].join(" | ")) });
          if (kind === "new_listing" && days === 360) {
            const { readOfferPrices } = await import("../../src/core/research/offer-price.ts");
            const sample = companies.filter((_, i) => i % Math.ceil(companies.length / 20) === 0);
            const prices = await readOfferPrices(sample.map((c) => c.url), { userAgent: process.env.SEC_USER_AGENT ?? "" });
            log({ provider: "sec-search", kind, sample: sample.map((c) => [c.name, c.tickers.join(","), c.filed, JSON.stringify(prices.get(c.url) ?? "not read"), c.url].join(" | ")) });
          }
          results.push(true);
        } catch (error) {
          log({ provider: "sec-search", kind, ms: Date.now() - started, error: String(error) });
          results.push(false);
        }
      }
      break;
    }
    case "report-dates": {
      const { fetchSecReportHistory } = await import("../../src/core/marketdata/index.ts");
      const { DEFAULT_YEAR_END, expectedCompanyDates } = await import("../../src/core/catalysts/calendar.ts");
      const { addDays, plainDate } = await import("../../src/core/finance/index.ts");
      const day = plainDate(isoDate(today));
      const known = { AAPL: "320193", MSFT: "789019", NVDA: "1045810", COST: "909832", ORCL: "1341439", WMT: "104169", KO: "21344", V: "1403161", JPM: "19617", PEP: "77476", DIS: "1744489", TSM: "1046179", ASML: "937966", GPC: "40987", FLEX: "866374", CPRT: "900075" };
      const started = Date.now();
      for (const [ticker, cik] of Object.entries(known)) {
        try {
          const h = await fetchSecReportHistory({ userAgent: process.env.SEC_USER_AGENT ?? "" }, cik, addDays(day, -430));
          const next = expectedCompanyDates({ securityId: ticker, ticker, market: "US", yearEnd: { ...(h.yearEnd ?? DEFAULT_YEAR_END.US), assumed: h.yearEnd === null }, quarterlyReporter: false, past: h.reports, pillars: [] }, day, addDays(day, 120));
          log({ provider: "sec-edgar", ticker, yearEnd: h.yearEnd, foreign: h.foreign, results: h.reports.filter((r) => r.kind === "earnings").map((r) => r.date), next: next.map((e) => `${e.eventDate} ${e.title} | ${e.sourceDescription}`) });
          results.push(true);
        } catch (error) {
          log({ provider: "sec-edgar", ticker, error: String(error) });
          results.push(false);
        }
      }
      log({ provider: "sec-edgar", companies: Object.keys(known).length, oneByOneMs: Date.now() - started });
      break;
    }
    case "capital-check": {
      // Exactly what the connector tool would answer (D-171), one long line a company.
      const { loadCapitalSheets, capitalSheetView } = await import("../../src/core/research/capital-check-load.ts");
      const { plainDate } = await import("../../src/core/finance/index.ts");
      const userAgent = process.env.SEC_USER_AGENT ?? "";
      const listed = JSON.parse((await get("https://www.sec.gov/files/company_tickers.json", { "User-Agent": userAgent })).text) as Record<string, { cik_str: number; ticker: string }>;
      for (const ticker of ["KO", "GOOGL", "GERN", "PLUG", "SNAP", "LCID", "OCGN", "MARA", "CVNA", "MSFT"]) {
        const cik = String(Object.values(listed).find((c) => c.ticker === ticker)?.cik_str);
        const started = Date.now();
        const [sheet] = await loadCapitalSheets([{ cik, ticker, exchange: "Nasdaq" }], [`NASDAQ:${ticker}`], plainDate(isoDate(today)), { secUserAgent: userAgent });
        const answer = "problem" in sheet! ? sheet : capitalSheetView(sheet!);
        log({ provider: "sec-edgar", ms: Date.now() - started, chars: JSON.stringify(answer).length, ...answer });
        results.push(!("problem" in sheet!));
      }
      break;
    }
    case "fact-sheets": {
      // Exactly what the connector tool would answer (D-178), one long line a company.
      const { loadFactSheets, factSheetView } = await import("../../src/core/research/fact-sheet.ts");
      const { plainDate } = await import("../../src/core/finance/index.ts");
      const userAgent = process.env.SEC_USER_AGENT ?? "";
      const listed = JSON.parse((await get("https://www.sec.gov/files/company_tickers.json", { "User-Agent": userAgent })).text) as Record<string, { cik_str: number; ticker: string }>;
      const tickers = ["KO", "GOOGL", "MSFT", "F", "GM", "CVNA", "SNAP", "PLUG", "MARA", "NKE", "DIS", "T", "JPM", "BRK-B", "UPS", "COST", "SAP", "TSM", "NVO", "BABA", "SPOT", "GE", "TSLA", "HLT", "WFC", "USB", "O", "SPG", "PLD", "PG"];
      const companies = tickers.map((ticker) => ({ cik: String(Object.values(listed).find((c) => c.ticker === ticker)?.cik_str), ticker, exchange: "NYSE" }));
      const started = Date.now();
      const sheets = await loadFactSheets(companies, companies.map((c) => `NYSE:${c.ticker.replace("-", ".")}`), plainDate(isoDate(today)), { secUserAgent: userAgent });
      for (const sheet of sheets) {
        log({ provider: "sec-edgar", ...("problem" in sheet ? sheet : factSheetView(sheet)) });
        results.push(!("problem" in sheet));
      }
      log({ provider: "sec-edgar", companies: tickers.length, ms: Date.now() - started });
      break;
    }
    case "fact-tags": {
      const userAgent = process.env.SEC_USER_AGENT ?? "";
      const ciks = { JPM: 19617, WFC: 72971, USB: 36104, O: 726728, SPG: 1063761, PLD: 1045609, PG: 80424, SPOT: 1639920 };
      const wanted = /Deposits|^PreferredStockValue|MinorityInterest|NoncontrollingInterests?$|PaymentsTo(Acquire|Develop|Purchase)\w*(Real|Propert|Productive)|PurchaseOfInvestmentProperty|CashAndDue|NoninterestIncome$|^InterestIncomeExpenseNet$|^Revenues(NetOfInterestExpense)?$|RealEstateInvestmentPropertyNet|FinanceCosts|InterestExpense$|(Current|Shortterm)\w*(Investments|FinancialAssets)\w*$|Depreciation\w*Expense$|Amorti[sz]ation\w*Expense$|^Adjustments\w*(Depreciation|Amortisation)|^(Notes|Loans|Secured|Unsecured|LongTerm|ShortTerm|LineOf)\w*(Debt|Payable|Borrowings?|Credit|Notes)$/;
      for (const [ticker, cik] of Object.entries(ciks)) {
        const body = JSON.parse((await get(`https://data.sec.gov/api/xbrl/companyfacts/CIK${String(cik).padStart(10, "0")}.json`, { "User-Agent": userAgent })).text) as { facts: Record<string, Record<string, { units: Record<string, { start?: string; end: string; val: number; form: string }[]> }>> };
        const tags = Object.entries(body.facts).filter(([t]) => t !== "dei").flatMap(([, all]) => Object.entries(all)).filter(([tag]) => wanted.test(tag)).flatMap(([tag, { units }]) => {
          const last = Object.values(units).flat().filter((f) => /^(10|20)-/.test(f.form)).reduce<{ start?: string; end: string; val: number } | null>((a, f) => (!a || f.end >= a.end ? f : a), null);
          return last && last.end >= "2025-12-01" ? [`${tag} ${last.start ? `${last.start}..` : ""}${last.end} ${Math.round(last.val / 1e6)}`] : [];
        });
        log({ provider: "sec-edgar", ticker, tags });
      }
      results.push(true);
      break;
    }
    case "fact-gaps": {
      const { loadFactSheets, factSheetView } = await import("../../src/core/research/fact-sheet.ts");
      const { plainDate } = await import("../../src/core/finance/index.ts");
      const userAgent = process.env.SEC_USER_AGENT ?? "";
      const listed = JSON.parse((await get("https://www.sec.gov/files/company_tickers_exchange.json", { "User-Agent": userAgent })).text) as { data: [cik: number, name: string, ticker: string, exchange: string | null][] };
      const own = [...new Map(listed.data.filter(([, , t, e]) => (e === "Nasdaq" || e === "NYSE") && /^[A-Z]{1,4}$/.test(t)).map((c) => [c[0], c] as const)).values()];
      const sample = own.filter((_, i) => i % Math.floor(own.length / 200) === 0).slice(0, 200);
      const sheets = await loadFactSheets(sample.map(([cik, , ticker]) => ({ cik: String(cik), ticker, exchange: "NYSE" })), sample.map(([, , t]) => `NYSE:${t}`), plainDate(isoDate(today)), { secUserAgent: userAgent });
      const counts: Record<string, number> = {};
      const add = (key: string) => (counts[key] = (counts[key] ?? 0) + 1);
      for (const sheet of sheets) {
        if ("problem" in sheet) { add(`problem: ${sheet.problem}`); continue; }
        const view = factSheetView(sheet);
        const kind = sheet.facts.lines.has("current_liabilities") ? "ordinary" : "bank or property";
        add(`${kind}: read`);
        if (!view.shares) add(`${kind}: no shares`);
        if (!view.lastTwelveMonths) add(`${kind}: no twelve months`);
        for (const part of [view.balance, view.lastTwelveMonths ?? {}]) for (const [k, v] of Object.entries(part)) if (v === null || v === true) add(`${kind}: ${k}${v === true ? " (mark)" : " null"}`);
      }
      // Which tags those companies do use, so the commonest can be added.
      const tagsOf = { capitalSpending: /^Payments\w*(Acquire|Develop|Capital|Propert|Equipment|Software|Oil|Explor)/, debt: /Debt|Notes(Payable|AndLoans)|Loans?Payable|LineOfCredit|Borrowing|CommercialPaper/, interest: /^Interest/, depreciation: /Depreciation|Amortization/, cashFromOperations: /^NetCash/, sales: /Revenue|Sales/ } as const;
      const used: Record<string, Record<string, number>> = {};
      const noYear: Record<string, number> = {};
      for (const [i, sheet] of sheets.entries()) {
        if ("problem" in sheet) continue;
        const view = factSheetView(sheet);
        const gaps = [...Object.entries(view.lastTwelveMonths ?? {}), ...Object.entries(view.balance)].filter(([k, v]) => v === null && k in tagsOf).map(([k]) => k as keyof typeof tagsOf);
        if (gaps.length === 0 && view.lastTwelveMonths) continue;
        const raw = JSON.parse((await get(`https://data.sec.gov/api/xbrl/companyfacts/CIK${String(sample[i]![0]).padStart(10, "0")}.json`, { "User-Agent": userAgent })).text) as { facts: Record<string, Record<string, { units: Record<string, { start?: string; end: string; form: string; val: number }[]> }>> };
        const gaap = raw.facts["us-gaap"] ?? raw.facts["ifrs-full"] ?? {};
        if (!view.lastTwelveMonths) {
          const spans = Object.values(gaap).flatMap(({ units }) => Object.values(units).flat()).filter((f) => f.start).map((f) => ({ f, days: (Date.parse(f.end) - Date.parse(f.start!)) / 86_400_000 }));
          const why = spans.length === 0 ? "no flows" : spans.some((x) => x.days > 349 && x.days < 381 && /^10-K$|^20-F$/.test(x.f.form)) ? "has a year, pieces do not fit" : spans.some((x) => x.days > 349) ? `a year only in ${[...new Set(spans.filter((x) => x.days > 349).map((x) => x.f.form))].join("/")}` : "under a year of accounts";
          noYear[why] = (noYear[why] ?? 0) + 1;
        }
        const yearAgo = new Date(Date.parse(sheet.facts.balanceDay) - 365 * 86_400_000).toISOString().slice(0, 10);
        for (const gap of view.lastTwelveMonths ? gaps : []) {
          const newest = Object.entries(gaap).filter(([tag, { units }]) => tagsOf[gap].test(tag) && Object.values(units).flat().some((f) => f.end >= yearAgo && f.val !== 0)).map(([tag]) => tag);
          for (const tag of newest.length > 0 ? newest : ["(none)"]) { const t = (used[gap] ??= {}); t[tag] = (t[tag] ?? 0) + 1; }
        }
      }
      log({ provider: "sec-edgar", noYear, used: Object.fromEntries(Object.entries(used).map(([k, t]) => [k, Object.entries(t).sort(([, a], [, b]) => b - a).slice(0, 22)])) });
      log({ provider: "sec-edgar", sample: sample.length, counts: Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b))) });
      results.push(true);
      break;
    }
    case "guidance": {
      // Exactly what the connector tool would answer (D-173), one long line a company.
      const { loadGuidance } = await import("../../src/core/research/guidance-load.ts");
      const { plainDate } = await import("../../src/core/finance/index.ts");
      const userAgent = process.env.SEC_USER_AGENT ?? "";
      const listed = JSON.parse((await get("https://www.sec.gov/files/company_tickers.json", { "User-Agent": userAgent })).text) as Record<string, { cik_str: number; ticker: string }>;
      for (const ticker of ["KO", "NFLX", "GM", "SPOT", "ASML", "NVO", "SAP", "TSM", "UL", "SONY", "AZN"]) {
        const cik = String(Object.values(listed).find((c) => c.ticker === ticker)?.cik_str);
        const started = Date.now();
        const [answer] = await loadGuidance([{ cik, ticker, exchange: "NYSE" }], [`NYSE:${ticker}`], plainDate(isoDate(today)), { secUserAgent: userAgent });
        log({ provider: "sec-edgar", ms: Date.now() - started, chars: JSON.stringify(answer).length, ...answer });
        results.push(!("problem" in answer!));
      }
      break;
    }
    case "recent-filings": {
      // Exactly what the connector tools would answer (D-176), one long line a company.
      const { loadRecentFilings } = await import("../../src/core/research/recent-filings.ts");
      const { loadCapitalSheets, capitalSheetView } = await import("../../src/core/research/capital-check-load.ts");
      const { plainDate } = await import("../../src/core/finance/index.ts");
      const userAgent = process.env.SEC_USER_AGENT ?? "";
      const listed = JSON.parse((await get("https://www.sec.gov/files/company_tickers.json", { "User-Agent": userAgent })).text) as Record<string, { cik_str: number; ticker: string }>;
      for (const ticker of ["KO", "GM", "T", "XOM", "DIS", "INTC", "CVS", "BA", "SPOT", "NVO"]) {
        const cik = String(Object.values(listed).find((c) => c.ticker === ticker)?.cik_str);
        const companies = [{ cik, ticker, exchange: "NYSE" }];
        const started = Date.now();
        const [answer] = await loadRecentFilings(companies, [`NYSE:${ticker}`], plainDate(isoDate(today)), 120, { secUserAgent: userAgent });
        log({ provider: "sec-edgar", ms: Date.now() - started, chars: JSON.stringify(answer).length, ...answer });
        results.push(!("problem" in answer!));
        const [sheet] = await loadCapitalSheets(companies, [`NYSE:${ticker}`], plainDate(isoDate(today)), { secUserAgent: userAgent });
        log({ provider: "sec-edgar", ticker, ...("problem" in sheet! ? sheet : { ...capitalSheetView(sheet!), quotesFromTheReport: undefined, atBalanceDay: undefined }) });
        results.push(!("problem" in sheet!));
      }
      break;
    }
    case "xbrl-filings": {
      // robots.txt first: the list is asked for only if the site's rules can be read and allow it.
      const { robotsAllow } = await import("../../src/core/sources/robots.ts");
      const site = "https://filings.xbrl.org";
      const rules = await get(`${site}/robots.txt`, { "User-Agent": "Orion provider check" });
      const address = "/api/filings?filter%5Bcountry%5D=GB&sort=-period_end&page%5Bsize%5D=3&include=entity";
      const allowed = rules.status < 500 && ["orion", "claude-user"].every((name) => robotsAllow(rules.status === 200 ? rules.text : "", name, address));
      log({ provider: "xbrl-filings", robots: rules.status, type: rules.contentType, text: rules.text.slice(0, 600), allowed });
      if (allowed) {
        const list = await get(`${site}${address}`, { "User-Agent": "Orion provider check" });
        log({ provider: "xbrl-filings", status: list.status, text: list.text.slice(0, 5_000) });
      }
      results.push(allowed);
      break;
    }
    case "form4-failures": {
      // The scan's own readers and pace. Prints reasons and SEC's public addresses only.
      const { fetchSecDailyIndex, fetchForm4Submission, ProviderError } = await import("../../src/core/marketdata/index.ts");
      const { addDays, plainDate } = await import("../../src/core/finance/index.ts");
      const options = { userAgent: process.env.SEC_USER_AGENT ?? "" };
      let read = 0;
      for (let back = 1; back <= 6; back++) {
        const day = addDays(plainDate(isoDate(today)), -back);
        const index = await fetchSecDailyIndex(options, day);
        const form4s = index?.filter((e) => e.form === "4") ?? [];
        log({ provider: "sec-edgar", day, index: index?.length ?? null, form4s: form4s.length });
        if (form4s.length === 0 || read >= 1) continue;
        read++;
        const reasons = new Map<string, string[]>();
        const started = Date.now();
        for (let i = 0; i < form4s.length; i += 4) {
          await Promise.all([
            new Promise((r) => setTimeout(r, 500)),
            ...form4s.slice(i, i + 4).map((e) =>
              fetchForm4Submission(options, e).then(
                () => undefined,
                (error) => {
                  const why = error instanceof ProviderError ? `${error.kind}: ${error.message.replace(/ for GET.*| GET .*/, "")}${error.cause ? ` (${String((error.cause as { cause?: unknown }).cause ?? error.cause)})` : ""}` : String(error);
                  reasons.set(why, [...(reasons.get(why) ?? []), e.url]);
                },
              ),
            ),
          ]);
        }
        log({ provider: "sec-edgar", day, seconds: Math.round((Date.now() - started) / 1000), failed: Object.fromEntries([...reasons].map(([k, v]) => [k, { count: v.length, first: v.slice(0, 4) }])) });
      }
      results.push(read > 0);
      break;
    }
    case "schedule-13d": {
      log({ provider: "sec-edgar", what: "13D filings", ...(await measureSchedule13d(process.env.SEC_USER_AGENT ?? "", today)) });
      results.push(true);
      break;
    }
    case "early-signals": {
      const ua = { "User-Agent": "Orion provider evaluation" };
      const raw = (n: number) => (text: unknown) => ({ length: String(text).length, head: String(text).slice(0, n) });
      const text = (t: string) => t;
      const daysAgo = (n: number) => isoDate(new Date(today.getTime() - n * 86_400_000));
      const fields = "NCTId|BriefTitle|OverallStatus|WhyStopped|Phase|LeadSponsorName|LeadSponsorClass|CollaboratorName|PrimaryCompletionDate|PrimaryCompletionDateType|CompletionDate|ResultsFirstPostDate|LastUpdatePostDate|LastUpdatePostDateType|EnrollmentCount|StudyFirstPostDate|InterventionName";
      const range = encodeURIComponent(`AREA[LastUpdatePostDate]RANGE[${daysAgo(7)},MAX] AND AREA[LeadSponsorClass]INDUSTRY AND (AREA[Phase]PHASE2 OR AREA[Phase]PHASE3)`);
      results.push(await evaluate({ provider: "clinicaltrials", what: "recent phase 2/3" }, `https://clinicaltrials.gov/api/v2/studies?format=json&countTotal=true&pageSize=3&sort=LastUpdatePostDate&fields=${encodeURIComponent(fields)}&filter.advanced=${range}`, raw(6000), ua, text));
      results.push(await evaluate({ provider: "clinicaltrials", what: "sponsor search" }, `https://clinicaltrials.gov/api/v2/studies?format=json&countTotal=true&pageSize=2&query.lead=${encodeURIComponent("CSL Behring")}&fields=${encodeURIComponent(fields)}`, raw(3000), ua, text));
      results.push(await evaluate({ provider: "austender", what: "contracts published in a day" }, `https://api.tenders.gov.au/ocds/findByDates/contractPublished/${daysAgo(4)}T00:00:00Z/${daysAgo(3)}T00:00:00Z`, raw(7000), ua, text));
      const award = {
        filters: { time_period: [{ start_date: daysAgo(10), end_date: daysAgo(1), date_type: "new_awards_only" }], award_type_codes: ["A", "B", "C", "D"], award_amounts: [{ lower_bound: 25_000_000 }] },
        fields: ["Award ID", "Recipient Name", "Recipient UEI", "Award Amount", "Awarding Agency", "Base Obligation Date", "Start Date", "End Date", "Description", "Last Modified Date"],
        page: 1, limit: 5, sort: "Award Amount", order: "desc",
      };
      try {
        const r = await fetch("https://api.usaspending.gov/api/v2/search/spending_by_award/", { method: "POST", headers: { ...ua, "Content-Type": "application/json" }, body: JSON.stringify(award), signal: AbortSignal.timeout(30_000) });
        log({ provider: "usaspending", status: r.status, body: (await r.text()).slice(0, 5000) });
        results.push(r.ok);
      } catch (error) {
        log({ provider: "usaspending", error: String(error) });
        results.push(false);
      }
      results.push(await evaluate({ provider: "openfda", what: "class I drug recalls" }, `https://api.fda.gov/drug/enforcement.json?search=classification:%22Class+I%22&sort=report_date:desc&limit=2`, raw(3500), ua, text));
      results.push(await evaluate({ provider: "openfda", what: "device recalls" }, `https://api.fda.gov/device/enforcement.json?search=classification:%22Class+I%22&sort=report_date:desc&limit=1`, raw(2500), ua, text));
      const sec = { "User-Agent": process.env.SEC_USER_AGENT ?? "" };
      const q = `${today.getUTCFullYear()}/QTR${Math.floor(today.getUTCMonth() / 3) + 1}`;
      results.push(await evaluate({ provider: "sec", what: "daily index listing" }, `https://www.sec.gov/Archives/edgar/daily-index/${q}/index.json`, (t) => ({ tail: String(t).slice(-900) }), sec, text));
      for (const back of [2, 3, 4, 5]) {
        const day = daysAgo(back).replaceAll("-", "");
        const ok = await evaluate(
          { provider: "sec", what: `form index ${day}` },
          `https://www.sec.gov/Archives/edgar/daily-index/${q}/form.${day}.idx`,
          (t) => {
            const lines = String(t).split("\n");
            const count: Record<string, number> = {};
            for (const l of lines.slice(11)) count[l.slice(0, 17).trim()] = (count[l.slice(0, 17).trim()] ?? 0) + 1;
            const wanted = Object.entries(count).filter(([k]) => /^(4|4\/A|SC.*13D.*|SCHEDULE 13D.*|NT .*|8-K|10-K|10-Q)$/.test(k));
            return { rows: lines.length, head: lines.slice(0, 14), wanted, samples: lines.filter((l) => /^(SCHEDULE 13D|NT 10-|4 )/.test(l)).slice(0, 6) };
          },
          sec,
          text,
        );
        results.push(ok);
        if (ok) break;
      }
      break;
    }
    case "au-registers": {
      const ua = { "User-Agent": "Orion provider evaluation" };
      const daysAgo = (n: number) => isoDate(new Date(today.getTime() - n * 86_400_000));
      const text = (t: string) => t;
      const rss = (t: unknown) => {
        const items = [...String(t).matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]!);
        return { items: items.length, head: String(t).slice(0, 600), first: items.slice(0, 4).map((i) => i.slice(0, 1500)) };
      };
      results.push(await evaluate({ provider: "accc", what: "all recalls RSS" }, "https://www.productsafety.gov.au/rss/recalls.xml", rss, ua, text));
      results.push(await evaluate({ provider: "accc", what: "compulsory recalls RSS" }, "https://www.productsafety.gov.au/rss/recalls.xml?f%5B%5D=field_psa_product_category%3A40159", rss, ua, text));
      results.push(await evaluate({ provider: "accc", what: "one recall page" }, "https://www.productsafety.gov.au/recalls?query=", (t) => {
        const links = [...String(t).matchAll(/href="(\/recalls\/[^"?#]+)"/g)].map((m) => m[1]);
        return { links: [...new Set(links)].slice(0, 5) };
      }, ua, text));
      const slip = "https://public-services.slip.wa.gov.au/public/rest/services/SLIP_Public_Services/Industry_and_Mining/MapServer";
      results.push(await evaluate({ provider: "demirs", what: "layers" }, `${slip}/layers?f=pjson`, (b) => ({
        layers: ((b as { layers?: { id: number; name: string; fields?: { name: string; type: string; alias: string }[] }[] }).layers ?? []).map((l) => ({ id: l.id, name: l.name, fields: (l.fields ?? []).map((f) => `${f.name}:${f.type}:${f.alias}`) })),
      }), ua));
      // Company holders only: individuals' names are personal details and this log is public.
      const company = /\b(LTD|LIMITED|PTY|PLC|INC|CORP|NL|LLC|TRUST)\b/i;
      const redact = (attrs: Record<string, unknown>) =>
        Object.fromEntries(Object.entries(attrs).map(([k, v]) => [k, /holder|name|owner|addr/i.test(k) && typeof v === "string" && !company.test(v) ? "(redacted)" : v]));
      const features = (b: unknown) => {
        const body = b as { features?: { attributes: Record<string, unknown> }[]; error?: unknown };
        return { error: body.error ?? null, count: body.features?.length ?? 0, sample: (body.features ?? []).slice(0, 4).map((f) => redact(f.attributes)) };
      };
      results.push(await evaluate({ provider: "demirs", what: "tenements sample" }, `${slip}/3/query?where=1%3D1&outFields=*&returnGeometry=false&resultRecordCount=4&f=json`, features, ua));
      const q = (where: string, extra = "") => `${slip}/3/query?where=${encodeURIComponent(where)}&outFields=tenid,type,tenstatus,holdercnt,holder1,holder2,grantdate,startdate,enddate,extract_da${extra}&returnGeometry=false&f=json`;
      const stats = encodeURIComponent(JSON.stringify([{ statisticType: "count", onStatisticField: "oid", outStatisticFieldName: "n" }]));
      results.push(await evaluate({ provider: "demirs", what: "status and type counts" }, `${slip}/3/query?where=1%3D1&groupByFieldsForStatistics=tenstatus,type&outStatistics=${stats}&f=json`, (b) => b, ua));
      results.push(await evaluate({ provider: "demirs", what: "recent grants" }, q(`grantdate >= DATE '${daysAgo(14)}'`, "&orderByFields=grantdate%20DESC&resultRecordCount=6"), features, ua));
      results.push(await evaluate({ provider: "demirs", what: "pending mining leases" }, q("tenstatus = 'PENDING' AND type = 'MINING LEASE'", "&orderByFields=startdate%20DESC&resultRecordCount=4"), features, ua));
      results.push(await evaluate({ provider: "demirs", what: "holder search" }, q("UPPER(holder1) LIKE '%NORTHERN STAR%' OR UPPER(holder2) LIKE '%NORTHERN STAR%'", "&resultRecordCount=3"), features, ua));
      results.push(await evaluate({ provider: "demirs", what: "recently dead" }, `${slip}/15/query?where=1%3D1&outFields=*&returnGeometry=false&resultRecordCount=3&f=json`, features, ua));
      break;
    }
    case "rba-macro": {
      // The RBA republishes the ABS headline figures; a stand-in while the ABS does not answer.
      for (const table of ["g1", "g4", "h1", "h4", "h5"]) {
        results.push(
          await evaluate(
            { provider: "rba", table },
            `https://www.rba.gov.au/statistics/tables/csv/${table}-data.csv`,
            (text) => {
              const lines = String(text).split(/\r?\n/).filter((l) => l.trim() !== "");
              return { rows: lines.length, head: lines.slice(0, 12), tail: lines.filter((l) => l.includes(",")).slice(-3) };
            },
            { "User-Agent": "Orion provider evaluation" },
            (t) => t,
          ),
        );
      }
      break;
    }
    case "macro": {
      const ua = { "User-Agent": "Orion provider evaluation" };
      const csvLayout = (text: unknown) => {
        const lines = String(text).split(/\r?\n/).filter((l) => l.trim() !== "");
        return { rows: lines.length, head: lines.slice(0, 12), tail: lines.slice(-3) };
      };
      results.push(await evaluate({ provider: "rba", table: "F1.1" }, "https://www.rba.gov.au/statistics/tables/csv/f1.1-data.csv", csvLayout, ua, (t) => t));
      results.push(
        await evaluate(
          { provider: "abs", what: "dataflows" },
          "https://data.api.abs.gov.au/rest/dataflow/ABS",
          (text) => {
            const ids = [...String(text).matchAll(/<structure:Dataflow[^>]*id="([^"]+)"[^>]*version="([^"]+)"[\s\S]*?<common:Name xml:lang="en">([^<]*)</g)].map((m) => `${m[1]}@${m[2]}: ${m[3]}`);
            return { count: ids.length, headline: ids.filter((i) => /^(CPI|LF|ANA|RT|BA_|HF|WPI|MRT)/.test(i)).slice(0, 60), head: String(text).slice(0, 600) };
          },
          { ...ua, Accept: "application/vnd.sdmx.structure+xml" },
          (t) => t,
        ),
      );
      results.push(await evaluate({ provider: "rba", table: "F1" }, "https://www.rba.gov.au/statistics/tables/csv/f1-data.csv", csvLayout, ua, (t) => t));
      // Headline rows only: all-groups CPI, unemployment rate, GDP growth, wage growth.
      const headline = /All groups CPI|Unemployment rate|Gross domestic product|GDP: Chain|Total hourly rates of pay excluding bonuses/i;
      for (const [flow, key] of [["CPI", "all"], ["LF", "all"], ["ANA_AGG", "all"], ["WPI", "all"]] as const) {
        results.push(
          await evaluate(
            { provider: "abs", flow },
            `https://data.api.abs.gov.au/rest/data/ABS,${flow}/${key}?lastNObservations=1&dimensionAtObservation=AllDimensions`,
            (text) => {
              const lines = String(text).split(/\r?\n/).filter((l) => l.trim() !== "");
              return { rows: lines.length, header: lines[0], headline: lines.filter((l) => headline.test(l) && /Australia|AUS|50: |Seasonally/.test(l)).slice(0, 25) };
            },
            { ...ua, Accept: "application/vnd.sdmx.data+csv;labels=both" },
            (t) => t,
          ),
        );
      }
      break;
    }
  }

  const failed = results.filter((ok) => !ok).length;
  log({ part, requests: results.length, failed, finishedAt: new Date().toISOString() });
  // Failures are findings, not crashes; only "probe" is expected to fail.
  if (failed === results.length && part !== "probe") process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
