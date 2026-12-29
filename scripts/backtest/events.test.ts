/**
 * Which events in US companies' filings came before big gains? Each event of
 * event-backtest.ts since 2012, at companies with less than US$2 billion of
 * shares held by the public, against every share of the same size bought that
 * month. Run by the "Backtest" workflow (part `events`), which downloads SEC's
 * files into EVENTS_DIR as for the signal rules; skipped otherwise. Prints
 * totals only: the log is public, so no company is ever named.
 */
import { createReadStream, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { describe, expect, it } from "vitest";
import { addDays, addMonths, plainDate, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import { dayToDate, epochDay, parseFailsLine, parseSecFrame, readInsiderOwners, readInsiderPurchases, readInsiderSubmissions } from "@/core/marketdata";
import { EVENT_CHECK_FROM, EVENT_HOLDS, EVENTS, eventChange, eventLine, isMaterialDeal, passesPart, reactionTo, summariseEvents, usual, yearChange, type EventKind, type EventResult, type Usual } from "@/core/research/event-backtest";
import { insiderCluster, type InsiderPurchaseFiling } from "@/core/research/insider-scan";
import { PriceBook, sizeBand, withoutRepeats, type SizeBand } from "@/core/research/signal-backtest";

const dir = process.env.EVENTS_DIR ?? "";
const FROM = plainDate("2012-01-01");
const TICKER_DAYS = 730;
/** A first 13D in this long is a new investor, not an update or an old hand. */
const STAKE_QUIET_DAYS = 3 * 365;
const JUMP = "0.15";
const FALL = "-0.3";
const lines = (file: string) => createInterface({ input: createReadStream(file, { encoding: "latin1" }), crlfDelay: Infinity });
const push = <T>(map: Map<string, T[]>, key: string, value: T) => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};
const lastBy = <T>(list: readonly T[] | undefined, dateOf: (t: T) => string, on: string): T | undefined => list?.filter((x) => dateOf(x) <= on).at(-1);
const pad = (cik: string) => cik.padStart(10, "0");

interface FilingList {
  readonly form: string[];
  readonly filingDate: string[];
  readonly items: string[];
}

describe.runIf(dir)("events before big gains on US history (SEC data)", () => {
  it("measures each event against shares of the same size", { timeout: 5 * 60 * 60_000 }, async () => {
    const tickers = new Map<string, { filedOn: string; symbol: string }[]>();
    const buys = new Map<string, InsiderPurchaseFiling[]>();
    for (const q of readdirSync(join(dir, "form345")).sort()) {
      const at = (table: string) => lines(join(dir, "form345", q, `${table}.tsv`));
      const [subs, owners, purchases] = [await readInsiderSubmissions(at("SUBMISSION")), await readInsiderOwners(at("REPORTINGOWNER")), await readInsiderPurchases(at("NONDERIV_TRANS"))];
      for (const s of subs) {
        if (s.symbol) push(tickers, pad(s.cik), { filedOn: s.filedOn, symbol: s.symbol });
        const bought = purchases.get(s.accession);
        const owner = owners.get(s.accession);
        if (s.form !== "4" || !bought || !owner) continue;
        push(buys, pad(s.cik), {
          accessionNumber: s.accession,
          filedOn: s.filedOn,
          form4: { owner, roles: ["director"], officerTitle: null, bought: { shares: bought.shares, value: bought.valueUsd }, sold: { shares: toDecimal(0), value: toDecimal(0) }, otherTransactions: 0, underPlan: false },
        });
      }
    }
    for (const list of tickers.values()) list.sort((a, b) => a.filedOn.localeCompare(b.filedOn));
    const symbolAt = (cik: string, on: PlainDate) => {
      const t = lastBy(tickers.get(cik), (x) => x.filedOn, on);
      return t && t.filedOn >= addDays(on, -TICKER_DAYS) ? t.symbol : null;
    };

    const floats = new Map<string, { end: string; band: SizeBand }[]>();
    for (const f of readdirSync(join(dir, "float"))) for (const r of parseSecFrame({ body: readFileSync(join(dir, "float", f), "utf8") }).rows) if (r.value.gt(0)) push(floats, pad(r.cik), { end: r.end, band: sizeBand(r.value) });
    for (const list of floats.values()) list.sort((a, b) => a.end.localeCompare(b.end));
    const sizeAt = (cik: string, on: PlainDate) => {
      const f = lastBy(floats.get(cik), (x) => x.end, on);
      return f && f.end >= addDays(on, -TICKER_DAYS) ? f.band : null;
    };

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
    const index = book.find("SPY", epochDay("2015-01-02"));
    if (!index) throw new Error("No prices for the index fund.");
    const to = addDays(plainDate(dayToDate(lastDay)), -375);
    console.log(`Prices to ${dayToDate(lastDay)}; events ${FROM} to ${to}`);

    // Every company with a ticker, a price and a size under US$2 billion, bought at the start of each month.
    const usuals = new Map<string, Usual>();
    for (let month = FROM; month <= to; month = addMonths(month, 1)) {
      const day = epochDay(month) - 1;
      const changes = new Map<string, Decimal[]>();
      for (const cik of tickers.keys()) {
        const symbol = symbolAt(cik, month);
        const band = symbol ? sizeAt(cik, month) : null;
        const series = symbol && band && band !== "large" ? book.find(symbol, day) : null;
        if (!series) continue;
        for (const hold of EVENT_HOLDS) {
          if (day + hold * 31 + 5 > lastDay) continue;
          const r = eventChange(series, index, day, hold);
          if (r) push(changes, `${band}|${hold}`, r.change);
        }
      }
      for (const [key, list] of changes) usuals.set(`${month.slice(0, 7)}|${key}`, usual(list)!);
    }
    console.log(`${usuals.size} month, size and holding groups to compare with`);

    const events: { kind: EventKind; company: string; symbol: string; band: SizeBand; day: number }[] = [];
    const add = (kind: EventKind, cik: string, on: PlainDate, symbol: string, band: SizeBand) => events.push({ kind, company: `${kind}|${cik}`, symbol, band, day: epochDay(on) });
    const small = (cik: string, on: PlainDate) => {
      if (on < FROM || on > to) return null;
      const symbol = symbolAt(cik, on);
      const band = symbol ? sizeAt(cik, on) : null;
      return symbol && band && band !== "large" ? { symbol, band } : null;
    };

    for (const [cik, filings] of buys) {
      const sorted = [...filings].sort((a, b) => a.filedOn.localeCompare(b.filedOn));
      for (const on of new Set(sorted.map((f) => f.filedOn))) {
        const s = small(cik, on);
        if (!s || !insiderCluster(sorted, on)) continue;
        const series = book.find(s.symbol, epochDay(on));
        if (series && yearChange(series, epochDay(on))?.lessThanOrEqualTo(FALL)) add("insiders_after_fall", cik, on, s.symbol, s.band);
      }
    }

    const folder = join(dir, "submissions");
    let spinNoSize = 0;
    for (const cik of tickers.keys()) {
      const main = join(folder, `CIK${cik}.json`);
      if (!existsSync(main)) continue;
      const json = JSON.parse(readFileSync(main, "utf8")) as { filings: { recent: FilingList; files?: { name: string }[] } };
      const all = [json.filings.recent, ...(json.filings.files ?? []).flatMap((f) => (existsSync(join(folder, f.name)) ? [JSON.parse(readFileSync(join(folder, f.name), "utf8")) as FilingList] : []))]
        .flatMap((l) => l.form.map((form, i) => ({ form, on: plainDate(l.filingDate[i]!), items: (l.items[i] ?? "").split(",") })))
        .sort((a, b) => a.on.localeCompare(b.on));
      let lastStake: string | null = null;
      for (const f of all) {
        if (["SC 13D", "SCHEDULE 13D"].includes(f.form)) {
          const s = lastStake === null || lastStake < addDays(f.on, -STAKE_QUIET_DAYS) ? small(cik, f.on) : null;
          if (s) add("new_stake", cik, f.on, s.symbol, s.band);
          lastStake = f.on;
        } else if (f.form === "8-K") {
          const deal = isMaterialDeal(f.items);
          const result = f.items.includes("2.02");
          const s = deal || result ? small(cik, f.on) : null;
          if (!s) continue;
          if (deal) add("material_deal", cik, f.on, s.symbol, s.band);
          const series = result ? book.find(s.symbol, epochDay(f.on)) : null;
          const jump = series ? reactionTo(series, epochDay(f.on)) : null;
          // The jump is known a week later at the latest, so the share is bought after that.
          if (jump?.greaterThanOrEqualTo(JUMP)) add("strong_result", cik, addDays(f.on, 7), s.symbol, s.band);
          if (jump?.lessThanOrEqualTo(`-${JUMP}`)) add("weak_result", cik, addDays(f.on, 7), s.symbol, s.band);
        }
      }
      const form10 = all.find((f) => f.form === "10-12B" && f.on >= FROM);
      const first = form10 && tickers.get(cik)!.find((t) => t.filedOn >= form10.on);
      const series = first ? book.find(first.symbol, epochDay(first.filedOn) + 30) : null;
      if (form10 && first && series && series.days[0]! >= epochDay(form10.on) && series.days[0]! <= epochDay(form10.on) + 365) {
        const buy = plainDate(dayToDate(series.days[0]! + 30));
        // A new company has no annual report yet, so its size is the first one it gave.
        const band = floats.get(cik)?.find((x) => x.end >= form10.on)?.band ?? null;
        if (band === null) spinNoSize += 1;
        else if (band !== "large" && buy <= to) add("spin_off", cik, buy, first.symbol, band);
      }
    }
    console.log(`${events.length} events; ${spinNoSize} new companies left out because they never gave a size`);

    const kept = withoutRepeats(events);
    for (const kind of Object.keys(EVENTS) as EventKind[]) {
      const mine = kept.filter((e) => e.company.startsWith(`${kind}|`));
      const parts: boolean[] = [];
      for (const hold of EVENT_HOLDS) {
        const results = mine.flatMap((e): (EventResult & { year: number })[] => {
          if (e.day + hold * 31 + 5 > lastDay) return [];
          const series = book.find(e.symbol, e.day);
          const compare = usuals.get(`${dayToDate(e.day).slice(0, 7)}|${e.band}|${hold}`);
          const r = series ? eventChange(series, index, e.day, hold) : null;
          return r && compare ? [{ ...r, usual: compare, year: Number(dayToDate(e.day).slice(0, 4)) }] : [];
        });
        for (const [part, some] of [[`before ${EVENT_CHECK_FROM}`, results.filter((r) => r.year < EVENT_CHECK_FROM)], [`from ${EVENT_CHECK_FROM}`, results.filter((r) => r.year >= EVENT_CHECK_FROM)]] as const) {
          const s = summariseEvents(some);
          parts.push(passesPart(s));
          console.log(`RESULT ${kind}|${hold} months|${part}: ${s ? eventLine(s) : "none"}`);
        }
      }
      console.log(`VERDICT ${kind}: ${parts.every(Boolean) ? "PASS" : "no"} (${mine.length} events)`);
    }
    expect(kept.length).toBeGreaterThan(0);
  });
});
