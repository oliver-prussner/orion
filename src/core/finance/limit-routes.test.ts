import { describe, expect, it } from "vitest";
import { plainDate } from "./dates";
import { toDecimal } from "./decimal";
import { estimateSale, limitRoutes } from "./limit-routes";
import type { Parcel } from "./ledger";
import type { PolicyLimits, PolicyPosition } from "./policy";

const d = toDecimal;
const asOf = plainDate("2027-01-02");
const limits: PolicyLimits = { maxPositionPercent: d(20), maxSectorPercent: d(35), maxSpeculativePercent: null };
const pos = (label: string, value: number, sector: string | null = null, extra: Partial<PolicyPosition> = {}): PolicyPosition => ({ securityId: label, label, value: d(value), sector, speculative: null, ...extra });
const parcel = (acquiredOn: string, quantity: number, costBase: number): Parcel => ({ securityId: "AAA", sourceEventId: acquiredOn, acquiredOn: plainDate(acquiredOn), quantity: d(quantity), costBase: d(costBase) });
const run = (positions: PolicyPosition[], more: Partial<Parameters<typeof limitRoutes>[0]> = {}) => limitRoutes({ limits, positions, asOf, parcels: new Map(), unitValues: new Map(), ...more });

describe("limitRoutes", () => {
  it("gives nothing when no limit is broken", () => {
    expect(run([pos("AAA", 20, "Energy"), pos("FUND", 80, null, { fund: true })])).toEqual([]);
  });

  it("works out selling, keeping cash and adding for one company", () => {
    // 4,000 of 10,000 at a 20% limit: sell 2,000; or sell 2,500 into cash (1,500 of 7,500); or add 10,000 (4,000 of 20,000).
    const [r, ...rest] = run([pos("AAA", 4000, "Energy"), pos("FUND", 6000, null, { fund: true })], { limits: { ...limits, maxSectorPercent: null } });
    expect(rest).toEqual([]);
    expect(r).toMatchObject({ rule: "max_position", label: "AAA", percentAfterCompanies: null, sale: null });
    expect(r!.sellAndReinvest.toString()).toBe("2000");
    expect(r!.sellAndKeepCash).toEqual({ status: "works", amount: d(2500) });
    expect(r!.addElsewhere.toString()).toBe("10000");
  });

  it("shares the cash route between two companies that are both over", () => {
    // AAA 3,000 and BBB 2,500 of 10,000. The fund's 4,500 becomes 60%, so the total is 7,500 and each ends at 1,500.
    const routes = run([pos("AAA", 3000), pos("BBB", 2500), pos("FUND", 4500, null, { fund: true })], { limits: { ...limits, maxSectorPercent: null } });
    expect(routes.map((r) => [r.label, r.sellAndKeepCash])).toEqual([
      ["AAA", { status: "works", amount: d(1500) }],
      ["BBB", { status: "works", amount: d(1000) }],
    ]);
  });

  it("says when keeping the cash pushes another company over", () => {
    // Without the sold part the total is 4,000 / 0.8 = 5,000, and BBB's 1,500 is 30% of it.
    const [r] = run([pos("AAA", 6000), pos("BBB", 1500), pos("FUND", 2500, null, { fund: true })], { limits: { ...limits, maxSectorPercent: null } });
    expect(r!.sellAndKeepCash).toEqual({ status: "others_go_over", labels: ["BBB"] });
  });

  it("says when selling cannot do it because nothing else is held", () => {
    const [r] = run([pos("AAA", 1000)], { limits: { ...limits, maxSectorPercent: null } });
    expect(r!.sellAndKeepCash).toEqual({ status: "impossible" });
  });

  it("shows what a sector is left at once each company is back at its own limit", () => {
    // Energy is 5,000 + 1,800 of 10,000 = 68%. With AAA at 2,000 it is 38%.
    const routes = run([pos("AAA", 5000, "Energy"), pos("BBB", 1800, "Energy"), pos("FUND", 3200, null, { fund: true })]);
    expect(routes.map((r) => r.rule)).toEqual(["max_position", "max_sector"]);
    expect(routes[1]!.members).toEqual(["AAA", "BBB"]);
    expect(routes[1]!.sellAndReinvest.toString()).toBe("3300");
    expect(routes[1]!.percentAfterCompanies!.toString()).toBe("38");
    expect(routes[1]!.sale).toBeNull();
  });

  it("counts a company held in two accounts once, and never a fund, for the company limit", () => {
    const routes = run([pos("AAA", 1500), pos("AAA", 1500), pos("FUND", 7000, null, { fund: true })], { limits: { ...limits, maxSectorPercent: null } });
    expect(routes.map((r) => [r.label, r.sellAndReinvest.toString()])).toEqual([["AAA", "1000"]]);
  });

  it("covers speculative ideas and holdings that move together", () => {
    const positions = [pos("AAA", 1500, null, { speculative: true }), pos("BBB", 1500, null, { speculative: true }), pos("FUND", 7000, null, { fund: true })];
    const routes = run(positions, { limits: { maxPositionPercent: d(20), maxSectorPercent: null, maxSpeculativePercent: d(10) }, movesTogether: [["AAA", "BBB", "FUND"]] });
    expect(routes.map((r) => [r.rule, r.label, r.sellAndReinvest.toString()])).toEqual([
      ["max_moves_together", "AAA + BBB", "1000"],
      ["max_speculative", "Speculative ideas", "2000"],
    ]);
  });
});

describe("estimateSale", () => {
  it("sells the oldest parcels first and splits the gain at 12 months", () => {
    // 2,005 at 10.00 is 201 shares: 100 bought for 500 (gain 500, past 12 months), 101 of 200 bought for 1,600 (1,010 - 808 = 202).
    const s = estimateSale(d(2005), d(10), [parcel("2026-06-01", 200, 1600), parcel("2025-01-10", 100, 500)], asOf)!;
    expect([s.units, s.unitsHeld, s.gain, s.discountableGain].map(String)).toEqual(["201", "300", "702", "500"]);
    expect(s.allDiscountableFrom).toBe("2027-06-02");
  });

  it("gives no date when everything sold is past 12 months or sold at a loss", () => {
    expect(estimateSale(d(100), d(10), [parcel("2025-01-10", 100, 500)], asOf)!.allDiscountableFrom).toBeNull();
    const loss = estimateSale(d(100), d(10), [parcel("2026-06-01", 100, 2000)], asOf)!;
    expect([loss.gain.toString(), loss.discountableGain.toString(), loss.allDiscountableFrom]).toEqual(["-100", "0", null]);
  });

  it("never sells more than is held, and needs a price", () => {
    expect(estimateSale(d(5000), d(10), [parcel("2025-01-10", 100, 500)], asOf)!.units.toString()).toBe("100");
    expect(estimateSale(d(5000), d(0), [parcel("2025-01-10", 100, 500)], asOf)).toBeNull();
  });
});
