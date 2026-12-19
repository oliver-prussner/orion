import { describe, expect, it } from "vitest";
import { evPerResourceUnit, explorerScenarios, riskedNav, valueFromResourceMultiple, ValuationError } from "./index";

const fixed = (d: { toFixed(n: number): string }) => d.toFixed(6);

// Made-up explorer: a main project worth 100m if built (50% chance) and a second worth 40m (25%).
const base = {
  assets: [
    { name: "Main project", unriskedValue: "100000000", probability: "0.5" },
    { name: "Second project", unriskedValue: "40000000", probability: "0.25" },
  ],
  cash: "10000000",
  debt: "5000000",
  corporateCosts: "15000000",
  sharesOnIssue: "100000000",
  fundingNeeded: "0",
} as const;

describe("riskedNav", () => {
  it("risks each project and adds cash less debt and corporate costs (hand-worked)", () => {
    // 50m + 10m = 60m risked; 60 + 10 - 5 - 15 = 50m over 100m shares = 0.50.
    const r = riskedNav(base);
    expect(r.assets.map((a) => fixed(a.riskedValue))).toEqual(["50000000.000000", "10000000.000000"]);
    expect(fixed(r.riskedAssetValue)).toBe("60000000.000000");
    expect(fixed(r.netAssetValue)).toBe("50000000.000000");
    expect(fixed(r.valuePerShare)).toBe("0.500000");
    expect(fixed(r.newShares)).toBe("0.000000");
    expect(fixed(r.dilution)).toBe("0.000000");
  });

  it("dilutes holders when the raise is below the value per share (hand-worked)", () => {
    // 20m at 0.40 = 50m new shares; (50m + 20m) / 150m = 0.466667; 50 / 150 = 33.3% dilution.
    const r = riskedNav({ ...base, fundingNeeded: "20000000", issuePrice: "0.40" });
    expect(fixed(r.newShares)).toBe("50000000.000000");
    expect(fixed(r.dilution)).toBe("0.333333");
    expect(fixed(r.valuePerShareBeforeRaise)).toBe("0.500000");
    expect(fixed(r.valuePerShare)).toBe("0.466667");
  });

  it("adds value when the raise is above the value per share (hand-worked)", () => {
    // 20m at 1.00 = 20m new shares; 70m / 120m = 0.583333.
    const r = riskedNav({ ...base, fundingNeeded: "20000000", issuePrice: "1" });
    expect(fixed(r.valuePerShare)).toBe("0.583333");
  });

  it("lets a project be worth less than nothing", () => {
    // A rehabilitation liability of 10m for certain: 50m - 10m = 40m, 0.40 a share.
    const r = riskedNav({ ...base, assets: [...base.assets, { name: "Old mine clean-up", unriskedValue: "-10000000", probability: "1" }] });
    expect(fixed(r.valuePerShare)).toBe("0.400000");
  });

  it("refuses inputs that cannot give a meaningful answer", () => {
    expect(() => riskedNav({ ...base, assets: [] })).toThrow(ValuationError);
    expect(() => riskedNav({ ...base, assets: [{ name: "X", unriskedValue: "1", probability: "1.2" }] })).toThrow(/from 0% to 100%/);
    expect(() => riskedNav({ ...base, assets: [{ name: " ", unriskedValue: "1", probability: "0.5" }] })).toThrow(/name/);
    expect(() => riskedNav({ ...base, fundingNeeded: "1" })).toThrow(/price the raise/);
    expect(() => riskedNav({ ...base, fundingNeeded: "1", issuePrice: "0" })).toThrow(/above zero/);
    expect(() => riskedNav({ ...base, cash: "-1" })).toThrow(/Cash cannot be negative/);
    expect(() => riskedNav({ ...base, sharesOnIssue: "0" })).toThrow(/Shares on issue/);
  });
});

describe("evPerResourceUnit and valueFromResourceMultiple", () => {
  const company = { price: "0.50", sharesOnIssue: "200000000", cash: "20000000", debt: "0", resourceUnits: "1000000" };

  it("works out what the market pays per unit (hand-worked)", () => {
    // 0.50 x 200m = 100m; less 20m cash = 80m over 1m ounces = 80 an ounce.
    const r = evPerResourceUnit(company);
    expect(fixed(r.marketValue)).toBe("100000000.000000");
    expect(fixed(r.enterpriseValue)).toBe("80000000.000000");
    expect(fixed(r.evPerUnit)).toBe("80.000000");
  });

  it("prices the company at a peer multiple (hand-worked)", () => {
    // 120 x 1m = 120m + 20m cash = 140m over 200m shares = 0.70.
    expect(fixed(valueFromResourceMultiple({ ...company, peerEvPerUnit: "120" }))).toBe("0.700000");
  });

  it("is the same price back at the company's own multiple", () => {
    const own = evPerResourceUnit(company).evPerUnit;
    expect(fixed(valueFromResourceMultiple({ ...company, peerEvPerUnit: own }))).toBe("0.500000");
  });

  it("refuses a zero resource or price", () => {
    expect(() => evPerResourceUnit({ ...company, resourceUnits: "0" })).toThrow(/resource/);
    expect(() => evPerResourceUnit({ ...company, price: "0" })).toThrow(/Price/);
    expect(() => valueFromResourceMultiple({ ...company, peerEvPerUnit: "-1" })).toThrow(/negative/);
  });
});

describe("explorerScenarios", () => {
  it("fails every project in the bear case and builds every one in the bull case (hand-worked)", () => {
    // Bear: 0 + 10 - 5 - 15 = -10m over 100m = -0.10. Bull: 140 + 10 - 5 - 15 = 130m = 1.30. Base 0.50.
    const s = explorerScenarios(base);
    expect([s.bear, s.base, s.bull].map((r) => fixed(r.valuePerShare))).toEqual(["-0.100000", "0.500000", "1.300000"]);
  });

  it("keeps a liability in every case and dilutes each case by the same raise (hand-worked)", () => {
    // Clean-up of 10m at its stated 100%; 20m raised at 0.40 = 50m new shares, 150m after.
    // Bear: (-10 + 10 - 5 - 15 + 20) / 150 = 0. Bull: (140 - 10 + 10 - 5 - 15 + 20) / 150 = 0.933333.
    const s = explorerScenarios({ ...base, assets: [...base.assets, { name: "Clean-up", unriskedValue: "-10000000", probability: "1" }], fundingNeeded: "20000000", issuePrice: "0.40" });
    expect(fixed(s.bear.valuePerShare)).toBe("0.000000");
    expect(fixed(s.bull.valuePerShare)).toBe("0.933333");
    expect(fixed(s.bull.newShares)).toBe("50000000.000000");
  });
});
