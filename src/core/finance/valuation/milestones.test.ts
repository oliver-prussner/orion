import { describe, expect, it } from "vitest";
import { riskedNav } from "./explorer";
import { milestoneAsExplorerAsset, milestoneRiskedValue } from "./milestones";

// Made-up drug candidate. Hand-checked: r = 10%.
// Phase 2 now: cost 10, reached with 1, passes 40%.
// Phase 3 in 2 years: cost 50 / 1.21 = 41.322314, reached with 0.4, passes 60%.
// Approval in 4 years: cost 5 / 1.4641 = 3.415067, reached with 0.24, passes 90%.
// Launch in 5 years: 500 / 1.61051 = 310.460662, chance 0.216 -> 67.059503.
// Risked costs 10 + 16.528926 + 0.819616 = 27.348542. rNPV = 39.710961.
const candidate = {
  name: "Made-up candidate",
  phases: [
    { name: "Phase 2", cost: "10", yearsFromNow: 0, probabilityOfSuccess: "0.4" },
    { name: "Phase 3", cost: "50", yearsFromNow: 2, probabilityOfSuccess: "0.6" },
    { name: "Approval", cost: "5", yearsFromNow: 4, probabilityOfSuccess: "0.9" },
  ],
  valueAtLaunch: "500",
  yearsToLaunch: 5,
  discountRate: "0.10",
};
const f = (d: { toFixed(n: number): string }) => d.toFixed(6);

describe("milestoneRiskedValue", () => {
  it("weights each cost by the chance of reaching it and the launch value by the chance of passing every phase (golden)", () => {
    const v = milestoneRiskedValue(candidate);
    expect(v.phases.map((p) => [p.name, f(p.probabilityReached), f(p.presentCost), f(p.riskedCost)])).toEqual([
      ["Phase 2", "1.000000", "10.000000", "10.000000"],
      ["Phase 3", "0.400000", "41.322314", "16.528926"],
      ["Approval", "0.240000", "3.415067", "0.819616"],
    ]);
    expect(f(v.probabilityOfLaunch)).toBe("0.216000");
    expect(f(v.presentLaunchValue)).toBe("310.460662");
    expect(f(v.riskedValue)).toBe("39.710961");
    expect(f(v.unriskedValue)).toBe("255.723280");
  });

  it("feeds a risked net asset value: unrisked value if developed, rNPV as the base case", () => {
    const v = milestoneRiskedValue(candidate);
    const asset = milestoneAsExplorerAsset("Made-up candidate", v);
    // 39.710961 / 255.723280 = 0.155289: above the 21.6% chance of launch, since a failure stops spending.
    expect(f(asset.unriskedValue as never)).toBe("255.723280");
    expect(f(asset.probability as never)).toBe("0.155289");
    // 255.723280 x 0.155289 = 39.710961; plus cash 20, 100 shares -> 0.597110 a share.
    const nav = riskedNav({ assets: [asset], cash: "20", debt: "0", corporateCosts: "0", sharesOnIssue: "100", fundingNeeded: "0" });
    expect(f(nav.riskedAssetValue)).toBe("39.710961");
    expect(f(nav.valuePerShare)).toBe("0.597110");
  });

  it("with no chance of launch, the risked costs count in full", () => {
    const v = milestoneRiskedValue({ ...candidate, phases: [{ name: "Phase 2", cost: "10", yearsFromNow: 0, probabilityOfSuccess: "0" }] });
    expect(f(v.riskedValue)).toBe("-10.000000");
    expect(milestoneAsExplorerAsset("x", v)).toMatchObject({ probability: expect.anything() });
    expect(f(milestoneAsExplorerAsset("x", v).unriskedValue as never)).toBe("-10.000000");
  });

  it("refuses out-of-order phases, launch before the last phase and impossible chances", () => {
    expect(() => milestoneRiskedValue({ ...candidate, phases: [...candidate.phases].reverse() })).toThrow(/time order/);
    expect(() => milestoneRiskedValue({ ...candidate, yearsToLaunch: 3 })).toThrow(/before the last phase/);
    expect(() => milestoneRiskedValue({ ...candidate, phases: [{ ...candidate.phases[0]!, probabilityOfSuccess: "1.2" }] })).toThrow(/0% to 100%/);
    expect(() => milestoneRiskedValue({ ...candidate, phases: [{ ...candidate.phases[0]!, cost: "-1" }] })).toThrow(/negative/);
  });
});
