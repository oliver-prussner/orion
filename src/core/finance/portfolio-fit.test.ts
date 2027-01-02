import { describe, expect, it } from "vitest";
import { toDecimal as d, type Decimal } from "./decimal";
import { portfolioFit, type FitCandidate, type FitPosition } from "./portfolio-fit";
import { PolicyError } from "./policy";

// Hand-worked; made-up tickers. Holdings: AAA 6,000 (Materials, AU, AUD, expected 8% a year)
// and BBB 4,000 (Financials, AU, AUD, no expected return). Total 10,000.
const p = (label: string, value: string, sector: string | null, country: string, expectedReturn: string | null): FitPosition => ({
  securityId: label,
  label,
  value: d(value),
  sector,
  speculative: false,
  country,
  currency: country === "US" ? "USD" : "AUD",
  expectedReturn: expectedReturn === null ? null : d(expectedReturn),
});
const holdings = [p("AAA", "6000", "Materials", "AU", "0.08"), p("BBB", "4000", "Financials", "AU", null)];
const candidate: FitCandidate = { securityId: "CCC", label: "CCC", amount: d(2000), sector: "Materials", speculative: false, country: "US", currency: "USD", expectedReturn: d("0.15") };
const limits = { maxPositionPercent: d(60), maxSectorPercent: d(65), maxSpeculativePercent: null };
const pct = (x: Decimal) => x.toFixed(2);

describe("portfolioFit (#190)", () => {
  const fit = portfolioFit(holdings, candidate, limits, d(12));

  it("shows weights and exposures before and after", () => {
    // CCC: 0 → 2,000 / 12,000 = 16.67%. Materials: 60% → 8,000 / 12,000 = 66.67%. US and USD: 0 → 16.67%.
    expect([pct(fit.weight.before), pct(fit.weight.after)]).toEqual(["0.00", "16.67"]);
    expect([fit.sector!.key, pct(fit.sector!.before), pct(fit.sector!.after)]).toEqual(["Materials", "60.00", "66.67"]);
    expect([fit.country.key, pct(fit.country.before), pct(fit.country.after)]).toEqual(["US", "0.00", "16.67"]);
    expect([fit.currency.key, pct(fit.currency.after)]).toEqual(["USD", "16.67"]);
  });

  it("shows concentration before and after", () => {
    // Before: 0.6² + 0.4² = 0.52, effective 1.92. After: 0.5² + (1/3)² + (1/6)² = 0.388889, effective 2.57.
    expect(fit.concentrationBefore!.hhi.toFixed(6)).toBe("0.520000");
    expect(fit.concentrationAfter.hhi.toFixed(6)).toBe("0.388889");
    expect(fit.concentrationAfter.effectiveHoldings.toFixed(2)).toBe("2.57");
  });

  it("names policy limits the purchase would newly break", () => {
    // Sector 65%: holds at 60%, breaks at 66.67%. Position 60%: AAA 60% before, 50% after: holds.
    expect(fit.policyBefore.map((r) => r.status)).toEqual(["holds", "holds"]);
    expect(fit.policyAfter.map((r) => r.status)).toEqual(["holds", "breaks"]);
    expect(fit.newlyBroken).toEqual(["max_sector"]);
  });

  it("compares the expected return with the holdings that have one", () => {
    expect(fit.returns.status).toBe("compared");
    if (fit.returns.status !== "compared") return;
    expect([fit.returns.holdings!.toFixed(4), pct(fit.returns.coveredPercent)]).toEqual(["0.0800", "60.00"]);
    expect(fit.returns.worseHoldings.map((h) => h.label)).toEqual(["AAA"]);
    expect(fit.returns.meetsRequired).toBe(true);
    const unknown = portfolioFit(holdings, { ...candidate, expectedReturn: null }, limits);
    expect(unknown.returns.status).toBe("unknown_candidate");
  });

  it("holds shares that move together to the single-company limit as one", () => {
    // BBB 4,000 + CCC 2,000 = 6,000 of 12,000 = 50%, over a 45% limit; BBB alone is 33%.
    const fit = portfolioFit(holdings.slice(1).concat(p("EEE", "6000", "Energy", "AU", null)).map((h) => (h.label === "EEE" ? { ...h, fund: true } : h)), candidate, { ...limits, maxPositionPercent: d(45) }, null, { before: [], after: [["BBB", "CCC"]] });
    expect(fit.newlyBroken).toEqual(["max_moves_together"]);
    expect(fit.policyAfter.find((r) => r.rule === "max_moves_together")).toMatchObject({ offenders: ["BBB + CCC"] });
  });

  it("handles a top-up and an empty portfolio, and refuses a zero amount", () => {
    // AAA 6,000 + 2,000 = 8,000 of 12,000 = 66.67%, over the 60% limit.
    const topUp = portfolioFit(holdings, { ...candidate, securityId: "AAA", label: "AAA", country: "AU", currency: "AUD" }, limits);
    expect([pct(topUp.weight.before), pct(topUp.weight.after)]).toEqual(["60.00", "66.67"]);
    expect(topUp.newlyBroken).toEqual(["max_position", "max_sector"]);
    const first = portfolioFit([], candidate, limits);
    expect([pct(first.weight.after), first.concentrationBefore]).toEqual(["100.00", null]);
    expect(() => portfolioFit(holdings, { ...candidate, amount: d(0) }, limits)).toThrow(PolicyError);
  });
});
