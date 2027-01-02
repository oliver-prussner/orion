import { describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import { buyDecisionProblems } from "./buy-checks";

const today = plainDate("2026-12-19");
const goodValuation = { versionNumber: 1, hasProbabilities: true, riskTier: "growth" };
const recentBearCase = { versionNumber: 1, asOf: plainDate("2026-12-01") };

describe("buyDecisionProblems", () => {
  it("needs a valuation and a bear case", () => {
    const problems = buyDecisionProblems({ today, latestValuation: null, latestBearCase: null });
    expect(problems).toEqual([expect.stringMatching(/Value the company first/), expect.stringMatching(/independent case against first/)]);
  });

  it("needs probabilities and a risk tier on the latest valuation version", () => {
    const problems = buyDecisionProblems({ today, latestValuation: { versionNumber: 2, hasProbabilities: false, riskTier: null }, latestBearCase: recentBearCase });
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/version 2 has no chances for its three values/);
    expect(problems[1]).toMatch(/no risk tier/);
  });

  it("needs the bear case to be recent: 180 days by default, inclusive", () => {
    // 2026-06-22 + 180 days = 2026-12-19: still fine today; a day older is not.
    expect(buyDecisionProblems({ today, latestValuation: goodValuation, latestBearCase: { versionNumber: 1, asOf: plainDate("2026-06-22") } })).toEqual([]);
    expect(buyDecisionProblems({ today, latestValuation: goodValuation, latestBearCase: { versionNumber: 1, asOf: plainDate("2026-06-21") } })).toEqual([
      expect.stringMatching(/\(2026-06-21\) is more than 180 days old/),
    ]);
    expect(buyDecisionProblems({ today, latestValuation: goodValuation, latestBearCase: recentBearCase, bearCaseMaxAgeDays: 10 })).toHaveLength(1);
  });

  it("stops at serious governance red flags", () => {
    expect(buyDecisionProblems({ today, latestValuation: goodValuation, latestBearCase: recentBearCase, seriousRedFlags: true })).toEqual([expect.stringMatching(/serious red flags/)]);
    expect(buyDecisionProblems({ today, latestValuation: goodValuation, latestBearCase: recentBearCase, seriousRedFlags: false })).toEqual([]);
  });

  it("passes when everything is there", () => {
    expect(buyDecisionProblems({ today, latestValuation: goodValuation, latestBearCase: recentBearCase })).toEqual([]);
  });
});
