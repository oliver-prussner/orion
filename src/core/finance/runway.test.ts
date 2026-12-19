import { describe, expect, it } from "vitest";
import { toDecimal as d } from "./decimal";
import { averageBurn, cashRunway, dilutionEstimate, raiseNeeded, RunwayError } from "./runway";

// Hand-checked figures for a made-up explorer.
describe("cashRunway", () => {
  it("divides cash plus facilities by the quarter's operating and investing burn", () => {
    const r = cashRunway({ cash: d(10_000_000), operating: d(-1_500_000), investing: d(-1_000_000), unusedFacilities: d(500_000) });
    expect([r.burn.toString(), r.funding.toString(), r.quarters!.toString()]).toEqual(["2500000", "10500000", "4.2"]);
  });

  it("has no runway limit when the quarter generated cash", () => {
    const r = cashRunway({ cash: d(1_000_000), operating: d(200_000), investing: d(-100_000) });
    expect([r.burn.toString(), r.quarters]).toEqual(["0", null]);
  });

  it("refuses negative cash or facilities", () => {
    expect(() => cashRunway({ cash: d(-1), operating: d(0), investing: d(0) })).toThrow(RunwayError);
    expect(() => cashRunway({ cash: d(1), operating: d(0), investing: d(0), unusedFacilities: d(-1) })).toThrow(/facilities/);
  });
});

describe("averageBurn", () => {
  it("averages net outflows over the quarters given", () => {
    // (−2,000,000 + −3,000,000) / 2 = −2,500,000.
    expect(averageBurn([{ operating: d(-1_000_000), investing: d(-1_000_000) }, { operating: d(-3_000_000), investing: d(0) }]).toString()).toBe("2500000");
    expect(averageBurn([{ operating: d(100), investing: d(-50) }]).toString()).toBe("0");
    expect(() => averageBurn([])).toThrow(/at least one/);
  });
});

describe("dilutionEstimate", () => {
  it("issues shares at the discounted price and measures holders' share given up", () => {
    // 4,000,000 / (0.20 × 0.8 = 0.16) = 25,000,000 new shares; 25 / (100 + 25) = 20%.
    const out = dilutionEstimate({ raise: d(4_000_000), price: d("0.20"), discount: d("0.2"), sharesOnIssue: d(100_000_000) });
    expect([out.issuePrice.toString(), out.newShares.toString(), out.dilution.toString()]).toEqual(["0.16", "25000000", "0.2"]);
  });

  it("refuses impossible inputs", () => {
    const ok = { raise: d(1), price: d(1), discount: d(0), sharesOnIssue: d(1) };
    expect(() => dilutionEstimate({ ...ok, price: d(0) })).toThrow(/price/);
    expect(() => dilutionEstimate({ ...ok, discount: d(1) })).toThrow(/discount/);
    expect(() => dilutionEstimate({ ...ok, sharesOnIssue: d(0) })).toThrow(/Shares/);
    expect(() => dilutionEstimate({ ...ok, raise: d(-1) })).toThrow(/raise/);
  });
});

describe("raiseNeeded", () => {
  it("is the shortfall to fund the target quarters", () => {
    const r = cashRunway({ cash: d(10_000_000), operating: d(-1_500_000), investing: d(-1_000_000), unusedFacilities: d(500_000) });
    // 8 × 2,500,000 − 10,500,000 = 9,500,000; 4 quarters are already funded.
    expect(raiseNeeded(r, 8).toString()).toBe("9500000");
    expect(raiseNeeded(r, 4).toString()).toBe("0");
    expect(() => raiseNeeded(r, 0)).toThrow(/Target/);
  });
});
