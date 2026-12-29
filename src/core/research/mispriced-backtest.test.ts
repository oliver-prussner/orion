import { describe, expect, it } from "vitest";
import { toDecimal } from "@/core/finance";
import { epochDay } from "@/core/marketdata";
import { buyAt, heldFor, splitsSince, summariseHeld, type HeldResult } from "./mispriced-backtest";
import type { PriceSeries } from "./signal-backtest";

const series = (rows: [string, number][], breaks: PriceSeries["breaks"] = []): PriceSeries => ({ days: rows.map(([d]) => epochDay(d)), prices: rows.map(([, p]) => p * 10_000), breaks });

describe("holding a share", () => {
  it("measures from the first price after the buy date", () => {
    const s = series([["2015-06-30", 8], ["2015-07-03", 10], ["2016-07-01", 25], ["2017-07-03", 4]]);
    const at = buyAt(s, epochDay("2015-07-01"))!;
    expect(at).toBe(1);
    expect(heldFor(s, at, 12)!.change.toString()).toBe("1.5");
    expect(heldFor(s, at, 24)!).toEqual({ change: toDecimal("-0.6"), ended: false });
  });

  it("keeps the last price of a share that stopped, and gives nothing for a gap", () => {
    const s = series([["2015-07-01", 10], ["2015-09-01", 1], ["2018-01-02", 3]]);
    expect(heldFor(s, 0, 12)).toBeNull();
    expect(heldFor(s, 0, 36)!).toEqual({ change: toDecimal("-0.7"), ended: true });
    expect(buyAt(series([["2015-07-01", 0.5]]), epochDay("2015-07-01"))).toBeNull();
  });

  it("takes splits after the year end out of the price", () => {
    const s = series([["2014-12-31", 100], ["2015-03-02", 50], ["2015-07-01", 60]], [{ at: 1, multiplier: toDecimal(2) }]);
    expect(splitsSince(s, epochDay("2014-12-31"), 2).toString()).toBe("2");
    expect(splitsSince(s, epochDay("2015-03-31"), 2).toString()).toBe("1");
  });
});

describe("summariseHeld", () => {
  it("counts the big gains and the big losses (hand-worked)", () => {
    const r = (year: number, change: string, peers = "0.1"): HeldResult => ({ year, change: toDecimal(change), ended: false, index: toDecimal("0.2"), peers: toDecimal(peers) });
    const s = summariseHeld([r(2012, "5"), r(2012, "-0.5"), r(2013, "0"), r(2013, "0.1")])!;
    expect([s.mean, s.cappedMean, s.median, s.doubled, s.halved].map(String)).toEqual(["1.15", "0.65", "0.05", "0.25", "0.25"]);
    expect([s.years, s.yearsOverPeers, s.yearsOverIndex]).toEqual([2, 1, 1]);
    expect(summariseHeld([])).toBeNull();
  });
});
