import { describe, expect, it } from "vitest";
import { plainDate } from "./dates";
import { toDecimal } from "./decimal";
import type { PickPriceFacts } from "./pick-track-record";
import { boundedVolatility, cautiousAverage, learnedEffect, normalCdf, outlookEstimates, outlookResult, signalTrackRecord, type RecordedOutlook } from "./signal-outlook";

const effect = { 1: "0.02", 3: "0.02", 6: "0.02", 12: "0.05" };

describe("normalCdf", () => {
  it("matches the standard normal table", () => {
    expect(normalCdf(0).toFixed(4)).toBe("0.5000");
    expect(normalCdf("1").toFixed(4)).toBe("0.8413");
    expect(normalCdf("-1.96").toFixed(4)).toBe("0.0250");
    expect(normalCdf("9").toString()).toBe("1");
    expect(normalCdf("-9").toString()).toBe("0");
  });
});

describe("outlookEstimates", () => {
  it("cuts the published effect and spreads it by the share's volatility (hand-worked)", () => {
    // 12 months, 40% a year: centre 0.05 x 0.42 = 0.021; half range 0.021 -/+ 0.40 x 0.67449 = -0.2488 / 0.2908.
    const year = outlookEstimates(effect, "0.40").find((e) => e.months === 12)!;
    expect([year.expected, year.low50, year.high50].map(String)).toEqual(["0.021", "-0.2488", "0.2908"]);
    // 80%: 0.40 x 1.281552 = 0.51262. Chance of beating: normal(0.0525) = 0.5209.
    expect([year.low80, year.high80, year.beatProbability].map(String)).toEqual(["-0.4916", "0.5336", "0.5209"]);
    // 3 months: spread 0.40 x sqrt(0.25) = 0.20.
    const quarter = outlookEstimates(effect, "0.40").find((e) => e.months === 3)!;
    expect([quarter.low50, quarter.high50].map(String)).toEqual(["-0.1265", "0.1433"]);
  });

  it("is an even bet when no study supports the signal, and never falls below a total loss", () => {
    const year = outlookEstimates(null, "1.50").find((e) => e.months === 12)!;
    expect(year.expected.toString()).toBe("0");
    expect(year.beatProbability.toFixed(4)).toBe("0.5000");
    expect(year.low50.toString()).toBe("-1");
    expect(() => outlookEstimates(null, "0")).toThrow(/above zero/);
  });

  it("holds measured volatility inside its bounds", () => {
    expect(boundedVolatility(toDecimal("9")).toString()).toBe("1.5");
    expect(boundedVolatility(toDecimal("0.01")).toString()).toBe("0.15");
  });
});

describe("learnedEffect", () => {
  it("ignores fewer than ten results, then weighs Orion's own average in", () => {
    expect(learnedEffect("0.05", { measured: 9, averageExcess: toDecimal("-0.5") }).toString()).toBe("0.021");
    // 10 results averaging -6%: (0.021 x 20 - 0.06 x 10) / 30 = -0.006.
    expect(learnedEffect("0.05", { measured: 10, averageExcess: toDecimal("-0.06") }).toString()).toBe("-0.006");
    expect(learnedEffect("0", undefined).toString()).toBe("0");
  });
});

describe("cautiousAverage", () => {
  it("moves a tested average one error towards zero, never past it", () => {
    expect(["-0.18", "0.05", "0.01"].map((m) => cautiousAverage(m, "0.03").toString())).toEqual(["-0.15", "0.02", "0"]);
  });

  it("is used whole, not cut like a published effect", () => {
    const year = outlookEstimates(effect, "0.40", new Map(), "1").find((e) => e.months === 12)!;
    expect(year.expected.toString()).toBe("0.05");
  });
});

describe("grading", () => {
  const outlook = (over: Partial<RecordedOutlook> = {}): RecordedOutlook => ({
    id: "o1",
    securityId: "s",
    code: "SIG",
    kind: "director_buying",
    direction: "opportunity",
    madeOn: plainDate("2026-01-05"),
    benchmarkSecurityId: "b",
    estimates: outlookEstimates(effect, "0.40"),
    ...over,
  });
  const close = (date: string, value: string) => ({ date: plainDate(date), close: toDecimal(value), currency: "AUD" });
  const facts: PickPriceFacts = {
    closes: new Map([
      // The jump on the day of the estimate is not credited: entry is the next close.
      ["s", [close("2026-01-05", "5"), close("2026-01-06", "10"), close("2026-02-06", "11")]],
      ["b", [close("2026-01-06", "100"), close("2026-02-06", "103")]],
    ]),
    splits: new Map(),
    dividends: new Map(),
    read: new Map(),
  };

  it("measures from the first close after the estimate, against the index", () => {
    const o = outlook();
    const r = outlookResult(o, o.estimates[0]!, plainDate("2026-02-10"), facts);
    // +10% against +3%: 7 points over.
    expect(r).toMatchObject({ status: "done", beat: true, inHalfRange: true });
    expect(r.status === "done" && r.excess.toString()).toBe("0.07");
    expect(outlookResult(o, o.estimates[1]!, plainDate("2026-02-10"), facts).status).toBe("pending");
  });

  it("never guesses a missing price", () => {
    const o = outlook({ securityId: "unknown" });
    expect(outlookResult(o, o.estimates[0]!, plainDate("2026-01-20"), facts).status).toBe("pending");
    expect(outlookResult(o, o.estimates[0]!, plainDate("2026-02-10"), facts).status).toBe("no_price");
  });

  it("counts a warning right when the share lagged", () => {
    const month = (rows: RecordedOutlook[]) => signalTrackRecord(rows, plainDate("2026-02-10"), facts).filter((r) => r.months === 1);
    expect(month([outlook(), outlook({ id: "o2", direction: "warning" })])).toMatchObject([
      { direction: "opportunity", measured: 1, right: 1, inHalfRange: 1 },
      { direction: "warning", measured: 1, right: 0 },
    ]);
  });
});
