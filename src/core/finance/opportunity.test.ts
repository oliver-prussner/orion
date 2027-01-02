import { describe, expect, it } from "vitest";
import { toDecimal as d } from "./decimal";
import { rankOpportunities, rebaseDownside, rebaseYearlyReturn, switchHurdle, type OpportunityCandidate } from "./opportunity";

// Hand-checked figures; made-up securities.
describe("rebaseYearlyReturn", () => {
  it("keeps the expected value and changes only the price paid", () => {
    // EV in 1 year = 10 × 1.1 = 11; bought at 11 the return is nil.
    expect(rebaseYearlyReturn(d("0.10"), 1, d(10), d(11)).toString()).toBe("0");
    // EV in 2 years = 100 × 1.21² = 146.41; at 121: 146.41 / 121 = 1.21 = 1.1², so 10% a year.
    expect(rebaseYearlyReturn(d("0.21"), 2, d(100), d(121)).toDecimalPlaces(12).toString()).toBe("0.1");
    // A lower price lifts the return: EV 3 × 1.2 = 3.6 ... at 3 × 0.8 = 2.4 the multiple is 1.5.
    expect(rebaseYearlyReturn(d("0.2"), 1, d(3), d("2.4")).toString()).toBe("0.5");
    expect(rebaseYearlyReturn(d(-1), 3, d(5), d(4)).toString()).toBe("-1");
  });

  it("refuses impossible inputs", () => {
    expect(() => rebaseYearlyReturn(d("0.1"), 0, d(1), d(1))).toThrow(/Years/);
    expect(() => rebaseYearlyReturn(d("0.1"), 1, d(0), d(1))).toThrow(/above zero/);
    expect(() => rebaseYearlyReturn(d("-1.5"), 1, d(1), d(1))).toThrow(/-100%/);
  });
});

describe("rebaseDownside", () => {
  it("measures the fall to the same bear value from the new price", () => {
    // Bear value 10 × 0.8 = 8.
    expect(rebaseDownside(d("0.2"), d(10), d(16))!.toString()).toBe("0.5");
    expect(rebaseDownside(d("0.2"), d(10), d(8))!.toString()).toBe("0");
    expect(rebaseDownside(d("0.2"), d(10), d(7))!.toString()).toBe("0");
  });

  it("is unknown when the old downside was nil and the price has risen", () => {
    expect(rebaseDownside(d(0), d(10), d(9))!.toString()).toBe("0");
    expect(rebaseDownside(d(0), d(10), d(11))).toBeNull();
  });
});

describe("rankOpportunities", () => {
  const c = (label: string, held: boolean, er: string | null, down: string | null, reason?: string): OpportunityCandidate => ({
    securityId: label.toLowerCase(),
    label,
    held,
    expectedReturn: er === null ? null : d(er),
    downside: down === null ? null : d(down),
    unrankedReason: reason,
  });

  it("ranks by expected return, then smaller downside, and flags holdings beaten on both counts", () => {
    const out = rankOpportunities(
      [c("HLD", true, "0.05", "0.30"), c("WAT", false, "0.12", "0.20"), c("RSK", false, "0.12", "0.50"), c("TIE", false, "0.05", "0.10"), c("NOV", false, null, null, "No valuation yet."), c("OWN", true, null, null)],
      d(8),
    );
    expect(out.ranked.map((r) => [r.rank, r.label, r.meetsRequired])).toEqual([
      [1, "WAT", true],
      [2, "RSK", true],
      [3, "TIE", false],
      [4, "HLD", false],
    ]);
    // WAT and TIE: at least as safe and higher return? TIE's return is equal, not higher, so only WAT.
    expect(out.ranked.find((r) => r.label === "HLD")!.betterAlternatives).toEqual(["WAT"]);
    expect(out.ranked.find((r) => r.label === "WAT")!.betterAlternatives).toEqual([]);
    expect(out.unranked.map((u) => [u.label, u.unrankedReason])).toEqual([
      ["OWN", "No expected return."],
      ["NOV", "No valuation yet."],
    ]);
  });

  it("leaves required-return checks out when the policy sets none", () => {
    expect(rankOpportunities([c("AAA", false, "0.01", null)]).ranked[0]!.meetsRequired).toBeNull();
  });
});

describe("switchHurdle", () => {
  it("is the return that makes up for the tax, and never below keeping the holding", () => {
    // $100 kept at 10% for 2 years is 121. After 19% tax $81 is left: 121 / 81 = (1.1 / 0.9) squared, so 22.2%.
    expect(switchHurdle(d("0.1"), d("0.19"), 2).toFixed(6)).toBe("0.222222");
    expect(switchHurdle(d("0.1"), d(0), 3).toString()).toBe("0.1");
    expect(switchHurdle(d("0.1"), d("-0.05"), 3).toString()).toBe("0.1");
    expect(() => switchHurdle(d("0.1"), d(1), 3)).toThrow(RangeError);
  });
});
