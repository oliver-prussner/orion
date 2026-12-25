import { describe, expect, it } from "vitest";
import { toDecimal as d } from "./decimal";
import { checkPolicy, policyRuleLevel, PolicyError, type PolicyPosition, type PolicyRuleResult } from "./policy";

// Hand-worked; made-up tickers.
const pos = (label: string, value: string, sector: string | null, speculative: boolean | null = false, securityId = label): PolicyPosition => ({
  securityId,
  label,
  value: d(value),
  sector,
  speculative,
});
const none = { maxPositionPercent: null, maxSectorPercent: null, maxSpeculativePercent: null };

describe("checkPolicy (#189)", () => {
  // Total 10,000: AAA 4,000 (40%), BBB 3,000 (30%), CCC 2,000 (20%), DDD 1,000 (10%).
  // Sectors: Materials = AAA + CCC = 60%, Financials = BBB 30%, Energy = DDD 10%.
  // Speculative: CCC + DDD = 30%.
  const book = [
    pos("AAA", "4000", "Materials"),
    pos("BBB", "3000", "Financials"),
    pos("CCC", "2000", "Materials", true),
    pos("DDD", "1000", "Energy", true),
  ];

  it("flags positions above the limit and reports the largest share", () => {
    const [r] = checkPolicy({ ...none, maxPositionPercent: d(25) }, book);
    expect([r!.rule, r!.status, r!.actualPercent!.toFixed(2), r!.offenders]).toEqual(["max_position", "breaks", "40.00", ["AAA", "BBB"]]);
    expect(checkPolicy({ ...none, maxPositionPercent: d(40) }, book)[0]!.status).toBe("holds");
  });

  it("leaves funds out of the single-company limit but in the total", () => {
    // AAA as an ETF: largest company is BBB at 3,000 of 10,000 = 30%.
    const [r] = checkPolicy({ ...none, maxPositionPercent: d(25) }, [{ ...book[0]!, fund: true }, ...book.slice(1)]);
    expect([r!.status, r!.actualPercent!.toFixed(2), r!.offenders]).toEqual(["breaks", "30.00", ["BBB"]]);
  });

  it("adds up a security held in two accounts", () => {
    // AAA 4,000 + 2,000 = 6,000 of 12,000 = 50%.
    const [r] = checkPolicy({ ...none, maxPositionPercent: d(45) }, [...book, pos("AAA", "2000", "Materials")]);
    expect([r!.status, r!.actualPercent!.toFixed(2), r!.offenders]).toEqual(["breaks", "50.00", ["AAA"]]);
  });

  it("checks sectors, and is unknown when a sector is missing and nothing breaks", () => {
    expect(checkPolicy({ ...none, maxSectorPercent: d(50) }, book)[0]).toMatchObject({ status: "breaks", offenders: ["Materials"] });
    expect(checkPolicy({ ...none, maxSectorPercent: d(60) }, book)[0]).toMatchObject({ status: "holds", offenders: [] });
    const gap = checkPolicy({ ...none, maxSectorPercent: d(60) }, [...book.slice(0, 3), pos("DDD", "1000", null, true)])[0]!;
    expect([gap.status, gap.offenders]).toEqual(["unknown", ["DDD"]]);
  });

  it("does not call a fund's missing sector or risk tier a gap, but counts what is recorded", () => {
    // 1,000 fund on the 10,000 book: speculative 3,000 of 11,000 = 27.27%, Materials 6,000 of 11,000 = 54.55%.
    const fund = { ...pos("ETF", "1000", null, null), fund: true };
    const limits = { ...none, maxSectorPercent: d(60), maxSpeculativePercent: d(30) };
    expect(checkPolicy(limits, [...book, fund]).map((r) => [r.rule, r.status, r.actualPercent!.toFixed(2)])).toEqual([
      ["max_sector", "holds", "54.55"],
      ["max_speculative", "holds", "27.27"],
    ]);
    // A fund recorded as speculative still counts: 4,000 of 11,000 = 36.36%.
    expect(checkPolicy(limits, [...book, { ...fund, speculative: true }])[1]).toMatchObject({ status: "breaks", offenders: ["CCC", "DDD", "ETF"] });
  });

  it("checks the speculative share, unknown while any tier is missing", () => {
    const r = checkPolicy({ ...none, maxSpeculativePercent: d(25) }, book)[0]!;
    expect([r.status, r.actualPercent!.toFixed(2), r.offenders]).toEqual(["breaks", "30.00", ["CCC", "DDD"]]);
    expect(checkPolicy({ ...none, maxSpeculativePercent: d(30) }, book)[0]!.status).toBe("holds");
    const gap = checkPolicy({ ...none, maxSpeculativePercent: d(30) }, [...book.slice(0, 3), pos("DDD", "1000", "Energy", null)])[0]!;
    expect([gap.status, gap.actualPercent, gap.offenders]).toEqual(["unknown", null, ["DDD"]]);
  });

  it("checks only limits that are set, and nothing for an empty portfolio", () => {
    expect(checkPolicy(none, book)).toEqual([]);
    expect(checkPolicy({ ...none, maxPositionPercent: d(10) }, [])).toEqual([]);
  });

  it("refuses limits outside 0 to 100 and negative values", () => {
    expect(() => checkPolicy({ ...none, maxPositionPercent: d(0) }, book)).toThrow(PolicyError);
    expect(() => checkPolicy({ ...none, maxSectorPercent: d(101) }, book)).toThrow(PolicyError);
    expect(() => checkPolicy(none, [pos("X", "-1", null)])).toThrow(PolicyError);
  });
});

