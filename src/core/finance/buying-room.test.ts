import { describe, expect, it } from "vitest";
import { buyingRoom } from "./buying-room";
import { toDecimal as d } from "./decimal";
import { checkPolicy, PolicyError, type PolicyPosition } from "./policy";

// Hand-worked; made-up tickers. AAA 1,000 and BBB 3,000 (Materials), CCC 6,000 (Financials). Total 10,000.
const p = (label: string, value: string, sector: string | null, extra: Partial<PolicyPosition> = {}): PolicyPosition => ({ securityId: label, label, value: d(value), sector, speculative: false, ...extra });
const held = [p("AAA", "1000", "Materials"), p("BBB", "3000", "Materials"), p("CCC", "6000", "Financials")];
const limits = { maxPositionPercent: d(20), maxSectorPercent: d(50), maxSpeculativePercent: d(10) };
const rooms = (r: ReturnType<typeof buyingRoom>) => r.rules.map((x) => [x.rule, x.label, x.nowPercent.toFixed(1), x.room.toFixed(2)]);

describe("buyingRoom (D-200)", () => {
  it("finds the most that fits under each limit, tightest first", () => {
    // AAA: (2,000 - 1,000) / 0.8 = 1,250. Materials: (5,000 - 4,000) / 0.5 = 2,000.
    const r = buyingRoom(held, p("AAA", "0", "Materials"), limits);
    expect(rooms(r)).toEqual([["max_position", "AAA", "10.0", "1250.00"], ["max_sector", "Materials", "40.0", "2000.00"]]);
    expect(r.most!.toFixed(2)).toBe("1250.00");
    expect([r.unknown, r.firstPurchase]).toEqual([[], false]);
    // Exactly that much holds the limit (2,250 of 11,250 = 20%); a dollar more breaks it.
    const after = (x: string) => checkPolicy({ ...limits, maxSectorPercent: null, maxSpeculativePercent: null }, [p("AAA", "1000", "Materials"), p("AAA", x, "Materials"), p("DDD", "9000", "Other", { fund: true })])[0]!.status;
    expect([after("1250"), after("1251")]).toEqual(["holds", "breaks"]);
  });

  it("counts shares that move together as one, and gives none when over", () => {
    // AAA with BBB: 4,000 is already 40%, over 20%. CCC alone is over as well.
    const r = buyingRoom(held, p("AAA", "0", "Materials"), limits, [["AAA", "BBB"]]);
    expect(rooms(r)[0]).toEqual(["max_moves_together", "AAA + BBB", "40.0", "0.00"]);
    expect(buyingRoom(held, p("CCC", "0", "Financials"), limits).most!.toFixed(2)).toBe("0.00");
    // A group without the candidate does not matter.
    expect(buyingRoom(held, p("AAA", "0", "Materials"), limits, [["BBB", "CCC"]]).rules).toHaveLength(2);
  });

  it("names limits it cannot work out, and counts speculative ideas together", () => {
    const r = buyingRoom(held, p("NEW", "0", null, { speculative: null }), limits);
    // (2,000 - 0) / 0.8 = 2,500.
    expect([rooms(r), r.unknown]).toEqual([[["max_position", "NEW", "0.0", "2500.00"]], ["max_sector", "max_speculative"]]);
    // (1,000 - 0) / 0.9 = 1,111.11.
    expect(buyingRoom(held, p("NEW", "0", "Energy", { speculative: true }), limits).most!.toFixed(2)).toBe("1111.11");
  });

  it("names holdings that may belong under the same limit but have no sector or risk recorded", () => {
    const some = [...held, p("DDD", "500", null, { speculative: null }), p("FND", "500", null, { fund: true, speculative: null })];
    const byRule = (c: PolicyPosition) => Object.fromEntries(buyingRoom(some, c, limits).rules.map((x) => [x.rule, x.notCounted]));
    expect(byRule(p("NEW", "0", "Energy", { speculative: true }))).toEqual({ max_position: [], max_sector: ["DDD"], max_speculative: ["DDD"] });
    // Not a risky idea itself: only the sector could be affected.
    expect(byRule(p("NEW", "0", "Energy"))).toEqual({ max_position: [], max_sector: ["DDD"] });
  });

  it("leaves a fund out of the single-company limit and has no limit at 100%", () => {
    expect(buyingRoom(held, p("FND", "0", null, { fund: true, speculative: null }), limits)).toMatchObject({ most: null, rules: [], unknown: [] });
    expect(buyingRoom(held, p("AAA", "0", "Materials"), { maxPositionPercent: d(100), maxSectorPercent: null, maxSpeculativePercent: null }).most).toBeNull();
  });

  it("says when nothing is held yet, and refuses a limit that makes no sense", () => {
    expect(buyingRoom([], p("AAA", "0", "Materials"), limits)).toMatchObject({ firstPurchase: true });
    expect(() => buyingRoom(held, p("AAA", "0", "Materials"), { ...limits, maxPositionPercent: d(0) })).toThrow(PolicyError);
  });
});
