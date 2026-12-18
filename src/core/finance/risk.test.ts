import { describe, expect, it } from "vitest";
import { plainDate } from "./dates";
import { toDecimal } from "./decimal";
import { dailyReturns } from "./returns";
import { beta, growthIndex, maxDrawdown, riskSummary, RiskError, trackingError, tradingDaySeries, volatility } from "./risk";

const day = plainDate;
const d = toDecimal;

// Hand-worked expected values; see the comment on each test.
const r = (date: string, value: string) => ({ date: plainDate(date), value: toDecimal(value) });
const series = (...values: string[]) => values.map((value, i) => r(`2025-01-${String(i + 2).padStart(2, "0")}`, value));

describe("dailyReturns", () => {
  it("treats a flow as arriving at the close and skips days that start from zero", () => {
    // 0 → 100 (first buy, skipped); 100 → 110 = +10%; 110 → 160 with 50 added: (160 - 50) / 110 - 1 = 0.
    const v = (date: string, value: string) => ({ date: plainDate(date), value: toDecimal(value) });
    const out = dailyReturns(
      [v("2025-01-01", "0"), v("2025-01-02", "100"), v("2025-01-03", "110"), v("2025-01-04", "160")],
      [{ date: plainDate("2025-01-02"), amount: toDecimal("100") }, { date: plainDate("2025-01-04"), amount: toDecimal("50") }],
    );
    expect(out.map((x) => [x.date, x.value.toFixed(10)])).toEqual([
      ["2025-01-03", "0.1000000000"],
      ["2025-01-04", "0.0000000000"],
    ]);
  });
});

describe("volatility", () => {
  it("annualises the sample standard deviation (hand-worked)", () => {
    // Returns 1%, -2%, 3%, 0%: mean 0.5%; squared deviations 0.000025 + 0.000625 + 0.000625 + 0.000025 = 0.0013.
    // Sample variance 0.0013 / 3; x 252 = 0.1092; sqrt = 0.33045...
    const vol = volatility(series("0.01", "-0.02", "0.03", "0"), 252);
    expect(vol.pow(2).toFixed(20)).toBe("0.10920000000000000000");
    expect(vol.toFixed(4)).toBe("0.3305");
  });

  it("is zero for a constant return and needs two returns", () => {
    expect(volatility(series("0.01", "0.01", "0.01"), 252).toFixed(10)).toBe("0.0000000000");
    expect(() => volatility(series("0.01"), 252)).toThrow(RiskError);
    expect(() => volatility(series("0.01", "0.02"), 0)).toThrow(/Periods per year/);
  });
});

describe("growthIndex and maxDrawdown", () => {
  it("finds the largest fall, its dates and the recovery (hand-worked)", () => {
    // Returns +10%, -20%, +5%, +20%: index 1 → 1.1 → 0.88 → 0.924 → 1.1088.
    // Worst fall 1.1 → 0.88 = -20%; back above 1.1 on the last day.
    const index = growthIndex(plainDate("2025-01-01"), series("0.10", "-0.20", "0.05", "0.20"));
    expect(index.map((p) => p.value.toFixed(4))).toEqual(["1.0000", "1.1000", "0.8800", "0.9240", "1.1088"]);
    const dd = maxDrawdown(index);
    expect(dd.depth.toFixed(10)).toBe("-0.2000000000");
    expect([dd.peakDate, dd.troughDate, dd.recoveryDate]).toEqual(["2025-01-02", "2025-01-03", "2025-01-05"]);
  });

  it("reports no recovery yet, and the deeper of two falls", () => {
    // 1 → 0.8 (-20%) → 1.0 (recovered) → 1.2 → 0.84 (-30% from 1.2), not recovered.
    const index = growthIndex(plainDate("2025-01-01"), series("-0.2", "0.25", "0.2", "-0.3"));
    const dd = maxDrawdown(index);
    expect(dd.depth.toFixed(10)).toBe("-0.3000000000");
    expect([dd.peakDate, dd.troughDate, dd.recoveryDate]).toEqual(["2025-01-04", "2025-01-05", null]);
  });

  it("is zero when the series never falls, and rejects bad input", () => {
    const dd = maxDrawdown(growthIndex(plainDate("2025-01-01"), series("0.01", "0.02")));
    expect(dd.depth.isZero()).toBe(true);
    expect(() => maxDrawdown([])).toThrow(RiskError);
    expect(() => growthIndex(plainDate("2025-01-05"), series("0.01"))).toThrow(/date order/);
    expect(() => maxDrawdown(growthIndex(plainDate("2025-01-01"), series("-1")))).toThrow(/above zero/);
  });
});

