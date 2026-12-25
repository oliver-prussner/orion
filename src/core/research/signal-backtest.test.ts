import { describe, expect, it } from "vitest";
import { toDecimal } from "@/core/finance";
import { epochDay } from "@/core/marketdata";
import { averageShare, clusteredError, excessReturn, PriceBook, quantile, sizeBand, summariseBacktest, withoutRepeats } from "./signal-backtest";

const book = (rows: [cusip: string, symbol: string, date: string, dollars: number][]) => {
  const b = new PriceBook(new Set(["AAA", "BBB", "SPY"]));
  for (const [cusip, symbol, date, dollars] of rows) b.add({ cusip, symbol, day: epochDay(date), price: Math.round(dollars * 10_000) });
  b.build();
  return b;
};
const spy: [string, string, string, number][] = [
  ["S", "SPY", "2015-01-05", 200],
  ["S", "SPY", "2015-01-06", 200],
  ["S", "SPY", "2015-02-06", 210],
  ["S", "SPY", "2015-04-06", 220],
  ["S", "SPY", "2015-07-06", 220],
  ["S", "SPY", "2016-01-06", 220],
];
const on = epochDay("2015-01-05");
const excess = (b: PriceBook, months: 1 | 3 | 6 | 12, symbol = "AAA") => {
  const r = excessReturn(b.find(symbol, on)!, b.find("SPY", on)!, on, months);
  return r.status === "done" ? [r.excess.toFixed(4), r.ended] : r.status;
};

describe("excessReturn", () => {
  it("starts at the first close after the news and takes off the index fund (hand-worked)", () => {
    // Bought at 10 on the 6th, not at 8 on the day of the news: +20% against +5%.
    const b = book([...spy, ["A", "AAA", "2015-01-05", 8], ["A", "AAA", "2015-01-06", 10], ["A", "AAA", "2015-02-05", 12], ["A", "AAA", "2016-01-06", 5]]);
    expect(excess(b, 1)).toEqual(["0.1500", false]);
    // Nothing near 6 April: not guessed.
    expect(excess(b, 3)).toBe("no_price");
    // -50% against +10%.
    expect(excess(b, 12)).toEqual(["-0.6000", false]);
  });

  it("keeps the last price of a share that stopped being priced, and says so", () => {
    const b = book([...spy, ["A", "AAA", "2015-01-06", 10], ["A", "AAA", "2015-01-20", 2]]);
    expect(excess(b, 12)).toEqual(["-0.9000", true]);
  });

  it("takes out a split and a reverse split under a new CUSIP", () => {
    const split = book([...spy, ["A", "AAA", "2015-01-06", 100], ["A", "AAA", "2015-01-07", 50.5], ["A", "AAA", "2015-02-06", 50.5]]);
    expect([split.splits, excess(split, 1)]).toEqual([1, ["-0.0500", false]]);
    // 1-for-10: 1.50 becomes 14 under a new CUSIP, then falls to 7.
    const reverse = book([...spy, ["A", "AAA", "2015-01-06", 1.5], ["A", "AAA", "2015-01-12", 1.5], ["B", "AAA", "2015-01-13", 14], ["B", "AAA", "2015-02-06", 7]]);
    expect([reverse.links, reverse.size, excess(reverse, 1)]).toEqual([1, 3, ["-0.5500", false]]);
  });

  it("believes a cheap share that halves, and leaves out a one-day wrong price", () => {
    const fell = book([...spy, ["A", "AAA", "2015-01-06", 10], ["A", "AAA", "2015-01-07", 5], ["A", "AAA", "2015-02-06", 5]]);
    expect(excess(fell, 1)).toEqual(["-0.5500", false]);
    const glitch = book([...spy, ["A", "AAA", "2015-01-06", 10], ["A", "AAA", "2015-02-04", 10], ["A", "AAA", "2015-02-05", 100], ["A", "AAA", "2015-02-09", 10]]);
    expect([glitch.glitches, excess(glitch, 1)]).toEqual([1, ["-0.0500", false]]);
  });

  it("leaves out shares under a dollar", () => {
    expect(excess(book([...spy, ["A", "AAA", "2015-01-06", 0.9], ["A", "AAA", "2015-02-06", 2]]), 1)).toBe("no_price");
  });
});

describe("summaries", () => {
  it("counts one company once in 90 days", () => {
    expect(withoutRepeats([{ company: "a", day: 95 }, { company: "a", day: 0 }, { company: "a", day: 89 }, { company: "b", day: 1 }]).map((e) => `${e.company}${e.day}`)).toEqual(["a0", "b1", "a95"]);
  });

  it("finds quantiles and an error grouped by year (hand-worked)", () => {
    const xs = ["1", "2", "3", "5"].map(toDecimal);
    expect([quantile(xs, "0.5").toString(), quantile(xs, "0.1").toString()]).toEqual(["2.5", "1.3"]);
    // Mean 2; group sums of differences -1 and +1: sqrt((1 + 1) x 2 / 1) / 4 = 0.5.
    const rows = [["1", "x"], ["2", "x"], ["2", "y"], ["3", "y"]].map(([v, group]) => ({ value: toDecimal(v!), group: group! }));
    expect(clusteredError(rows)!.toString()).toBe("0.5");
    expect(clusteredError(rows.slice(0, 2))).toBeNull();
  });

  it("puts a company in a size band", () => {
    expect(["299999999", "300000000", "1999999999", "2000000000"].map((v) => sizeBand(toDecimal(v)))).toEqual(["small", "medium", "medium", "large"]);
  });

  it("sets a rule beside the average share", () => {
    // From 2 January's close onwards both shares are bought on the 6th: +20% and 0% against +5%.
    const b = book([["S", "SPY", "2015-01-02", 200], ...spy.slice(1), ["A", "AAA", "2015-01-02", 10], ["A", "AAA", "2015-01-06", 10], ["A", "AAA", "2015-02-06", 12], ["B", "BBB", "2015-01-02", 10], ["B", "BBB", "2015-01-06", 10], ["B", "BBB", "2015-02-06", 10]]);
    const index = b.find("SPY", on)!;
    const average = averageShare(index, "2015-01", [{ series: b.find("AAA", on)!, size: "small" }, { series: b.find("BBB", on)!, size: null }]);
    expect([average.get("2015-01|1|all")!.count, average.get("2015-01|1|all")!.mean.toFixed(4), average.get("2015-01|1|small")!.mean.toFixed(4)]).toEqual([2, "0.0500", "0.1500"]);
    const [month] = summariseBacktest([{ company: "1", symbol: "AAA", size: null, day: on }, { company: "2", symbol: "ZZZ", size: null, day: on }], b, index, average);
    expect(month).toMatchObject({ months: 1, measured: 1, noPrice: 1, ended: 0 });
    expect([month!.mean.toFixed(4), month!.beat.toString(), month!.meanOverAverageShare!.toFixed(4)]).toEqual(["0.1500", "1", "0.1000"]);
  });
});
