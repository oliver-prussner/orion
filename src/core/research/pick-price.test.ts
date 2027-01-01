import { describe, expect, it } from "vitest";
import { plainDate, toDecimal, type Decimal, type OpportunityVerdict } from "@/core/finance";
import { findPickPrice, pickPriceSentence } from "./pick-price";

const verdict = (score: Decimal, action: OpportunityVerdict["action"], reasons: string[] = []): OpportunityVerdict => ({ score, capped: false, action, reasons });
/** Made up: scores 50 at a price of 100 and one point more for every 1 the price falls, so 65 is reached at 85. */
const falling = (action: (score: Decimal) => OpportunityVerdict["action"], reasons: string[] = []) => (price: Decimal) => {
  const score = toDecimal(150).minus(price);
  return verdict(score, action(score), reasons);
};
const buyAtCutoff = (score: Decimal) => (score.greaterThanOrEqualTo(65) ? ("buy_candidate" as const) : ("wait_for_price" as const));

describe("findPickPrice", () => {
  it("finds the highest price that clears the bar", () => {
    const r = findPickPrice(toDecimal(100), falling(buyAtCutoff));
    if (r.kind !== "at") throw new Error(r.kind);
    // 85 is the exact answer and one of the steps tried, so nothing above it clears.
    expect(r.price.toFixed(2)).toBe("85.00");
    expect(r.fall.toFixed(2)).toBe("0.15");
  });

  it("narrows an answer between two steps to within 0.2%, never above it", () => {
    // From 98 the score is 52 and reaches 65 at 85, a fall of 13.27%, between the 10% and 15% steps.
    const r = findPickPrice(toDecimal(98), falling(buyAtCutoff));
    if (r.kind !== "at") throw new Error(r.kind);
    expect(r.price.lessThanOrEqualTo(85)).toBe(true);
    expect(r.price.greaterThan("84.8")).toBe(true);
  });

  it("says so when it is already good enough", () => {
    expect(findPickPrice(toDecimal(80), falling(buyAtCutoff))).toEqual({ kind: "now" });
  });

  it("says a lower price is not enough when a hard rule blocks it, with the best score and the reason", () => {
    const r = findPickPrice(toDecimal(100), falling(() => "wait_for_price", ["Not a buy candidate yet: no accepted case against."]));
    if (r.kind !== "not_by_price") throw new Error(r.kind);
    // The deepest price tried is 50, where the score is 100.
    expect(r.bestScore?.toFixed(0)).toBe("100");
    expect(r.reasons).toEqual(["Not a buy candidate yet: no accepted case against."]);
  });

  it("has no best score when there is not enough evidence to score", () => {
    const none: OpportunityVerdict = { score: null, capped: false, action: "insufficient_evidence", reasons: ["Not enough evidence to score this opportunity."] };
    expect(findPickPrice(toDecimal(100), () => none)).toEqual({ kind: "not_by_price", bestScore: null, reasons: none.reasons });
  });
});

describe("pickPriceSentence", () => {
  const at = { price: toDecimal(20), priceDate: plainDate("2026-12-28"), currency: "AUD" };
  it("says the price, or why price is not the answer", () => {
    expect(pickPriceSentence({ ...at, result: { kind: "at", price: toDecimal(17), fall: toDecimal("0.15") } })).toBe("Becomes one of Orion's picks at about $17.00, 15% below the price of $20.00 on 2026-12-28, if nothing else changes.");
    expect(pickPriceSentence({ ...at, result: { kind: "now" } })).toContain("Good enough");
    expect(pickPriceSentence({ ...at, result: { kind: "not_by_price", bestScore: null, reasons: ["No case against."] } })).toContain("No case against.");
    expect(pickPriceSentence(null)).toContain("Not known");
  });
});
