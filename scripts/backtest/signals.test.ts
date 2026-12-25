/**
 * Tests Orion's signal rules on US history (D-059): insiders buying, late
 * reports, auditor changes and withdrawn figures, 2010 to a year ago. Run by
 * the "Backtest" workflow (part `signals`), which first downloads SEC's files
 * into SIGNALS_DIR; skipped otherwise. All inputs are US government data.
 * Prints totals only: the log is public, so no company is ever named.
 *
 * SIGNALS_DIR holds: fails/*.txt (fails-to-deliver files), form345/<quarter>/*.tsv
 * (insider data sets), submissions/*.json (each company's list of filings) and
 * float/*.json (value of shares held by the public, from annual reports).
 */
import { createReadStream, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { describe, expect, it } from "vitest";
import { addDays, compareDates, plainDate, toDecimal, type PlainDate } from "@/core/finance";
import { dayToDate, epochDay, parseFailsLine, parseSecFrame, readInsiderOwners, readInsiderPurchases, readInsiderSubmissions, type Form4Summary, type InsiderSubmission } from "@/core/marketdata";
import { insiderCluster, type InsiderPurchaseFiling } from "@/core/research/insider-scan";
import { averageShare, PriceBook, SIZE_BANDS, sizeBand, summariseBacktest, withoutRepeats, type BacktestEvent, type MonthAverage, type SizeBand } from "@/core/research/signal-backtest";
import { SIGNAL_THRESHOLDS } from "@/core/research/signals";

const dir = process.env.SIGNALS_DIR ?? "";
const FROM = plainDate("2010-01-01");
/** A ticker reported longer ago than this says nothing about today's. */
const TICKER_DAYS = 730;
const lines = (file: string) => createInterface({ input: createReadStream(file, { encoding: "latin1" }), crlfDelay: Infinity });

const push = <T>(map: Map<string, T[]>, key: string, value: T) => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};