describe("policyRuleLevel (#236)", () => {
  const rule = (status: PolicyRuleResult["status"], actual: string | null, limit = "20"): PolicyRuleResult => ({
    rule: "max_position",
    status,
    limitPercent: d(limit),
    actualPercent: actual === null ? null : d(actual),
    offenders: [],
  });

  it("is over when the rule breaks and unknown when it cannot be told", () => {
    expect(policyRuleLevel(rule("breaks", "25"))).toBe("over");
    expect(policyRuleLevel(rule("unknown", null))).toBe("unknown");
    expect(policyRuleLevel(rule("unknown", "19.5"))).toBe("unknown");
  });

  it("is near within 2 points of the limit, inclusive, and within below that", () => {
    // Limit 20%: 18.00% is exactly 2 points under, so near; 17.99% is within.
    expect(policyRuleLevel(rule("holds", "18"))).toBe("near");
    expect(policyRuleLevel(rule("holds", "20"))).toBe("near");
    expect(policyRuleLevel(rule("holds", "17.99"))).toBe("within");
    expect(policyRuleLevel(rule("holds", "17.99"), d("0.5"))).toBe("within");
    expect(policyRuleLevel(rule("holds", "19.6"), d("0.5"))).toBe("near");
    expect(policyRuleLevel(rule("holds", "19"), d(0))).toBe("within");
  });

  it("refuses a negative margin", () => {
    expect(() => policyRuleLevel(rule("holds", "10"), d(-1))).toThrow(PolicyError);
  });
});

describe("holdings that move together (portfolio risk)", () => {
  // Total 10,000: AAA 1,500, BBB 1,000, CCC 2,500, FFF (fund) 5,000. Limit 20%.
  const book: PolicyPosition[] = [pos("AAA", "1500", null), pos("BBB", "1000", null), pos("CCC", "2500", null), { ...pos("FFF", "5000", null), fund: true }];
  const limits = { ...none, maxPositionPercent: d(20) };

  it("holds a group to the single-company limit as one position, leaving funds out", () => {
    // AAA + BBB = 25% > 20%: breaks. CCC + FFF: FFF is a fund, so CCC stands alone and is not a group.
    const r = checkPolicy(limits, book, [["AAA", "BBB"], ["CCC", "FFF"]]).find((x) => x.rule === "max_moves_together")!;
    expect(r.status).toBe("breaks");
    expect(r.actualPercent!.toString()).toBe("25");
    expect(r.offenders).toEqual(["AAA + BBB"]);
  });

  it("is checked only when groups are given", () => {
    expect(checkPolicy(limits, book).map((x) => x.rule)).toEqual(["max_position"]);
    const r = checkPolicy(limits, book, []).find((x) => x.rule === "max_moves_together")!;
    expect([r.status, r.actualPercent!.toString()]).toEqual(["holds", "0"]);
  });
});
