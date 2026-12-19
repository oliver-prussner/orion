import { describe, expect, it } from "vitest";
import { averageCorrelation, closeReturns, correlation, correlationPairs, CorrelationError, movesTogetherGroups, type CorrelationPair } from "./correlation";
import type { PlainDate } from "./dates";
import { toDecimal as d } from "./decimal";

const dates = ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08", "2026-01-09"] as PlainDate[];
const series = (closes: string[]) => closes.map((c, i) => ({ date: dates[i]!, close: d(c) }));

// Made-up closes. x returns: +10%, 0, -10%, 0. y returns: +10%, +10%, -10%, -10%.
const x = series(["100", "110", "110", "99", "99"]);
const y = series(["100", "110", "121", "108.9", "98.01"]);
// z mirrors x: -10%, 0, +10%, 0.
const z = series(["100", "90", "90", "99", "99"]);

describe("closeReturns", () => {
  it("gives each day's return from the previous close", () => {
    expect([...closeReturns(x).values()].map((r) => r.toString())).toEqual(["0.1", "0", "-0.1", "0"]);
    expect(() => closeReturns([x[1]!, x[0]!])).toThrow(CorrelationError);
  });
});

describe("correlation (golden)", () => {
  it("matches the hand-worked Pearson value", () => {
    // Means are 0. sxy = 0.01 + 0.01 = 0.02, sxx = 0.02, syy = 0.04; r = 0.02 / sqrt(0.0008) = 1 / sqrt(2).
    const r = correlation(closeReturns(x), closeReturns(y), 4)!;
    expect(r.value.toFixed(6)).toBe("0.707107");
    expect(r.shared).toBe(4);
    expect(correlation(closeReturns(x), closeReturns(z), 4)!.value.toString()).toBe("-1");
  });

  it("needs enough shared days and some movement", () => {
    expect(correlation(closeReturns(x), closeReturns(y), 5)).toBeNull();
    const flat = series(["5", "5", "5", "5", "5"]);
    expect(correlation(closeReturns(x), closeReturns(flat), 4)).toBeNull();
  });
});

describe("correlationPairs and groups", () => {
  it("lists every pair highest first and groups chains above the threshold", () => {
    const pairs = correlationPairs(new Map([["x", x], ["y", y], ["z", z]]), 4);
    expect(pairs.map((p) => `${p.a}-${p.b}`)).toEqual(["x-y", "y-z", "x-z"]);
    expect(movesTogetherGroups(pairs)).toEqual([]);
    expect(movesTogetherGroups(pairs, d("0.7"))).toEqual([["x", "y"]]);
    expect(averageCorrelation(pairs)!.toFixed(4)).toBe(d("0.707107").plus(d("-0.707107")).plus(-1).div(3).toFixed(4));
    expect(averageCorrelation([])).toBeNull();
  });

  it("joins a chain of pairs into one group", () => {
    const p = (a: string, b: string, v: string): CorrelationPair => ({ a, b, value: d(v), shared: 100 });
    expect(movesTogetherGroups([p("a", "b", "0.9"), p("b", "c", "0.85"), p("d", "e", "0.8"), p("a", "d", "0.5")])).toEqual([
      ["a", "b", "c"],
      ["d", "e"],
    ]);
  });
});
