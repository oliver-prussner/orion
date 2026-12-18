import { describe, expect, it } from "vitest";
import { currency } from "./currency";
import { toDecimal } from "./decimal";
import { compareForecasts, summariseAccuracy, type ForecastPoint, type OutcomePoint } from "./forecast-accuracy";

const AUD = currency("AUD");
const f = (fiscalPeriod: string, metric: string, bear: string, base: string, bull: string): ForecastPoint[] =>
  (["bear", "base", "bull"] as const).map((scenario, i) => ({ fiscalPeriod, metric, scenario, value: toDecimal([bear, base, bull][i]!) }));
const o = (fiscalPeriod: string, metric: string, value: string, cur = AUD): OutcomePoint => ({ fiscalPeriod, metric, value: toDecimal(value), currency: cur });

describe("compareForecasts", () => {
  it("works out the error against the base case and whether the actual fell in the range", () => {
    const [rev] = compareForecasts(f("FY2027", "revenue", "100", "110", "120"), [o("FY2027", "revenue", "104.5")], AUD);
    // 104.5 - 110 = -5.5; -5.5 / 104.5 = -0.052631578947...
    expect(rev!.error!.toString()).toBe("-5.5");
    expect(rev!.percentError!.toFixed(6)).toBe("-0.052632");
    expect(rev!).toMatchObject({ withinRange: true, reason: null });
    expect(rev!.low!.toString()).toBe("100");
    expect(rev!.high!.toString()).toBe("120");
  });

  it("uses the lowest and highest scenario even when bear is not the lowest", () => {
    const [ebit] = compareForecasts(f("FY2027", "ebit", "30", "20", "25"), [o("FY2027", "ebit", "19")], AUD);
    expect(ebit!.withinRange).toBe(false);
    expect(ebit!.low!.toString()).toBe("20");
  });

  it("says why a pair cannot be compared instead of guessing", () => {
    const out = compareForecasts([...f("FY2027", "revenue", "1", "2", "3"), ...f("FY2028", "revenue", "1", "2", "3"), ...f("FY2029", "revenue", "1", "2", "3")], [o("FY2027", "revenue", "2", currency("USD")), o("FY2028", "revenue", "0")], AUD);
    expect(out.map((c) => c.reason)).toEqual(["Reported in USD, forecast in AUD.", null, "Not reported yet."]);
    expect(out[1]!.percentError).toBeNull();
    expect(out[1]!.withinRange).toBe(false);
  });

  it("refuses duplicate inputs", () => {
    expect(() => compareForecasts(f("FY2027", "revenue", "1", "2", "3"), [o("FY2027", "revenue", "2"), o("FY2027", "revenue", "3")], AUD)).toThrow(/Two reported figures/);
    expect(() => compareForecasts([...f("FY2027", "revenue", "1", "2", "3"), ...f("FY2027", "revenue", "1", "2", "3")], [], AUD)).toThrow(/Two bear forecasts/);
  });
});

describe("summariseAccuracy", () => {
  it("gives hit rate, mean absolute percentage error and bias over compared pairs only", () => {
    const comparisons = compareForecasts(
      [...f("FY2027", "revenue", "90", "100", "110"), ...f("FY2027", "ebit", "18", "20", "22"), ...f("FY2028", "revenue", "1", "2", "3")],
      // revenue: (120 - 100) / 120 = 0.1666...; ebit: (16 - 20) / 16 = -0.25
      [o("FY2027", "revenue", "120"), o("FY2027", "ebit", "16")],
      AUD,
    );
    const s = summariseAccuracy(comparisons);
    expect(s).toMatchObject({ compared: 2, notComparable: 1 });
    expect(s.hitRate!.toString()).toBe("0");
    // (0.166667 + 0.25) / 2 = 0.208333
    expect(s.meanAbsolutePercentError!.toFixed(6)).toBe("0.208333");
    // (0.166667 - 0.25) / 2 = -0.041667: forecasts a little high on average
    expect(s.bias!.toFixed(6)).toBe("-0.041667");
  });

  it("has nothing to say with nothing compared", () => {
    expect(summariseAccuracy([])).toEqual({ compared: 0, notComparable: 0, hitRate: null, meanAbsolutePercentError: null, bias: null });
  });
});
