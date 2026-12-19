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
 *   rba        Reserve Bank of Australia F11.1 daily exchange rates, current year (no key)
 *   asic       ASIC daily aggregated short position report (CSV), latest available day (no key)
 *   macro      RBA F1.1 cash rate layout, and the ABS Data API's dataflow list plus the latest
 *              observations of a few headline flows (no key), to record layouts for adapter tests
 *   asx        ASX listed companies (CSV: name, code, GICS industry group), public, no key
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
import { EVAL_UNIVERSE, SEC_CONCEPTS, SEC_SAMPLE_CONCEPTS } from "./universe.ts";

const PARTS = ["prices", "dividends", "splits", "probe", "eodhd-sample", "sec", "sec-sample", "fx", "rba", "asic", "macro", "asx", "quarterly"] as const;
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
    case "asx": {
      const ok = await evaluate(
        { provider: "asx", list: "listed-companies" },
        "https://www.asx.com.au/asx/research/ASXListedCompanies.csv",
        (text) => {
          const lines = String(text).split(/\r?\n/);
          const groups = new Map<string, number>();
          for (const l of lines.slice(3)) {
            const m = /"([^"]*)"\s*$/.exec(l);
            if (m) groups.set(m[1]!, (groups.get(m[1]!) ?? 0) + 1);
          }
          return { lines: lines.length, head: lines.slice(0, 6), tail: lines.filter((l) => l.trim() !== "").slice(-2), industryGroups: Object.fromEntries([...groups].sort()) };
        },
        { "User-Agent": "Orion provider evaluation" },
        (text) => text,
      );
      results.push(ok);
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
    case "quarterly": {
      // Layout of Appendix 5B / 4C PDFs as pdf.js reads them, from company websites (public documents).
      const { getDocumentProxy } = await import("unpdf");
      type Cell = { text: string; x: number; y: number; page: number };
      const flat: { text: string; page: number }[] = [];
      const readLines = async (bytes: Uint8Array) => {
        const pdf = await getDocumentProxy(bytes);
        const out: { page: number; y: number; cells: Cell[] }[] = [];
        flat.length = 0;
        for (let p = 1; p <= Math.min(pdf.numPages, 120); p += 1) {
          const content = await (await pdf.getPage(p)).getTextContent();
          const cells: Cell[] = [];
          for (const item of content.items as { str?: string; transform?: number[] }[]) {
            if (!item.str || !item.str.trim() || !item.transform) continue;
            cells.push({ text: item.str, x: item.transform[4]!, y: item.transform[5]!, page: p });
            flat.push({ text: item.str, page: p });
          }
          cells.sort((a, b) => b.y - a.y || a.x - b.x);
          for (const c of cells) {
            const last = out.at(-1);
            if (last && last.page === p && Math.abs(last.y - c.y) <= 2) last.cells.push(c);
            else out.push({ page: p, y: c.y, cells: [c] });
          }
          for (const l of out) l.cells.sort((a, b) => a.x - b.x);
        }
        return out;
      };
      const docs = [
        ["5B", "https://bulletin.webull.com/qbd/announcement/20260130/499500218/6f67436040d3cb39957df2e3abc291e0.pdf"],
        ["5B", "https://bulletin.webull.com/qbd/announcement/20251030/499502591/02a39d131a0019072157ad64f80c45c2.pdf"],
        ["4C", "https://bulletin.webull.com/qbd/announcement/20260723/499500698/6668569719f951a7c59259f32c25c48c.pdf"],
        ["4C", "https://investorsmedia.mesoblast.com/static-files/ff0edb0e-99fc-4c2c-bd9b-db3bebddcb6f"],
      ] as const;
      for (const [form, url] of docs) {
        try {
          const res = await fetch(url, { headers: { "User-Agent": "Orion provider evaluation" } });
          const bytes = new Uint8Array(await res.arrayBuffer());
          const size = bytes.byteLength;
          if (!res.ok) {
            log({ form, url, status: res.status, ok: false });
            results.push(false);
            continue;
          }
          const lines = await readLines(bytes);
          const start = lines.findIndex((l) => /Appendix (4C|5B)/i.test(l.cells.map((c) => c.text).join(" ")) && /cash flow report/i.test(l.cells.map((c) => c.text).join(" ")));
          const slice = start < 0 ? lines.slice(0, 40) : lines.slice(start, start + 260);
          log({ form, url, status: res.status, bytes: size, lines: lines.length, start, ok: true });
          if (start >= 0) for (const l of slice) console.log(`p${l.page} y${Math.round(l.y)} :: ` + l.cells.map((c) => `[${Math.round(c.x)}]${c.text}`).join(" "));
          console.log("FLAT " + form + " :: " + flat.filter((f) => f.page >= (flat.find((x) => /statement of cash flows/i.test(x.text))?.page ?? 1)).map((f) => f.text).join(" ").slice(0, 16000));
          results.push(true);
        } catch (error) {
          log({ form, url, ok: false, error: error instanceof Error ? error.message : String(error) });
          results.push(false);
        }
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

await main();
