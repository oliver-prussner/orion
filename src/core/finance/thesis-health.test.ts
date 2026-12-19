import { describe, expect, it } from "vitest";
import { toDecimal as d } from "./decimal";
import { evaluateMetric, pillarHealth, thesisHealth } from "./thesis-health";

describe("thesis health (#191)", () => {
  it("compares a metric with its threshold, inclusive", () => {
    expect(evaluateMetric(d("0.15"), "at_least", d("0.15"))).toBe("pass");
    expect(evaluateMetric(d("0.149"), "at_least", d("0.15"))).toBe("fail");
    expect(evaluateMetric(d("2.5"), "at_most", d("3"))).toBe("pass");
    expect(evaluateMetric(d("3.01"), "at_most", d("3"))).toBe("fail");
    expect(evaluateMetric(null, "at_most", d("3"))).toBe("unknown");
  });

  it("rates a pillar by its worst indicator", () => {
    expect(pillarHealth(["pass", "pass"])).toBe("intact");
    expect(pillarHealth(["pass", "unknown"])).toBe("watch");
    expect(pillarHealth(["unknown", "fail"])).toBe("broken");
    expect(pillarHealth([])).toBe("watch");
  });

  it("rates the thesis by its worst pillar", () => {
    expect(thesisHealth(["intact", "intact"])).toBe("intact");
    expect(thesisHealth(["intact", "watch"])).toBe("watch");
    expect(thesisHealth(["watch", "broken", "intact"])).toBe("broken");
    expect(thesisHealth([])).toBeNull();
  });
});
