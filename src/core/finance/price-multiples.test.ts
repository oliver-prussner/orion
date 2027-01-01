import { describe, expect, it } from "vitest";
import { plainDate } from "./dates";
import { toDecimal } from "./decimal";
import { priceMultiples } from "./price-multiples";
import type { ReportedPeriod } from "./ratios";

// Made-up company: 50m shares, profit 100m, operating cash 150m, investment 30m.
const lines = { diluted_shares: toDecimal(50_000_000), net_income: toDecimal(100_000_000), operating_cash_flow: toDecimal(150_000_000), capital_expenditure: toDecimal(30_000_000) };
const period = (over: Partial<ReportedPeriod["lines"]> = {}): ReportedPeriod => ({ fiscalPeriod: "FY2025", periodEnd: plainDate("2025-12-31"), periodLength: "annual", currency: "USD", lines: { ...lines, ...over } });
const at = (close: string, currency: "USD" | "AUD" = "USD") => ({ close: toDecimal(close), currency });

describe("priceMultiples", () => {
  it("divides market value by profit, and free cash flow by market value", () => {
    // 40 x 50m = 2,000m; / 100m = 20 times; (150m - 30m) / 2,000m = 6%.
    const m = priceMultiples(at("40"), period());
    if ("missing" in m) throw new Error(m.missing);
    expect([m.marketValue.toFixed(0), m.pe?.toFixed(2), m.cashYield?.toFixed(4), m.lossMaking]).toEqual(["2000000000", "20.00", "0.0600", false]);
  });

  it("gives no P/E for a loss, and a negative yield when cash was burnt", () => {
    // (20m - 30m) / 2,000m = -0.5%.
    const m = priceMultiples(at("40"), period({ net_income: toDecimal(-5), operating_cash_flow: toDecimal(20_000_000) }));
    if ("missing" in m) throw new Error(m.missing);
    expect([m.pe, m.lossMaking, m.cashYield?.toFixed(4)]).toEqual([null, true, "-0.0050"]);
  });

  it("leaves out the yield when investment is not reported, rather than treating it as zero", () => {
    const m = priceMultiples(at("40"), period({ capital_expenditure: undefined }));
    if ("missing" in m) throw new Error(m.missing);
    expect(m.cashYield).toBeNull();
    expect(m.pe?.toFixed(0)).toBe("20");
  });

  it("prices what the business earned, not gains on investments, and keeps the reported figure beside it", () => {
    // Gains 80m before tax at 25% (40m / 160m): business profit = 120m - 80m x 0.75 = 60m. 2,000m / 60m = 33.33; reported 2,000m / 120m = 16.67.
    const m = priceMultiples(at("40"), period({ net_income: toDecimal(120_000_000), pretax_income: toDecimal(160_000_000), income_tax: toDecimal(40_000_000), investment_gains: toDecimal(80_000_000) }));
    if ("missing" in m) throw new Error(m.missing);
    expect([m.pe?.toFixed(2), m.reportedPe?.toFixed(2)]).toEqual(["33.33", "16.67"]);
    expect(priceMultiples(at("40"), period())).not.toHaveProperty("reportedPe");
  });

  it("counts only the shareholders' part of the cash when others own much of the business", () => {
    // Equity 100m beside 300m held by founders: a quarter of 120m = 30m, / 2,000m = 1.5%. Profit is the shareholders' already.
    const m = priceMultiples(at("40"), period({ shareholders_equity: toDecimal(100_000_000), other_equity_claims: toDecimal(300_000_000) }));
    if ("missing" in m) throw new Error(m.missing);
    expect([m.pe?.toFixed(2), m.cashYield?.toFixed(4)]).toEqual(["20.00", "0.0150"]);
    // Under a twentieth changes nothing, and neither does equity below zero.
    for (const [equity, others] of [[100, 5], [-10, 50]] as const) {
      const same = priceMultiples(at("40"), period({ shareholders_equity: toDecimal(equity), other_equity_claims: toDecimal(others) }));
      expect("missing" in same ? null : same.cashYield?.toFixed(4)).toBe("0.0600");
    }
  });

  it("turns the price into the currency of the accounts first", () => {
    // A$64 at 0.625 = US$40, so the same 2,000m, 20 times and 6% as above.
    const m = priceMultiples(at("64", "AUD"), period(), toDecimal("0.625"));
    if ("missing" in m) throw new Error(m.missing);
    expect([m.marketValue.toFixed(0), m.currency, m.pe?.toFixed(2), m.cashYield?.toFixed(4)]).toEqual(["2000000000", "USD", "20.00", "0.0600"]);
    // A rate is ignored when none is needed, and a rate of zero is no rate.
    expect(priceMultiples(at("40"), period(), toDecimal("0.625"))).toMatchObject({ currency: "USD" });
    expect(priceMultiples(at("64", "AUD"), period(), toDecimal(0))).toHaveProperty("missing");
  });

  it("says why when it cannot be worked out", () => {
    expect(priceMultiples(at("40", "AUD"), period())).toEqual({ missing: "Its accounts are in USD and its price in AUD." });
    expect(priceMultiples(at("40"), period({ diluted_shares: undefined }))).toEqual({ missing: "Its accounts don't give the number of shares." });
    expect(priceMultiples(at("0"), period())).toHaveProperty("missing");
    expect(priceMultiples(at("40"), period({ net_income: undefined, operating_cash_flow: undefined }))).toHaveProperty("missing");
  });
});
