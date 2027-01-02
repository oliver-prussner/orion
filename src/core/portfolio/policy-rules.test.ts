import { describe, expect, it } from "vitest";
import { plainDate, toDecimal as d, type LimitRoute, type PolicyRuleResult } from "@/core/finance";
import type { AccountSnapshot } from "./snapshot";
import { belowRequiredReturn, belowRequiredText, portfolioPolicyCheck, rankRules, overLimitsHeadline, routeText, ruleText } from "./policy-rules";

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
    expect(ruleText(over!)).toBe("Largest position: 41.3%, over the 20% limit (ZZA)");
    expect(overLimitsHeadline({ status: "checked", suggested: true, rules: [over!, near!] } as never)).toBe("Over the limits Orion suggests. Largest position: 41.3%, over the 20% limit (ZZA).");
    expect(overLimitsHeadline({ status: "checked", suggested: false, rules: [near!] } as never)).toBeNull();
    expect(ruleText(near!)).toBe("Largest sector: 33%, close to the 35% limit");
    expect(ruleText(within!)).toBe("Speculative ideas combined: 9%, within the 25% limit");
    const [unknown] = rankRules([result("max_speculative", "unknown", "25", null, ["ZZA", "ZZB"])]);
    expect(ruleText(unknown!)).toBe("Speculative ideas combined: unknown. No risk level for ZZA, ZZB yet: it is set in the valuation");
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

describe("routeText (D-184)", () => {
  const route: LimitRoute = {
    rule: "max_position",
    label: "ZZA",
    limitPercent: d(20),
    actualPercent: d(40),
    members: ["ZZA"],
    sellAndReinvest: d("2000"),
    sellAndKeepCash: { status: "works", amount: d("2500") },
    addElsewhere: d("10000"),
    percentAfterCompanies: null,
    sale: { units: d(200), unitsHeld: d(400), gain: d("702"), discountableGain: d("500"), allDiscountableFrom: plainDate("2027-06-02") },
  };

  it("writes the three routes for one company with its capital gain", () => {
    expect(routeText(route, "AUD")).toEqual({
      sell: "Sell 200 of 400 ZZA shares, about $2,000, and put the money into other investments that have room.",
      gain: "That sale would make a capital gain of about $702 before brokerage. So far $500 of it is on shares held past 12 months; from 2027-06-02 all of it would be.",
      keepCash: "If you keep the money as cash, it takes about $2,500, because your limits count investments only.",
      add: "Or sell nothing and add about $10,000 of new money to other investments that have room.",
      after: null,
    });
  });

  it("calls a loss a loss and says nothing of the discount", () => {
    expect(routeText({ ...route, sale: { ...route.sale!, gain: d(-50), discountableGain: d(0), allDiscountableFrom: null } }, "AUD").gain).toBe("That sale would make a capital loss of about $50 before brokerage.");
  });

  it("names every company in a sector without choosing one", () => {
    const text = routeText(
      { ...route, rule: "max_sector", label: "Energy", members: ["ZZA", "ZZB"], sale: null, limitPercent: d(35), percentAfterCompanies: d("38.24"), sellAndKeepCash: { status: "others_go_over", labels: ["Health Care"] } },
      "AUD",
    );
    expect(text.sell).toBe("Sell about $2,000 of ZZA and ZZB between them, and put the money into other sectors.");
    expect(text.gain).toBeNull();
    expect(text.keepCash).toBe("If you keep the money as cash, Health Care would go over the limit too, because your limits count investments only.");
    expect(text.after).toBe("With each company back at its own limit, this would be 38.2%, still over.");
  });
});

describe("holdings expected to return less than required (D-207)", () => {
  const positions = [
    { securityId: "a", label: "ZZA", value: d(300) },
    { securityId: "a", label: "ZZA", value: d(300) },
    { securityId: "b", label: "ZZB", value: d(300) },
    { securityId: "c", label: "ZZC", value: d(100) },
  ];
  const valued = (expectedReturn: string | null, downside: string | null = null) => ({ expectedReturn: expectedReturn === null ? null : d(expectedReturn), downside: downside === null ? null : d(downside), valuedOn: plainDate("2027-01-02") });
  const expected = new Map([["a", valued("0.0681", "0.5506")], ["b", valued("0.10")], ["c", valued("-0.02")]]);

  it("names them largest first, adding up accounts, and leaves out what reaches the bar or has no valuation", () => {
    const found = belowRequiredReturn(d(10), positions, expected, []);
    expect(found.map((b) => [b.label, b.sharePercent.toFixed(0)])).toEqual([["ZZA", "60"], ["ZZC", "10"]]);
    expect(belowRequiredText(found[0]!, false)).toBe("Your valuation expects it to return about 6.8% a year over 3 years, below the 10% you require. In its bad case it falls 55%. It is 60% of what you own.");
    expect(belowRequiredText(found[1]!, true)).toBe("Your valuation expects it to lose about 2% a year over 3 years, below the 10% Orion suggests asking for. It is 10% of what you own.");
    expect(belowRequiredReturn(null, positions, expected, [])).toEqual([]);
    expect(belowRequiredReturn(d(10), positions, new Map([["a", valued(null)]]), [])).toEqual([]);
  });

  it("is settled by a decision since the valuation, not by an older one or by only watching", () => {
    const decided = (action: string, decidedOn: string) => belowRequiredReturn(d(10), positions, expected, [{ securityId: "a", action, decidedOn }]).map((b) => b.label);
    expect(decided("hold", "2027-01-02")).toEqual(["ZZC"]);
    expect(decided("hold", "2027-01-01")).toEqual(["ZZA", "ZZC"]);
    expect(decided("watch", "2027-01-03")).toEqual(["ZZA", "ZZC"]);
  });
});
