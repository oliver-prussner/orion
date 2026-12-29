import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import type { FirstLook } from "@/core/research/first-looks";
import { lookAgainLine, lookValueLine } from "./first-looks";

// Made-up company.
const TODAY = plainDate("2027-01-10");
const look: FirstLook = {
  exchangeCode: "ASX",
  ticker: "MADE",
  companyName: "Made Up Ltd",
  lookedOn: plainDate("2027-01-09"),
  currency: "AUD",
  price: toDecimal("0.835"),
  priceDate: plainDate("2027-01-08"),
  values: { bear: toDecimal("0.5"), base: toDecimal("1.0855"), bull: toDecimal("2") },
  verdict: "on_hold",
  reason: "Made up.",
  lookAgainBelow: toDecimal("0.7"),
  lookAgainWhen: "results in February.",
};

describe("first look sentences", () => {
  it("says the rough value against the price then", () => {
    // 1.0855 / 0.835 - 1 = 0.3
    expect(lookValueLine(look, TODAY)).toBe("Rough value $0.50 to $2.00, middle $1.09: 30% above its price of $0.835 on 8 Jan.");
    expect(lookValueLine({ ...look, values: null }, TODAY)).toBe("Not valued. Its price was $0.835 on 8 Jan.");
  });

  it("says when to look again, or nothing", () => {
    expect(lookAgainLine(look)).toBe("Look again at $0.70 or less, or on this news: results in February.");
    expect(lookAgainLine({ ...look, lookAgainBelow: null, lookAgainWhen: null })).toBeNull();
  });
});
