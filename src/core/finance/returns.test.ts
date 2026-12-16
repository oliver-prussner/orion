import { describe, expect, it } from "vitest";
import { plainDate } from "./dates";
import { toDecimal } from "./decimal";
import { annualise, ReturnError, timeWeightedReturn, xirr } from "./returns";

const v = (date: string, value: string) => ({ date: plainDate(date), value: toDecimal(value) });
const f = (date: string, amount: string) => ({ date: plainDate(date), amount: toDecimal(amount) });

describe("timeWeightedReturn", () => {
  it("chain-links daily returns and removes the effect of a contribution (hand-worked)", () => {
    // Day 1: 1000 → 1100 = +10%. Day 2: 500 added, close 1650: (1650 - 500) / 1100 = 1.0454545…
    // Total: 1.1 x 1.0454545… - 1 = 0.15 exactly.
    const r = timeWeightedReturn([v("2025-01-01", "1000"), v("2025-01-02", "1100"), v("2025-01-03", "1650")], [f("2025-01-03", "500")]);
    expect(r.toFixed(10)).toBe("0.1500000000");
  });

  it("is unaffected by the size of a withdrawal", () => {
    // Day 1 +20% (100 → 120); 60 withdrawn on day 2 with no market move: (60 + 60) / 120 = 1.
    const r = timeWeightedReturn([v("2025-01-01", "100"), v("2025-01-02", "120"), v("2025-01-03", "60")], [f("2025-01-03", "-60")]);
    expect(r.toFixed(10)).toBe("0.2000000000");
  });

  it("skips days before the portfolio had any value", () => {
    const r = timeWeightedReturn([v("2025-01-01", "0"), v("2025-01-02", "1000"), v("2025-01-03", "1050")], [f("2025-01-02", "1000")]);
    expect(r.toFixed(10)).toBe("0.0500000000");
  });

  it("rejects flows without a valuation that day and unsorted input", () => {
    expect(() => timeWeightedReturn([v("2025-01-01", "1"), v("2025-01-03", "1")], [f("2025-01-02", "1")])).toThrow(ReturnError);
    expect(() => timeWeightedReturn([v("2025-01-02", "1"), v("2025-01-01", "1")], [])).toThrow(/date order/);
  });
});

describe("annualise", () => {
  it("compounds over 365-day years", () => {
    expect(annualise(toDecimal("0.21"), 730).toFixed(10)).toBe("0.1000000000");
    expect(annualise(toDecimal("0.1"), 365).toFixed(10)).toBe("0.1000000000");
  });
});

describe("xirr", () => {
  it("finds 10% for 1,000 growing to 1,100 in 365 days", () => {
    expect(xirr([f("2025-01-01", "-1000"), f("2026-01-01", "1100")]).toFixed(8)).toBe("0.10000000");
  });

  it("finds 10% for 1,000 growing to 1,210 over 730 days", () => {
    expect(xirr([f("2024-01-01", "-1000"), f("2025-12-31", "1210")]).toFixed(8)).toBe("0.10000000");
  });

  it("solves several flows so their present value is zero", () => {
    const flows = [f("2025-01-01", "-1000"), f("2025-07-02", "-1000"), f("2026-01-01", "2200")];
    const rate = xirr(flows);
    // Hand check of the defining equation at the solved rate.
    const npv = flows.reduce((s, c) => s.plus(c.amount.dividedBy(rate.plus(1).pow(toDecimal((Date.parse(c.date) - Date.parse("2025-01-01")) / 86400000).dividedBy(365)))), toDecimal(0));
    expect(npv.abs().lessThan("0.000001")).toBe(true);
    // Between the simple bounds: 2,200 back on 2,000 in, about 10% on money held ~0.75 years on average.
    expect(rate.greaterThan("0.13")).toBe(true);
    expect(rate.lessThan("0.14")).toBe(true);
  });

  it("handles losses and refuses one-sided flows", () => {
    expect(xirr([f("2025-01-01", "-1000"), f("2026-01-01", "800")]).toFixed(8)).toBe("-0.20000000");
    expect(() => xirr([f("2025-01-01", "-1000"), f("2026-01-01", "-1")])).toThrow(/both/);
  });
});
