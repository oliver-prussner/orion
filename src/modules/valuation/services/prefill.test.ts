import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseSecCompanyFacts } from "@/core/marketdata/adapters/sec-edgar";
import { prefillFromStatements } from "./prefill";

// Coca-Cola's FY2025 10-K figures as recorded from SEC (public domain).
const recorded = readFileSync(new URL("../../../core/marketdata/adapters/fixtures/sec-companyfacts-ko-excerpt.json", import.meta.url), "utf8");

describe("prefillFromStatements", () => {
  it("fills the base year from the latest annual statements, in millions", () => {
    const p = prefillFromStatements(parseSecCompanyFacts({ body: recorded }))!;
    expect(p.values).toMatchObject({
      currency: "USD",
      firstYear: "FY2026",
      baseRevenue: "47941",
      cash: "10270",
      debt: "45492", // 3,373 current + 42,119 long-term
      sharesOutstanding: "4313000000",
      "base.margin": "28.7", // 13,762 / 47,941
      "bear.tax": "17.9", // 2,861 / 15,998
    });
    expect(p.snapshot).toMatchObject({ baseYear: "FY2025" });
    expect(p.values["base.growth"]).toBeUndefined();
  });

  it("starts other claims from minority interests (D-150)", () => {
    const facts = JSON.parse(recorded);
    facts.facts["us-gaap"].MinorityInterest = { units: { USD: [{ end: "2025-12-31", val: 1500000000, accn: "a", fy: 2025, fp: "FY", form: "10-K", filed: "2026-02-20" }] } };
    expect(prefillFromStatements(parseSecCompanyFacts({ body: JSON.stringify(facts) }))!.values.otherClaims).toBe("1500");
  });

  it("returns null without statements", () => {
    expect(prefillFromStatements([])).toBeNull();
  });
});
