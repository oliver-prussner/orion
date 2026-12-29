import { describe, expect, it } from "vitest";
import { plainDate, toDecimal, type SubFactorInput } from "@/core/finance";
import type { ReturnAdjustment } from "@/core/predictions/track-record";
import type { PriceOutput } from "@/core/valuation/inputs";
import { opportunityFacts, type OpportunityFactsInput, type OpportunityValuation } from "./opportunity-inputs";

// Made-up figures, checked by hand.
const price: PriceOutput = {
  price: "12",
  priceDate: "2026-06-01",
  marginOfSafety: "0",
  upside: "0",
  entryPrice: "9",
  position: "between",
  impliedReturn: null,
  bearUpside: "0",
  bullUpside: "0",
  reverse: { revenueGrowth: { implied: "0.08", entered: "0.10", gap: "-0.02", monotonic: true }, ebitMargin: { error: "n/a" } },
  expectedReturns: [{ years: 3, expectedValue: "13.31", annualReturn: "0.03513963176913126" }],
  expectedReturnsMethod: 2,
};
const valuation: OpportunityValuation = { method: "dcf", versionNumber: 4, asOf: plainDate("2026-06-01"), currency: "AUD", bearValue: "8", bullValue: "16", price };
const adjusted: ReturnAdjustment = { status: "adjusted", basis: "dcf", count: 5, bias: toDecimal("-0.06"), credibility: toDecimal(5).dividedBy(15), shift: toDecimal("-0.02"), note: "Read lower." };
const closes = Array.from({ length: 210 }, (_, i) => ({ date: plainDate(`2026-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`), close: toDecimal(i < 10 ? 50 : 8) }));
const base: OpportunityFactsInput = {
  valuation,
  // Newer than the valuation's own price, same currency: the score uses it.
  latestClose: { date: plainDate("2026-12-01"), close: toDecimal(10), currency: "AUD" },
  closes,
  requiredReturnPercent: toDecimal(9),
  adjustment: adjusted,
  claims: { publishedOn: plainDate("2026-11-20"), sourced: 20, confirmed: 3, awaiting: 7, looked: 12, lookedOn: plainDate("2026-11-25") },
  trading: {
    // 25 days: the newest 20 trade 1,000 shares at 10, the older five a million.
    days: Array.from({ length: 25 }, (_, i) => ({ date: plainDate(`2026-11-${String(i + 1).padStart(2, "0")}`), close: toDecimal(10), volume: toDecimal(i < 5 ? 1_000_000 : 1_000) })),
    currency: "AUD",
    position: { value: toDecimal(2_500), how: "the most your 20% limit for one holding allows today" },
  },
};
const value = (i: SubFactorInput | undefined) => (i?.kind === "metric" ? i.value.toFixed(6) : null);

