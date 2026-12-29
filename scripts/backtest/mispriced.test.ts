/**
 * Would the "mispriced" search rules (mispriced.ts) have worked? Each 1 July
 * from 2012, every smaller US company is ranked by each rule on the accounts
 * public by then and bought at the next close, then held one, two and three
 * years. Run by the "Backtest" workflow (part `mispriced`), which downloads
 * SEC's files into SIGNALS_DIR as for the signal rules; skipped otherwise.
 * Prints totals only: the log is public, so no company is ever named.
 */
import { createReadStream, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { describe, expect, it } from "vitest";
import { addDays, plainDate, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import { dayToDate, epochDay, parseFailsLine, parseSecFrame, readInsiderOwners, readInsiderPurchases, readInsiderSubmissions } from "@/core/marketdata";
import { insiderCluster, type InsiderPurchaseFiling } from "@/core/research/insider-scan";
import { MISPRICED_RULES, mispricedFigures, rankMispriced, type MispricedCompany, type MispricedRule } from "@/core/research/mispriced";
import { buyAt, heldFor, heldLine, splitsSince, summariseHeld, type Held, type HeldResult } from "@/core/research/mispriced-backtest";
import { prescreenCompany, prescreenFitsIndustry } from "@/core/research/prescreen";
import { changeBetween, lastOnOrBefore, PriceBook, type PriceSeries } from "@/core/research/signal-backtest";
import { universeCompanyFigures, type UniverseFigure } from "@/core/research/universe";
import { figuresFor } from "./sec-frames";

const dir = process.env.MISPRICED_DIR ?? "";
const FIRST_BUY = 2012;
/** Rules are chosen on buys before this year and have to hold up on the later ones. */
const CHECK_FROM = 2019;
/** As many as the monthly search opens a run. */
const PICKS = 15;
const HOLDS = [12, 24, 36] as const;
const TICKER_DAYS = 730;
/** Accounts whose year ended at least this long before the buy were public by then. */
const REPORT_DAYS = 90;
const lines = (file: string) => createInterface({ input: createReadStream(file, { encoding: "latin1" }), crlfDelay: Infinity });
const push = <T>(map: Map<string, T[]>, key: string, value: T) => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};
const lastBy = <T>(list: readonly T[] | undefined, dateOf: (t: T) => string, on: string): T | undefined => list?.filter((x) => dateOf(x) <= on).at(-1);

interface Candidate extends MispricedCompany {
  readonly held: ReadonlyMap<number, Held>;
  readonly insiders: boolean;
  readonly prescreen: Decimal | null;
}

describe.runIf(dir)("mispriced search rules on US history (SEC data)", () => {
  it("measures each rule against the index and every company searched", { timeout: 5 * 60 * 60_000 }, async () => {
    const tickers = new Map<string, { filedOn: string; symbol: string }[]>();
    const buys = new Map<string, InsiderPurchaseFiling[]>();
    for (const q of readdirSync(join(dir, "form345")).sort()) {
      const at = (table: string) => lines(join(dir, "form345", q, `${table}.tsv`));
      const [subs, owners, purchases] = [await readInsiderSubmissions(at("SUBMISSION")), await readInsiderOwners(at("REPORTINGOWNER")), await readInsiderPurchases(at("NONDERIV_TRANS"))];
      for (const s of subs) {
        if (s.symbol) push(tickers, s.cik.padStart(10, "0"), { filedOn: s.filedOn, symbol: s.symbol });
        const bought = purchases.get(s.accession);
        const owner = owners.get(s.accession);
        if (s.form !== "4" || !bought || !owner) continue;
        push(buys, s.cik.padStart(10, "0"), {
          accessionNumber: s.accession,
          filedOn: s.filedOn,
          form4: { owner, roles: ["director"], officerTitle: null, bought: { shares: bought.shares, value: bought.valueUsd }, sold: { shares: toDecimal(0), value: toDecimal(0) }, otherTransactions: 0, underPlan: false },
        });
      }
    }
    for (const list of tickers.values()) list.sort((a, b) => a.filedOn.localeCompare(b.filedOn));

    const floats = new Map<string, { end: string; value: Decimal }[]>();
    for (const f of readdirSync(join(dir, "float"))) for (const r of parseSecFrame({ body: readFileSync(join(dir, "float", f), "utf8") }).rows) if (r.value.gt(0)) push(floats, r.cik.padStart(10, "0"), { end: r.end, value: r.value });
    for (const list of floats.values()) list.sort((a, b) => a.end.localeCompare(b.end));

    const book = new PriceBook(new Set(["SPY", ...[...tickers.values()].flatMap((l) => l.map((t) => t.symbol))]));
    let lastDay = 0;
    for (const f of readdirSync(join(dir, "fails")).sort()) {
      for await (const line of lines(join(dir, "fails", f))) {
        const row = parseFailsLine(line);
        if (!row) continue;
        lastDay = Math.max(lastDay, row.day);
        book.add(row);
      }
    }
    book.build();
    const lastYear = Number(dayToDate(lastDay - 380).slice(0, 4)) - (dayToDate(lastDay - 380).slice(5) >= "07-01" ? 0 : 1);
    const fund = book.find("SPY", epochDay("2015-01-02"));
    if (!fund) throw new Error("No prices for the index fund.");
    console.log(`Prices to ${dayToDate(lastDay)}; buys on 1 July ${FIRST_BUY} to ${lastYear}`);

    const figures = new Map<string, UniverseFigure[]>();
    for (const f of await figuresFor(Array.from({ length: lastYear - FIRST_BUY + 3 }, (_, i) => FIRST_BUY - 3 + i))) push(figures, f.cik.padStart(10, "0"), f);
    console.log(`${figures.size} companies with figures, ${tickers.size} with a ticker`);

    const industries = new Map<string, string>();
    const industryOf = (cik: string) => {
      if (!industries.has(cik)) {
        const file = join(dir, "submissions", `CIK${cik}.json`);
        industries.set(cik, existsSync(file) ? ((JSON.parse(readFileSync(file, "utf8")) as { sic?: string }).sic ?? "") : "");
      }
      return industries.get(cik)!;
    };

    const results = new Map<string, HeldResult[]>();
    for (let year = FIRST_BUY; year <= lastYear; year += 1) {
      const buy = plainDate(`${year}-07-01`);
      const day = epochDay(buy);
      const pool: Candidate[] = [];
      const dropped = { price: 0, figures: 0, industry: 0 };
      for (const [cik, own] of figures) {
        const t = lastBy(tickers.get(cik), (x) => x.filedOn, buy);
        if (!t || t.filedOn < addDays(buy, -TICKER_DAYS)) continue;
        const known = universeCompanyFigures(cik, own.filter((f) => f.periodEnd <= addDays(buy, -REPORT_DAYS)), [year - 2, year - 1]);
        const { periods } = known;
        const latest = periods.at(-1);
        if (latest?.fiscalPeriod !== `CY${year - 1}`) continue;
        const series: PriceSeries | null = book.find(t.symbol, day);
        const at = series ? buyAt(series, day) : null;
        if (!series || at === null) {
          dropped.price += 1;
          continue;
        }
        const before = lastOnOrBefore(series.days, day - 365);
        const float = lastBy(floats.get(cik), (x) => x.end, buy);
        const f = mispricedFigures({
          periods,
          price: toDecimal(series.prices[at]!).dividedBy(10_000).times(splitsSince(series, epochDay(latest.periodEnd), at)),
          priceChange: before >= 0 && day - 365 - series.days[before]! <= 20 ? changeBetween(series, before, at) : null,
          publicFloat: float && float.end >= addDays(buy, -TICKER_DAYS) ? float.value : null,
        });
        if (!f) {
          dropped.figures += 1;
          continue;
        }
        const sic = industryOf(cik);
        if (sic && !prescreenFitsIndustry(sic)) {
          dropped.industry += 1;
          continue;
        }
        const held = new Map<number, Held>();
        for (const m of HOLDS) if (epochDay(plainDate(`${year + m / 12}-07-25`)) <= lastDay) {
          const h = heldFor(series, at, m);
          if (h) held.set(m, h);
        }
        const recent = (buys.get(cik) ?? []).filter((b) => b.filedOn <= buy && b.filedOn > addDays(buy, -90));
        const insiders = recent.some((b) => insiderCluster(recent, b.filedOn as PlainDate) !== null);
        pool.push({ cik, figures: f, held, insiders, prescreen: prescreenCompany(known, buy, "SEC XBRL frames")?.result.total ?? null });
      }

      const cohorts: Record<string, readonly Candidate[]> = { everyone: pool, insiders: pool.filter((c) => c.insiders) };
      const prescreened = pool.filter((c) => c.prescreen !== null).sort((a, b) => b.prescreen!.comparedTo(a.prescreen!));
      cohorts["prescreen best 15"] = prescreened.slice(0, PICKS);
      cohorts["prescreen best tenth"] = prescreened.slice(0, Math.ceil(prescreened.length / 10));
      const counts: string[] = [];
      for (const rule of Object.keys(MISPRICED_RULES) as MispricedRule[]) {
        const ranked = rankMispriced(rule, pool);
        counts.push(`${rule} ${ranked.length}`);
        cohorts[`${rule} best 15`] = ranked.slice(0, PICKS);
        cohorts[`${rule} best 50`] = ranked.slice(0, 50);
        cohorts[`${rule} with insiders`] = ranked.slice(0, Math.ceil(ranked.length / 2)).filter((c) => c.insiders);
      }
      console.log(`${year}: ${pool.length} searched (${dropped.price} without a price, ${dropped.figures} outside size or figures, ${dropped.industry} other industries); pass: ${counts.join(", ")}`);
      for (const m of HOLDS) {
        const known = pool.flatMap((c) => c.held.get(m)?.change ?? []);
        if (known.length === 0) continue;
        const peers = known.reduce((s, x) => s.plus(x), toDecimal(0)).dividedBy(known.length);
        const from = buyAt(fund, day)!;
        const index = heldFor(fund, from, m)!.change;
        for (const [name, list] of Object.entries(cohorts)) for (const c of list) {
          const h = c.held.get(m);
          if (h) push(results, `${name}|${m}`, { ...h, year, index, peers });
        }
      }
    }
    for (const [key, list] of results) {
      for (const [part, some] of [["all", list], [`before ${CHECK_FROM}`, list.filter((r) => r.year < CHECK_FROM)], [`from ${CHECK_FROM}`, list.filter((r) => r.year >= CHECK_FROM)]] as const) {
        const s = summariseHeld(some);
        if (s) console.log(`RESULT ${key} months|${part}: ${heldLine(s)}`);
      }
    }
    expect(results.size).toBeGreaterThan(0);
  });
});
