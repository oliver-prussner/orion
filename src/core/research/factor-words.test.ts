import { describe, expect, it } from "vitest";
import { SCORE_TEMPLATES } from "@/core/finance";
import { factorName, gapReason, measuredReason, withoutClaimMarks } from "./factor-words";
import { QUALITY_TEMPLATES } from "./score-templates";

describe("factorName", () => {
  it("names a measured fact in plain words and keeps other labels", () => {
    expect(factorName("interest_cover", "EBIT / interest expense")).toBe("Operating profit against interest owed");
    expect(factorName("governance", "Governance")).toBe("Governance");
  });

  it("leaves no formula in any template's facts", () => {
    const names = [...SCORE_TEMPLATES, ...QUALITY_TEMPLATES].flatMap((t) => t.pillars.flatMap((p) => p.subFactors.map((f) => factorName(f.key, f.label))));
    expect(names.filter((n) => / \/ |standard deviation|reverse DCF|ROIC/.test(n))).toEqual([]);
  });
});

it.each([
  ["ROIC needs at least 3 annual periods; 0 available. Borrowings not reported.", "It takes at least 3 years of accounts; Orion has 0. Borrowings not reported."],
  ["Free cash flow per share growth needs at least 3 years of figures; 2 available.", "It takes at least 3 years of figures; Orion has 2."],
  ["EPS growth is not meaningful when the first year is zero or negative.", "There is no growth rate to give when the first year was zero or a loss."],
  ["Not reported.", "Not reported."],
])("says %s plainly", (stored, shown) => expect(gapReason(stored)).toBe(shown));

it.each([
  ["Stored annual statements", "From its annual accounts"],
  ["Stored annual statements: positive in FY2023 and not in FY2026, scored at the bottom", "From its annual accounts: positive in FY2023 and not in FY2026, so it gets no marks"],
  ["the price is at or below the bear value, so there is no downside to it; scored at the top anchor", "the price is at or below the bear value, so there is no downside to it, so it gets full marks"],
  ["against the price $2.00, -31.6% a year. Used as forecast: Not enough resolved forecasts to learn from yet (0 expected returns resolved; 3 needed). Less your required return of 10%.", "against the price $2.00, \u221231.6% a year. Orion has too few past forecasts to adjust this by yet. Less your required return of 10%."],
  ["The price is higher than the value at any of them, so this is scored at the bottom.", "The price is higher than the value at any of them, so it gets no marks."],
])("says where a figure came from: %s", (stored, shown) => expect(measuredReason(stored)).toBe(shown));

it("takes claim numbers out of a reason", () => {
  expect(withoutClaimMarks("Revenue US$10m [C1] at a 40% margin [C3] (Annual Report, 18 Aug 2026).")).toBe("Revenue US$10m at a 40% margin (Annual Report, 18 Aug 2026).");
  expect(withoutClaimMarks("In line with consensus (research C1, C8, C10). As expected (C7).")).toBe("In line with consensus. As expected.");
});