describe("opportunityFacts", () => {
  it("measures how much of the research was checked and how easily the shares trade (D-087)", () => {
    const f = opportunityFacts(base);
    // 3 confirmed + 7 supported of 20.
    expect(value(f.inputs.claims_checked)).toBe("0.500000");
    expect(f.inputs.claims_checked?.evidence).toMatchObject({ asOf: "2026-11-25" });
    // 1,000 x 10 = 10,000 a day against 2,500.
    expect(value(f.inputs.liquidity_multiple)).toBe("4.000000");
    expect(f.inputs.liquidity_multiple?.evidence).toMatchObject({ asOf: "2026-11-25" });
  });

  it("leaves both out, saying why, rather than scoring what nobody has looked at", () => {
    const none = opportunityFacts({ ...base, claims: { ...base.claims!, confirmed: 0, awaiting: 0, looked: 0, lookedOn: null }, trading: { ...base.trading, days: base.trading.days.slice(0, 19) } });
    expect(none.inputs.claims_checked).toBeUndefined();
    expect(none.gaps.claims_checked).toBe("None of the 20 sourced claims in the accepted research has been checked against its source yet.");
    expect(none.gaps.liquidity_multiple).toBe("Only 19 days with a price and the number of shares traded; 20 needed.");
    // Every check failed is a known zero.
    expect(value(opportunityFacts({ ...base, claims: { ...base.claims!, confirmed: 0, awaiting: 0 } }).inputs.claims_checked)).toBe("0.000000");
    const noPosition = opportunityFacts({ ...base, claims: null, trading: { ...base.trading, position: { gap: "Orion has no priced holdings to size a position against." } } });
    expect(noPosition.gaps).toMatchObject({ claims_checked: "No accepted research yet.", liquidity_multiple: "Orion has no priced holdings to size a position against." });
  });

  it("scores a price beyond any believable growth at the bottom, and one below it at the top (D-106)", () => {
    const at = (priceBeyond: "above" | "below" | null) => opportunityFacts({ ...base, marketImplied: { priceDate: plainDate("2026-12-01"), growth: { error: "No growth fits.", priceBeyond }, growthSentence: "At 10 no revenue growth fits the price." } });
    expect(value(at("above").inputs.growth_gap)).toBe("-1.000000");
    expect(at("above").inputs.growth_gap?.evidence.source).toContain("scored at the bottom");
    expect(value(at("below").inputs.growth_gap)).toBe("1.000000");
    expect(at(null).inputs.growth_gap).toBeUndefined();
    expect(at(null).gaps.growth_gap).toBe("No growth fits.");
  });

  it("measures each factor at today's price and reads the return through the record", () => {
    const f = opportunityFacts(base);
    // (13.31 / 10)^(1/3) - 1 = 10%; less 2 points from the record = 8%; less 9% required = -1%.
    expect(f.expectedReturn3y?.toFixed(6)).toBe("0.080000");
    expect(value(f.inputs.excess_return_3y)).toBe("-0.010000");
    expect(f.belowRequiredReturn).toBe(true);
    expect(f.inputs.excess_return_3y?.evidence.source).toContain("dcf, 5 resolved");
    // Downside to 8 is 20%, upside to 16 is 60%: 3 times.
    expect(value(f.inputs.bear_loss)).toBe("0.200000");
    expect(value(f.inputs.upside_to_downside)).toBe("3.000000");
    // Base growth 10% against 8% implied.
    expect(value(f.inputs.growth_gap)).toBe("0.020000");
    // The newest 200 closes are all 8 (the ten oldest, at 50, fall outside): 10 / 8.
    expect(value(f.inputs.price_to_200d)).toBe("1.250000");
    expect(f.inputs.bear_loss?.evidence.asOf).toBe("2026-12-01");
    expect(Object.keys(f.gaps)).toEqual([]);
  });

  it("uses the forecast unchanged when there is no record, and the valuation's price when the close is in another currency", () => {
    const f = opportunityFacts({ ...base, adjustment: { status: "no_record", note: "Not enough." }, latestClose: { date: plainDate("2026-12-01"), close: toDecimal(10), currency: "USD" } });
    // At the stored price of 12: (13.31 / 12)^(1/3) - 1 = 3.5140%.
    expect(f.expectedReturn3y?.toFixed(6)).toBe("0.035140");
    expect(f.inputs.excess_return_3y?.evidence.source).toContain("Used as forecast: Not enough.");
    expect(f.inputs.bear_loss?.evidence.asOf).toBe("2026-06-01");
  });

  it("scores upside at the top when the price is at or below the bear value", () => {
    const f = opportunityFacts({ ...base, latestClose: { date: plainDate("2026-12-01"), close: toDecimal(7), currency: "AUD" } });
    expect(value(f.inputs.bear_loss)).toBe("0.000000");
    expect(value(f.inputs.upside_to_downside)).toBe("8.000000");
  });

  it("says why factors are left out", () => {
    const explorer = opportunityFacts({ ...base, valuation: { ...valuation, method: "risked_nav" }, requiredReturnPercent: null, closes: closes.slice(0, 50) });
    expect(explorer.gaps.growth_gap).toMatch(/Explorer/);
    expect(explorer.gaps.excess_return_3y).toMatch(/required return/);
    expect(explorer.gaps.price_to_200d).toMatch(/Only 50/);
    expect(explorer.belowRequiredReturn).toBe(false);
    const none = opportunityFacts({ ...base, valuation: null });
    expect(Object.keys(none.inputs).sort()).toEqual(["claims_checked", "liquidity_multiple", "price_to_200d"]);
    expect(none.gaps.bear_loss).toBe("No valuation yet.");
  });
});