describe("beta and trackingError", () => {
  const portfolio = series("0.01", "0.02", "-0.01", "0.03");
  const benchmark = series("0.005", "0.015", "-0.01", "0.01");

  it("beta = covariance / benchmark variance (hand-worked)", () => {
    // Means 0.0125 and 0.005. Sum of cross deviations 0.0005; sum of squared benchmark deviations 0.00035.
    // Beta = 0.0005 / 0.00035 = 10/7.
    expect(beta(portfolio, benchmark).toFixed(12)).toBe("1.428571428571");
  });

  it("tracking error annualises the spread of the differences (hand-worked)", () => {
    // Differences 0.005, 0.005, 0, 0.02: mean 0.0075, squared deviations sum 0.000225; / 3 x 252 = 0.0189.
    const te = trackingError(portfolio, benchmark, 252);
    expect(te.pow(2).toFixed(20)).toBe("0.01890000000000000000");
    expect(te.toFixed(4)).toBe("0.1375");
  });

  it("uses only dates both series have, and refuses a flat benchmark", () => {
    const extra = [...portfolio, r("2025-02-01", "0.5")];
    expect(beta(extra, benchmark).toFixed(12)).toBe("1.428571428571");
    expect(() => beta(portfolio, series("0.01", "0.01", "0.01", "0.01"))).toThrow(/did not move/);
    expect(() => beta(portfolio.slice(0, 1), benchmark)).toThrow(/at least two dates/);
  });
});

describe("riskSummary on a calendar-day series (D2, #113)", () => {
  // Fri 3 Jan 2025 100; Sat 100; Sun 150 after a 50 deposit; Mon 165; Tue 148.50.
  // Trading days: Fri, Mon, Tue, with the Sunday deposit moved to Monday.
  // Returns: Mon (165 - 50) / 100 - 1 = 0.15; Tue 148.5 / 165 - 1 = -0.10.
  // Mean 0.025, sample variance (0.125^2 x 2) / 1 = 0.03125; x 252 = 7.875; sqrt = 2.806243.
  // Growth index 1, 1.15, 1.035: drawdown 1.035 / 1.15 - 1 = -0.10 from Mon to Tue.
  const values = [
    { date: day("2025-01-03"), value: d(100) },
    { date: day("2025-01-04"), value: d(100) },
    { date: day("2025-01-05"), value: d(150) },
    { date: day("2025-01-06"), value: d(165) },
    { date: day("2025-01-07"), value: d("148.5") },
  ];
  const flows = [{ date: day("2025-01-05"), amount: d(50) }];

  it("drops weekends and moves their flows to the next trading day", () => {
    const series = tradingDaySeries(values, flows);
    expect(series.valuations.map((v) => v.date)).toEqual(["2025-01-03", "2025-01-06", "2025-01-07"]);
    expect(series.flows.map((f) => [f.date, f.amount.toString()])).toEqual([["2025-01-06", "50"]]);
  });

  it("works out volatility and drawdown (hand-worked)", () => {
    const r = riskSummary(values, flows, { minReturns: 2 })!;
    expect(r.returns).toBe(2);
    expect(r.volatility.toFixed(6)).toBe("2.806243");
    expect([r.maxDrawdown.depth.toFixed(6), r.maxDrawdown.peakDate, r.maxDrawdown.troughDate, r.maxDrawdown.recoveryDate]).toEqual([
      "-0.100000",
      "2025-01-06",
      "2025-01-07",
      null,
    ]);
  });

  it("adds beta and tracking error against benchmark closes on shared days (hand-worked)", () => {
    // Benchmark closes Fri 200, Mon 220, Tue 209: returns +0.10, -0.05.
    // Portfolio +0.15, -0.10. Means: p 0.025, b 0.025. Deviations p ±0.125, b ±0.075.
    // Beta = (0.125 x 0.075 x 2) / (0.075^2 x 2) = 0.125 / 0.075 = 1.666667.
    // Differences 0.05, -0.05: sample variance 0.005; x 252 = 1.26; sqrt = 1.122497.
    const closes = [
      { date: day("2025-01-03"), value: d(200) },
      { date: day("2025-01-06"), value: d(220) },
      { date: day("2025-01-07"), value: d(209) },
    ];
    const rel = riskSummary(values, flows, { minReturns: 2, benchmarkCloses: closes })!.relative!;
    expect([rel.days, rel.beta.toFixed(6), rel.trackingError.toFixed(6)]).toEqual([2, "1.666667", "1.122497"]);
    // A benchmark missing Tuesday leaves one shared day: not enough.
    expect(riskSummary(values, flows, { minReturns: 2, benchmarkCloses: closes.slice(0, 2) })!.relative).toBeNull();
  });

  it("returns null below the minimum number of returns", () => {
    expect(riskSummary(values, flows)).toBeNull();
  });
});
