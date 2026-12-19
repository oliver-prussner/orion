import { describe, expect, it } from "vitest";
import { toDecimal as d } from "./decimal";
import { checkPolicy, PolicyError, type PolicyPosition } from "./policy";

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