describe.runIf(dir)("signal rules on US history (SEC data)", () => {
  it("measures each rule against the index and the average share", { timeout: 5 * 60 * 60_000 }, async () => {
    const quarters = readdirSync(join(dir, "form345")).sort();
    const submissions: InsiderSubmission[] = [];
    const buys = new Map<string, InsiderPurchaseFiling[]>();
    for (const q of quarters) {
      const at = (table: string) => lines(join(dir, "form345", q, `${table}.tsv`));
      const [subs, owners, purchases] = [await readInsiderSubmissions(at("SUBMISSION")), await readInsiderOwners(at("REPORTINGOWNER")), await readInsiderPurchases(at("NONDERIV_TRANS"))];
      for (const s of subs) {
        submissions.push(s);
        const bought = purchases.get(s.accession);
        const owner = owners.get(s.accession);
        if (s.form !== "4" || !bought || !owner) continue;
        const zero = { shares: toDecimal(0), value: toDecimal(0) };
        // The owners map holds directors and officers only; which of the two makes no difference to the rules.
        const form4: Form4Summary = { owner, roles: ["director"], officerTitle: null, bought: { shares: bought.shares, value: bought.valueUsd }, sold: zero, otherTransactions: 0, underPlan: false };
        push(buys, s.cik, { accessionNumber: s.accession, filedOn: s.filedOn, form4 });
      }
    }
    console.log(`${quarters.length} quarters of insider filings (${quarters[0]} to ${quarters.at(-1)}): ${submissions.length} filings, ${buys.size} companies with purchases`);

    // The ticker each company used at the time, from its own insider filings.
    const tickers = new Map<string, { filedOn: PlainDate; symbol: string }[]>();
    for (const s of submissions) if (s.symbol) push(tickers, s.cik, { filedOn: s.filedOn, symbol: s.symbol });
    for (const list of tickers.values()) list.sort((a, b) => compareDates(a.filedOn, b.filedOn));
    const latest = <T>(list: readonly T[] | undefined, dateOf: (t: T) => string, on: PlainDate): T | undefined => {
      let [lo, hi] = [0, list?.length ?? 0];
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (dateOf(list![mid]!) <= on) lo = mid + 1;
        else hi = mid;
      }
      return list?.[lo - 1];
    };
    const symbolAt = (cik: string, on: PlainDate): string | null => {
      const last = latest(tickers.get(cik), (t) => t.filedOn, on);
      return last && compareDates(last.filedOn, addDays(on, -TICKER_DAYS)) >= 0 ? last.symbol : null;
    };

    // Size: the value of shares held by the public on the last date an annual report gave before then.
    const floats = new Map<string, { end: string; band: SizeBand }[]>();
    for (const f of readdirSync(join(dir, "float"))) {
      for (const r of parseSecFrame({ body: readFileSync(join(dir, "float", f), "utf8") }).rows) if (r.value.gt(0)) push(floats, r.cik, { end: r.end, band: sizeBand(r.value) });
    }
    for (const list of floats.values()) list.sort((a, b) => a.end.localeCompare(b.end));
    const sizeAt = (cik: string, on: PlainDate): SizeBand | null => {
      const last = latest(floats.get(cik), (x) => x.end, on);
      return last && last.end >= addDays(on, -TICKER_DAYS) ? last.band : null;
    };
    console.log(`${floats.size} companies with a size`);

    const book = new PriceBook(new Set(["SPY", "IWM", ...submissions.flatMap((s) => (s.symbol ? [s.symbol] : []))]));
    const files = readdirSync(join(dir, "fails")).sort();
    let rows = 0;
    let lastDay = 0;
    for (const f of files) {
      for await (const line of lines(join(dir, "fails", f))) {
        const row = parseFailsLine(line);
        if (!row) continue;
        rows += 1;
        lastDay = Math.max(lastDay, row.day);
        book.add(row);
      }
    }
    book.build();
    console.log(`${files.length} price files: ${rows} prices to ${dayToDate(lastDay)}, ${book.size} securities kept, ${book.splits} splits, ${book.links} CUSIP changes, ${book.glitches} wrong-looking prices left out`);
    // Only signals whose year is over.
    const to = addDays(plainDate(dayToDate(lastDay)), -375);

    const index = book.find("SPY", epochDay("2015-01-02"));
    const small = book.find("IWM", epochDay("2015-01-02"));
    if (!index || !small) throw new Error("No prices for the index funds.");
    console.log(`SPY priced on ${index.days.length} days`);

    const inPeriod = (d: PlainDate) => compareDates(d, FROM) >= 0 && compareDates(d, to) <= 0;
    const events: Record<string, BacktestEvent[]> = { insider_market: [], insider_followed: [], late_report: [], late_annual_report: [], auditor_change: [], figures_unreliable: [] };
    let noTicker = 0;
    const add = (rule: string, cik: string, on: PlainDate) => {
      const symbol = symbolAt(cik, on);
      if (symbol) events[rule]!.push({ company: cik, symbol, size: sizeAt(cik, on), day: epochDay(on) });
      else noTicker += 1;
    };
    for (const [cik, filings] of buys) {
      const sorted = [...filings].sort((a, b) => compareDates(a.filedOn, b.filedOn));
      for (const day of new Set(sorted.map((f) => f.filedOn))) {
        if (!inPeriod(day)) continue;
        if (insiderCluster(sorted, day)) add("insider_market", cik, day);
        // The rule for companies ollie follows (signals.ts): two buyers in 30 days, or one large purchase.
        const recent = sorted.filter((f) => compareDates(f.filedOn, day) <= 0 && compareDates(f.filedOn, addDays(day, -SIGNAL_THRESHOLDS.insiderClusterDays)) > 0);
        if (new Set(recent.map((f) => f.form4.owner)).size >= SIGNAL_THRESHOLDS.insiderClusterCount || recent.some((f) => f.form4.bought.value.gte(SIGNAL_THRESHOLDS.insiderLargeBuyUsd))) add("insider_followed", cik, day);
      }
    }

    // Each company's own filing list: late-report notices and 8-K items 4.01 and 4.02.
    const folder = join(dir, "submissions");
    let lists = 0;
    const read = (cik: string, f: { form: string[]; filingDate: string[]; items: string[] }) => {
      f.form.forEach((form, i) => {
        const on = f.filingDate[i]!;
        if (on < FROM || on > to) return;
        const items = (f.items[i] ?? "").split(",");
        if (form === "NT 10-K" || form === "NT 10-Q") add("late_report", cik, plainDate(on));
        if (form === "NT 10-K") add("late_annual_report", cik, plainDate(on));
        if (form === "8-K" && items.includes("4.01") && !items.includes("4.02")) add("auditor_change", cik, plainDate(on));
        if (form === "8-K" && items.includes("4.02")) add("figures_unreliable", cik, plainDate(on));
      });
    };
    for (const cik of tickers.keys()) {
      const main = join(folder, `CIK${cik.padStart(10, "0")}.json`);
      if (!existsSync(main)) continue;
      const json = JSON.parse(readFileSync(main, "utf8")) as { filings: { recent: Parameters<typeof read>[1]; files?: { name: string }[] } };
      lists += 1;
      read(cik, json.filings.recent);
      for (const older of json.filings.files ?? []) if (existsSync(join(folder, older.name))) read(cik, JSON.parse(readFileSync(join(folder, older.name), "utf8")) as Parameters<typeof read>[1]);
    }
    console.log(`${lists} filing lists read; ${noTicker} events without a ticker at the time`);

    const months: string[] = [];
    for (let y = 2010; y <= Number(to.slice(0, 4)); y += 1) for (let m = 1; m <= 12; m += 1) if (`${y}-${String(m).padStart(2, "0")}` <= to.slice(0, 7)) months.push(`${y}-${String(m).padStart(2, "0")}`);
    const average = new Map<string, MonthAverage>();
    for (const m of months) {
      const first = plainDate(`${m}-01`);
      const listed = [...tickers.keys()].flatMap((cik) => {
        const symbol = symbolAt(cik, first);
        const series = symbol ? book.find(symbol, epochDay(first) - 1) : null;
        return series && series !== index && series !== small ? [{ series, size: sizeAt(cik, first) }] : [];
      });
      for (const [k, v] of averageShare(index, m, listed)) average.set(k, v);
    }
    for (const size of [...SIZE_BANDS.map((b) => b.band), "all"]) {
      for (const h of [1, 3, 6, 12]) {
        const all = months.flatMap((m) => average.get(`${m}|${h}|${size}`) ?? []);
        if (all.length > 0) console.log(`AVERAGE ${size} ${h} months: ${Math.round(all.reduce((s, a) => s + a.count, 0) / all.length)} shares a month, ${all.reduce((s, a) => s.plus(a.mean), toDecimal(0)).dividedBy(all.length).toFixed(4)} against SPY`);
      }
    }

    const report: Record<string, unknown> = {};
    for (const [rule, all] of Object.entries(events)) {
      const kept = withoutRepeats(all);
      const half = epochDay("2018-01-01");
      const print = (part: string, list: BacktestEvent[], fund = index, avg = average) => {
        const out = summariseBacktest(list, book, fund, avg).map((s) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v === null || typeof v === "number" ? v : v.toFixed(4)])));
        report[`${rule}|${part}`] = out;
        for (const o of out) console.log(`RESULT ${rule}|${part} ${JSON.stringify(o)}`);
      };
      console.log(`${rule}: ${all.length} times, ${kept.length} after leaving out repeats`);
      print("all", kept);
      print("2010-2017", kept.filter((e) => e.day < half));
      print("2018-", kept.filter((e) => e.day >= half));
      for (const { band } of SIZE_BANDS) {
        print(`${band}`, kept.filter((e) => e.size === band));
        print(`${band} 2018-`, kept.filter((e) => e.size === band && e.day >= half));
      }
      print("against IWM", kept, small, new Map());
    }
    writeFileSync(join(dir, "report.json"), JSON.stringify({ to, report }, null, 1));
    expect(Object.keys(report).length).toBeGreaterThan(0);
  });
});
