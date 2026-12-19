import { describe, expect, it } from "vitest";
import { toDecimal } from "./decimal";
import { scoreDecision, summariseDecisions, tradeFriction } from "./decision-scoring";

describe("scoreDecision", () => {
  it("says a buy helped when the security beat the benchmark", () => {
    const s = scoreDecision("buy", "0.15", "0.05");
    expect(s.excessReturn.toString()).toBe("0.1");
    expect(s.helped).toBe(true);
    expect(scoreDecision("hold", "-0.2", "0.05").helped).toBe(false);
  });

  it("says a sell or pass helped when the security did worse than the benchmark", () => {
    expect(scoreDecision("sell", "-0.2", "0.05").helped).toBe(true);
    expect(scoreDecision("pass", "0.3", "0.05").helped).toBe(false);
  });

  it("gives no verdict for a watch or a tie", () => {
    expect(scoreDecision("watch", "0.3", "0.05").helped).toBeNull();
    expect(scoreDecision("buy", "0.05", "0.05").helped).toBeNull();
  });
});

describe("scoring net of brokerage (#256)", () => {
  it("charges a buy's brokerage against its excess return, which can flip a marginal verdict", () => {
    // 5.5% against 5%: +0.5 points gross; 1% brokerage leaves -0.5 points.
    const s = scoreDecision("buy", "0.055", "0.05", "0.01");
    expect(s.excessReturn.toString()).toBe("0.005");
    expect(s.helped).toBe(true);
    expect(s.netExcessReturn.toString()).toBe("-0.005");
    expect(s.helpedNet).toBe(false);
  });

  it("makes a sell help only if the security fell behind by more than it cost to sell", () => {
    // -1% against +1%: -2 points gross (helped); with 3% brokerage +1 point (did not).
    const s = scoreDecision("sell", "-0.01", "0.01", "0.03");
    expect(s.helped).toBe(true);
    expect(s.netExcessReturn.toString()).toBe("0.01");
    expect(s.helpedNet).toBe(false);
  });

  it("leaves the score unchanged without a matched trade and refuses impossible brokerage", () => {
    const s = scoreDecision("hold", "0.2", "0.05");
    expect(s.friction).toBeNull();
    expect(s.netExcessReturn.toString()).toBe("0.15");
    expect(s.helpedNet).toBe(true);
    expect(() => scoreDecision("buy", "0.1", "0", "1")).toThrow(/Brokerage/);
  });

  it("works out brokerage as a share of the value traded", () => {
    // Made-up trades: 19.95 + 10 on 2,000 + 1,000 = 0.9983...%.
    expect(tradeFriction([{ amount: "2000", fees: "19.95" }, { amount: "1000", fees: "10" }])!.toFixed(6)).toBe("0.009983");
    expect(tradeFriction([])).toBeNull();
  });
});

describe("summariseDecisions", () => {
  it("counts decisions that helped among those with a verdict", () => {
    const r = summariseDecisions([
      { action: "buy", helped: true, excessReturn: toDecimal("0.1") },
      { action: "pass", helped: false, excessReturn: toDecimal("0.25") },
      { action: "sell", helped: true, excessReturn: toDecimal("-0.25") },
      { action: "watch", helped: null, excessReturn: toDecimal("0.25") },
    ]);
    expect(r.scored).toBe(3);
    expect(r.helped).toBe(2);
    expect(r.hitRate!.toFixed(6)).toBe("0.666667");
    expect(r.helpedNet).toBe(2);
    expect(summariseDecisions([]).hitRate).toBeNull();
    expect(summariseDecisions([{ action: "buy", helped: true, helpedNet: false, excessReturn: toDecimal("0.005") }])).toMatchObject({ helped: 1, helpedNet: 0 });
  });
});
