import { describe, expect, it } from "vitest";
import { buyDecisionProblems } from "./buy-checks";

describe("buyDecisionProblems", () => {
  it("needs a valuation", () => {
    expect(buyDecisionProblems({ latestValuation: null })).toEqual([expect.stringMatching(/Value the company first/)]);
  });

  it("needs probabilities and a risk tier on the latest version", () => {
    const problems = buyDecisionProblems({ latestValuation: { versionNumber: 2, hasProbabilities: false, riskTier: null } });
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/version 2 has no bear, base and bull probabilities/);
    expect(problems[1]).toMatch(/no risk tier/);
  });

  it("passes when both are there", () => {
    expect(buyDecisionProblems({ latestValuation: { versionNumber: 1, hasProbabilities: true, riskTier: "growth" } })).toEqual([]);
  });
});
