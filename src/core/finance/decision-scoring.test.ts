import { describe, expect, it } from "vitest";
import { toDecimal } from "./decimal";
import { scoreDecision, summariseDecisions } from "./decision-scoring";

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
    expect(summariseDecisions([]).hitRate).toBeNull();
  });
});
