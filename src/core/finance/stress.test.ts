import { describe, expect, it } from "vitest";
import { currency } from "./currency";
import { toDecimal as d } from "./decimal";
import { exposures, foreignMoveForBaseMove, presetScenarios, stressTest, type StressHolding } from "./stress";

// Hand-worked golden values. Made-up holdings, values in AUD.
const holdings: StressHolding[] = [
  { securityId: "au1", country: "AU", currency: currency("AUD"), type: "stock", value: d("6000") },
  { securityId: "us1", country: "US", currency: currency("USD"), type: "stock", value: d("3000") },
  { securityId: "etf", country: "AU", currency: currency("AUD"), type: "etf", value: d("1000") },
];

describe("stressTest (golden)", () => {
  it("applies the market move in local currency and then the currency move", () => {
    // AU -10%, US -20%, USD -10% against AUD:
    // au1 6000 x 0.9 = 5400; us1 3000 x 0.8 x 0.9 = 2160; etf 1000 x 0.9 = 900. Total 8460, change -1540 = -15.4%.
    const r = stressTest("AUD", holdings, { id: "t", name: "t", description: "", markets: { AU: d("-0.1"), US: d("-0.2") }, currencies: { USD: d("-0.1"), AUD: d("0.5") } });
    expect(r.holdings.map((h) => h.after.toString())).toEqual(["5400", "2160", "900"]);
    expect([r.before.toString(), r.after.toString(), r.change.toString(), r.changeFraction!.toString()]).toEqual(["10000", "8460", "-1540", "-0.154"]);
  });

  it("lets a security override its market and uses otherMarkets for the rest", () => {
    // etf -50% (override): 500; au1 and us1 at otherMarkets -10%: 5400 and 2700. Total 8600.
    const r = stressTest("AUD", holdings, { id: "t", name: "t", description: "", markets: {}, otherMarkets: d("-0.1"), securities: { etf: d("-0.5") } });
    expect(r.after.toString()).toBe("8600");
    expect(stressTest("AUD", [], { id: "e", name: "e", description: "", markets: {} }).changeFraction).toBeNull();
    expect(() => stressTest("AUD", holdings, { id: "bad", name: "bad", description: "", markets: {}, otherMarkets: d("-1.5") })).toThrow(RangeError);
  });
});

describe("foreignMoveForBaseMove", () => {
  it("turns an AUD move into the foreign currency's move in AUD", () => {
    // 1/1.15 - 1 = -0.130434...; 1/0.85 - 1 = 0.176470...
    expect(foreignMoveForBaseMove(d("0.15")).toFixed(6)).toBe("-0.130435");
    expect(foreignMoveForBaseMove(d("-0.15")).toFixed(6)).toBe("0.176471");
    expect(() => foreignMoveForBaseMove(d("-1"))).toThrow(RangeError);
  });

  it("presets: AUD up 15% cuts the US holding by 13.04%", () => {
    const audUp = presetScenarios(["USD"]).find((s) => s.id === "aud-up-15")!;
    // us1 3000 / 1.15 = 2608.695652; others unchanged. Total 9608.695652.
    expect(stressTest("AUD", holdings, audUp).after.toFixed(6)).toBe("9608.695652");
  });
});

describe("exposures", () => {
  it("weights by country, largest first", () => {
    expect(exposures(holdings, (h) => h.country).map((e) => [e.key, e.value.toString(), e.weight.toString()])).toEqual([
      ["AU", "7000", "0.7"],
      ["US", "3000", "0.3"],
    ]);
  });
});
