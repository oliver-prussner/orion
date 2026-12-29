import { describe, expect, it } from "vitest";
import { toDecimal } from "../decimal";
import { reverseDcf, reverseDcfSolver, ValuationError, type DcfInputs } from "./index";

/**
 * One forecast year, figures in millions of AUD, so the maths fits in a comment:
 *   revenue R = 100 x (1 + g); NOPAT = margin x 0.7 x R; D&A = capex (cancel);
 *   NWC = 0.1 x R, so ΔNWC = 0.1R - 10; FCF = 0.7 x margin x R - 0.1R + 10.
 *   At 10% with 2% terminal growth: EV = FCF/1.1 + FCF x 1.02/0.08/1.1 = 12.5 x FCF.
 *   Per share = (12.5 x FCF - 20 net debt) x 1e6 / 10e6 = 1.25 x FCF - 2.
 * With margin 20%: FCF = 0.04R + 10.
 *   g 10%: R 110, FCF 14.4, per share 16.00.  Price 17.50: FCF 15.6, R 140, g 40%.
 * With g 10% (R 110): FCF = 77 x margin - 1.
 *   Price 16.00: margin 20%.  Price 25.625: FCF 22.1, margin 30%.
 */
const inputs: DcfInputs = {
  currency: "AUD",
  unit: "1000000",
  baseRevenue: "100",
  baseNetWorkingCapital: "10",
  years: [{ label: "FY2027", revenueGrowth: "0.10", ebitMargin: "0.20", taxRate: "0.30", depreciationToRevenue: "0.05", capexToRevenue: "0.05", netWorkingCapitalToRevenue: "0.10" }],
  discountRate: "0.10",
  timing: "end_of_year",
  terminal: { method: "perpetuity_growth", growthRate: "0.02" },
  debt: "30",
  cash: "10",
  sharesOutstanding: "10000000",
};

const fixed = (d: { toFixed(n: number): string }) => d.toFixed(8);

describe("reverseDcf", () => {
  it("returns the entered growth when the price equals the DCF value (hand-worked)", () => {
    const r = reverseDcf(inputs, "16", "revenue_growth");
    expect(fixed(r.implied)).toBe("0.10000000");
    expect(r.gap.abs().lessThan("1e-9")).toBe(true);
    expect(r.monotonic).toBe(true);
  });

  it("answers many prices from one solver exactly as one at a time", () => {
    const solver = reverseDcfSolver(inputs, "revenue_growth");
    for (const price of ["17.5", "16", "14", "17.5"]) expect(solver(price)).toEqual(reverseDcf(inputs, price, "revenue_growth"));
    expect(fixed(solver("17.5").implied)).toBe("0.40000000");
  });

  it("finds the growth a higher price needs (hand-worked: 17.50 needs 40%)", () => {
    const r = reverseDcf(inputs, "17.5", "revenue_growth");
    expect(fixed(r.implied)).toBe("0.40000000");
    expect(fixed(r.entered)).toBe("0.10000000");
    expect(fixed(r.gap)).toBe("0.30000000");
  });

  it("finds the EBIT margin the price needs (hand-worked: 25.625 needs 30%)", () => {
    expect(fixed(reverseDcf(inputs, "16", "ebit_margin").implied)).toBe("0.20000000");
    const r = reverseDcf(inputs, "25.625", "ebit_margin");
    expect(fixed(r.implied)).toBe("0.30000000");
    expect(fixed(r.gap)).toBe("0.10000000");
  });

  it("averages the entered assumption over the forecast years and applies one value to every year", () => {
    const two: DcfInputs = { ...inputs, years: [inputs.years[0]!, { ...inputs.years[0]!, label: "FY2028", revenueGrowth: "0.20" }] };
    const r = reverseDcf(two, "16", "revenue_growth");
    expect(fixed(r.entered)).toBe("0.15000000");
    expect(r.implied.lessThan("0.15")).toBe(true);
  });

  it("explains when no value in the range gives the price", () => {
    expect(() => reverseDcf(inputs, "1000", "revenue_growth")).toThrow(/No revenue growth between -50% and 100%/);
    // Out of reach at every growth tried, so the price is known to be above, or below, all of them (D-106).
    const beyond = (price: string) => { try { reverseDcf(inputs, price, "revenue_growth"); return "solved"; } catch (e) { return (e as ValuationError).priceBeyond; } };
    expect([beyond("1000"), beyond("0.0001"), beyond("0")]).toEqual(["above", "below", null]);
    expect(() => reverseDcf(inputs, "0", "ebit_margin")).toThrow(ValuationError);
  });

  /**
   * A thin-margin business over two years, no net debt, revenue R1 = 100u and R2 = 100u² with u = 1 + g.
   *   NOPAT = 3.5% of R, NWC = 10% of R: FCF1 = 10 - 6.5u, FCF2 = 10u - 6.5u².
   *   EV = FCF1/1.1 + FCF2 x (1 + 1.02/0.08)/1.21 = (10 + 118.5u - 81.25u²)/1.1; per share = that / 10.
   * It climbs from 4.449 at g = -50% to 4.837 near -27%, then falls below zero well before 100%.
   *   u = 0.6 gives 51.85/11 = 4.71364, and so does u = 0.8585.
   *   4.00 is only met at u = 1.0659, on the way down.
   */
  const thin = (growth: string): DcfInputs => ({
    ...inputs,
    debt: "0",
    cash: "0",
    years: ["FY2027", "FY2028"].map((label) => ({ ...inputs.years[0]!, label, revenueGrowth: growth, ebitMargin: "0.05" })),
  });
  const beyondOf = (growth: string, price: string) => {
    try {
      return reverseDcf(thin(growth), price, "revenue_growth").implied.toFixed(4);
    } catch (e) {
      return [(e as ValuationError).message.match(/between (.*) gives/)?.[1], (e as ValuationError).priceBeyond];
    }
  };

  it("finds the lowest growth the price needs when the value falls away at high growth (D-140)", () => {
    const r = reverseDcf(thin("0"), toDecimal("51.85").dividedBy(11), "revenue_growth");
    expect(fixed(r.implied)).toBe("-0.40000000");
    expect(r.monotonic).toBe(false);
  });

  it("does not take the growth at which the value collapses for what the price needs (D-140)", () => {
    expect(beyondOf("0", "4")).toEqual(["-50% and 5%", "below"]);
    // The forecast is past the point where the value fell below the price, so nothing is claimed.
    expect(beyondOf("0.10", "4")).toEqual(["-50% and 5%", null]);
    expect(beyondOf("0", "5")).toEqual(["-50% and 100%", "above"]);
  });
});
