import { describe, expect, it } from "vitest";
import { currency } from "./currency";
import { plainDate } from "./dates";
import { toDecimal } from "./decimal";
import { combineValuationSummaries, holdingWeights, summariseValuation } from "./snapshot";
import type { HoldingValue } from "./valuation";

const AUD = currency("AUD");
const USD = currency("USD");
const priced = (securityId: string, costBase: string, marketValue: string): HoldingValue => ({
  securityId,
  quantity: toDecimal(1),
  costBase: toDecimal(costBase),
  price: { close: toDecimal(marketValue), currency: AUD, date: plainDate("2026-12-15") },
  marketValue: toDecimal(marketValue),
  unrealisedGain: toDecimal(marketValue).minus(costBase),
});
const unpriced = (securityId: string, costBase: string): HoldingValue => ({
  securityId,
  quantity: toDecimal(1),
  costBase: toDecimal(costBase),
  price: null,
  marketValue: null,
  unrealisedGain: null,
});

describe("summariseValuation", () => {
  it("totals priced holdings and keeps unpriced cost apart (hand-worked)", () => {
    const s = summariseValuation(AUD, { holdings: [priced("A", "1000", "1250"), priced("B", "500", "400"), unpriced("C", "300")] });
    expect(s.holdings).toBe(3);
    expect(s.priced).toBe(2);
    expect(s.pricedValue.toFixed(2)).toBe("1650.00"); // 1,250 + 400
    expect(s.pricedCostBase.toFixed(2)).toBe("1500.00"); // 1,000 + 500
    expect(s.unrealisedGain.toFixed(2)).toBe("150.00");
    expect(s.unrealisedReturn!.toFixed(4)).toBe("0.1000"); // 150 / 1,500
    expect(s.unpricedCostBase.toFixed(2)).toBe("300.00");
    expect(s.costBase.toFixed(2)).toBe("1800.00");
    expect(s.complete).toBe(false);
  });

  it("is complete with every holding priced, and has no return when nothing is priced", () => {
    expect(summariseValuation(AUD, { holdings: [priced("A", "10", "12")] }).complete).toBe(true);
    const none = summariseValuation(AUD, { holdings: [unpriced("A", "10")] });
    expect(none.unrealisedReturn).toBeNull();
    expect(none.pricedValue.toFixed(2)).toBe("0.00");
    const empty = summariseValuation(AUD, { holdings: [] });
    expect(empty.complete).toBe(true);
    expect(empty.costBase.toFixed(2)).toBe("0.00");
  });
});

describe("combineValuationSummaries", () => {
  it("adds accounts in the same currency (hand-worked)", () => {
    const a = summariseValuation(AUD, { holdings: [priced("A", "1000", "1100"), unpriced("C", "50")] });
    const b = summariseValuation(AUD, { holdings: [priced("B", "200", "150")] });
    const c = combineValuationSummaries(AUD, [a, b]);
    expect(c.holdings).toBe(3);
    expect(c.priced).toBe(2);
    expect(c.pricedValue.toFixed(2)).toBe("1250.00");
    expect(c.unrealisedGain.toFixed(2)).toBe("50.00"); // 1,250 - 1,200
    expect(c.unrealisedReturn!.toFixed(6)).toBe("0.041667"); // 50 / 1,200
    expect(c.costBase.toFixed(2)).toBe("1250.00"); // 1,200 + 50
    expect(c.complete).toBe(false);
  });

  it("refuses to mix currencies", () => {
    const usd = summariseValuation(USD, { holdings: [] });
    expect(() => combineValuationSummaries(AUD, [usd])).toThrow(/USD/);
  });
});

describe("holdingWeights", () => {
  it("shares of the priced value, largest first (hand-worked)", () => {
    const w = holdingWeights({ holdings: [priced("A", "1", "250"), priced("B", "1", "750"), unpriced("C", "999")] });
    expect(w.map((x) => [x.securityId, x.weight.toFixed(2)])).toEqual([
      ["B", "0.75"],
      ["A", "0.25"],
    ]);
    expect(holdingWeights({ holdings: [unpriced("C", "1")] })).toEqual([]);
  });
});
