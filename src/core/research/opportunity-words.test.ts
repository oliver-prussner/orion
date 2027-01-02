import { describe, expect, it } from "vitest";
import { opportunityVerdict, toDecimal, type ScoreResult } from "@/core/finance";
import { verdictTitle, verdictWords } from "./opportunity-words";

const total = (n: number) => ({ total: toDecimal(n) }) as ScoreResult;
const gates = { belowRequiredReturn: false, hasBearCase: true, killCriterionBroken: false, policyBreach: false, seriousRedFlags: false, qualityGrade: "A" as const, newsSinceValuation: null, oldPriceFrom: null };

// Built with the real verdict function, so a change to its sentences fails here instead of bringing the wrong label back.
describe("verdictWords", () => {
  it("names what a high score waits for, not the price", () => {
    const held = opportunityVerdict(total(80), total(80), { ...gates, newsSinceValuation: "2027-02-20: Results (made-up)" });
    expect(verdictWords(held)).toBe("on hold until its valuation is updated");
    expect(verdictWords(opportunityVerdict(total(80), total(20), { ...gates, newsSinceValuation: "2027-02-20: Results (made-up)" }))).toBe("on hold until its valuation is updated");
    expect(verdictWords(opportunityVerdict(total(80), total(80), { ...gates, hasBearCase: false }))).toBe("scores well, but not a buy yet");
    expect(verdictWords(opportunityVerdict(total(80), total(80), { ...gates, oldPriceFrom: "2027-01-04" }))).toBe("scores well, but not a buy yet");
  });

  it("says red flags come before the price, whatever the score (D-186)", () => {
    for (const [opportunity, quality] of [[80, 80], [50, 80], [50, 20]] as const) {
      expect(verdictWords(opportunityVerdict(total(opportunity), total(quality), { ...gates, seriousRedFlags: true }))).toBe("serious red flags, so not a buy at any price");
    }
  });

  it("keeps the plain words for the rest", () => {
    expect(verdictWords(opportunityVerdict(total(50), total(80), gates))).toBe("good company, wait for a better price");
    expect(verdictTitle(opportunityVerdict(total(80), total(80), gates))).toBe("Buy candidate");
    expect(verdictWords({ action: "not_now" })).toBe("not now: neither cheap enough nor a top business");
    expect(verdictWords(opportunityVerdict(total(40), null, { ...gates, qualityGrade: "D" }))).toBe("no verdict until its quality score has enough evidence");
  });
});
