import { describe, expect, it } from "vitest";
import { capitalGainsSummary, discountEligibleFrom } from "./capital-gains";
import { plainDate } from "./dates";
import { Decimal } from "./decimal";
import type { Parcel, RealisedGain } from "./ledger";

const d = plainDate;
const D = (n: number | string) => new Decimal(n);
const gain = (securityId: string, acquiredOn: string, disposedOn: string, amount: number): RealisedGain => ({
  saleEventId: `s-${disposedOn}`,
  securityId,
  sourceEventId: `b-${acquiredOn}`,
  acquiredOn: d(acquiredOn),
  disposedOn: d(disposedOn),
  quantity: D(10),
  costBase: D(1000),
  proceeds: D(1000 + amount),
  gain: D(amount),
  daysHeld: 0,
});
const parcel = (securityId: string, acquiredOn: string): Parcel => ({ securityId, sourceEventId: acquiredOn, acquiredOn: d(acquiredOn), quantity: D(10), costBase: D(100) });

// Hand-worked. FY2025: a 300 loss, carried forward. FY2026: 1,000 discountable (held 13 months), 200 not (held 2 months),
// a 100 loss. Losses 100 + 300 brought forward = 400: 200 off the non-discountable gain, 200 off the discountable,
// whose remaining 800 is halved: net 400, all 300 brought forward used. FY2027 (to date): nothing.
const summary = capitalGainsSummary({
  asOf: d("2026-12-20"),
  gains: [
    gain("A", "2024-06-01", "2025-03-01", -300),
    gain("B", "2024-09-01", "2025-10-01", 1000),
    gain("C", "2025-12-01", "2026-02-01", 200),
    gain("A", "2025-01-01", "2026-03-01", -100),
    gain("Z", "2026-01-01", "2027-01-05", 999), // after today: ignored
  ],
  parcels: [parcel("P", "2026-01-15"), parcel("Q", "2025-06-01"), parcel("R", "2026-06-01"), parcel("S", "2026-03-01")],
  unitValues: new Map([["P", D(12)]]),
});

describe("capital gains by financial year", () => {
  it("qualifies a sale for the discount from the day after the first anniversary", () => {
    expect(discountEligibleFrom(d("2025-01-01"))).toBe("2026-01-02");
  });

  it("carries losses forward and applies them to non-discountable gains first", () => {
    expect(summary.currentFinancialYear).toBe(2027);
    expect(
      summary.years.map((y) => [y.financialYear, y.discountableGains, y.otherGains, y.losses, y.lossesBroughtForward, y.lossesBroughtForwardUsed, y.netCapitalGain, y.lossesCarriedForward].map(String)),
    ).toEqual([
      ["2025", "0", "0", "300", "0", "0", "0", "300"],
      ["2026", "1000", "200", "100", "300", "300", "400", "0"],
      ["2027", "0", "0", "0", "0", "0", "0", "0"],
    ]);
  });

  it("lists each disposal with whether it qualified", () => {
    const fy2026 = summary.years[1]!.disposals;
    expect(fy2026.map((x) => [x.securityId, x.discountEligible])).toEqual([
      ["B", true],
      ["C", false],
      // A loss: held 14 months, which matters only for gains.
      ["A", true],
    ]);
  });

  it("flags open parcels that qualify within 90 days, soonest first", () => {
    expect(summary.nearingDiscount.map((p) => [p.securityId, p.eligibleOn, p.daysToGo, p.unrealisedGain === null ? null : String(p.unrealisedGain)])).toEqual([
      ["P", "2027-01-16", 27, "20"],
      ["S", "2027-03-02", 72, null],
    ]);
  });

  it("is empty with no disposals", () => {
    expect(capitalGainsSummary({ asOf: d("2026-12-20"), gains: [], parcels: [], unitValues: new Map() }).years).toEqual([]);
  });
});
