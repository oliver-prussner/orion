import { describe, expect, it } from "vitest";
import { toDecimal as d, type PolicyRuleResult } from "@/core/finance";
import type { AccountSnapshot } from "./snapshot";
import { portfolioPolicyCheck, rankRules, ruleText } from "./policy-rules";

// Made-up tickers and values.
const result = (rule: PolicyRuleResult["rule"], status: PolicyRuleResult["status"], limit: string, actual: string | null, offenders: string[] = []): PolicyRuleResult => ({
  rule,
  status,
  limitPercent: d(limit),
  actualPercent: actual === null ? null : d(actual),
  offenders,
});

describe("portfolio rules (#236)", () => {
  it("ranks rules worst first, then in the policy's order", () => {
    const ranked = rankRules([
      result("max_position", "holds", "20", "12"),
      result("max_sector", "holds", "35", "34"),
      result("max_speculative", "breaks", "25", "31", ["ZZB"]),
    ]);
    expect(ranked.map((r) => [r.result.rule, r.level])).toEqual([
      ["max_speculative", "over"],
      ["max_sector", "near"],
      ["max_position", "within"],
    ]);
    const unknownFirst = rankRules([result("max_position", "holds", "20", "5"), result("max_sector", "unknown", "35", "10", ["ZZA"])]);
    expect(unknownFirst.map((r) => r.level)).toEqual(["unknown", "within"]);
  });

  it("describes each level in one line", () => {
    const [over, near, within] = rankRules([
      result("max_position", "breaks", "20", "41.26", ["ZZA"]),
      result("max_sector", "holds", "35", "33.04"),
      result("max_speculative", "holds", "25", "9"),
    ]);
    expect(ruleText(over!)).toBe("Largest position: over the 20% limit at 41.3% (ZZA)");
    expect(ruleText(near!)).toBe("Largest sector: 33%, close to the 35% limit");
    expect(ruleText(within!)).toBe("Speculative ideas combined: 9%, within the 25% limit");
    const [unknown] = rankRules([result("max_speculative", "unknown", "25", null, ["ZZA", "ZZB"])]);
    expect(ruleText(unknown!)).toBe("Speculative ideas combined: unknown, no risk tier recorded for ZZA, ZZB");
  });

  it("checks the whole portfolio once per security, exempts funds from the single-company limit and names unpriced holdings", () => {
    const holding = (securityId: string, marketValue: string | null) => ({ securityId, marketValue: marketValue === null ? null : d(marketValue) });
    const account = (holdings: ReturnType<typeof holding>[]) => ({ valuation: { holdings } }) as unknown as AccountSnapshot;
    const securities = new Map([
      ["a", { ticker: "ZZA" }],
      ["b", { ticker: "ZZB" }],
      ["etf", { ticker: "ZZE", type: "etf" }],
      ["c", { ticker: "ZZC" }],
    ]);
    // ZZA 3,000 across two accounts (30%), ZZB 1,000 (10%), ZZE fund 6,000 (60%, exempt), ZZC unpriced.
    const { results, unpriced } = portfolioPolicyCheck(
      { maxPositionPercent: d(25), maxSectorPercent: null, maxSpeculativePercent: d(15) },
      [account([holding("a", "2000"), holding("etf", "6000")]), account([holding("a", "1000"), holding("b", "1000"), holding("c", null)])],
      securities,
      new Map(),
      new Map([
        ["a", false],
        ["b", true],
        ["etf", false],
      ]),
    );
    expect(results.map((r) => [r.rule, r.status, r.actualPercent?.toFixed(1), r.offenders])).toEqual([
      ["max_position", "breaks", "30.0", ["ZZA"]],
      ["max_speculative", "holds", "10.0", []],
    ]);
    expect(unpriced).toEqual(["ZZC"]);
  });
});
