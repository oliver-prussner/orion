import { describe, expect, it } from "vitest";
import { plainDate } from "./dates";
import { toDecimal } from "./decimal";
import type { Parcel } from "./ledger";
import { saleEffect, type TaxYearSoFar } from "./sale-check";

const d = toDecimal;
const parcel = (acquiredOn: string, quantity: number, costBase: number): Parcel => ({ securityId: "s", sourceEventId: acquiredOn, acquiredOn: plainDate(acquiredOn), quantity: d(quantity), costBase: d(costBase) });
const year = (discountable = 0, other = 0, losses = 0): TaxYearSoFar => ({ discountableGains: d(discountable), otherGains: d(other), losses: d(losses) });
const OLD = parcel("2024-02-01", 100, 1000); // $10 each
const NEW = parcel("2026-03-10", 100, 1200); // $12 each, discount from 11 March 2027
const sell = (units: number, over: Partial<Parameters<typeof saleEffect>[0]> = {}) => saleEffect({ units: d(units), unitValue: d(20), parcels: [NEW, OLD], asOf: plainDate("2027-01-02"), year: year(), ...over });

describe("saleEffect", () => {
  it("sells the oldest first and halves only what is past 12 months", () => {
    // 150 units at $20 = $3,000. 100 old: 2,000 - 1,000 = 1,000. 50 new: 1,000 - 600 = 400.
    const r = sell(150);
    expect([r.proceeds, r.costBase, r.gain, r.discountableGain, r.undiscountedGain].map(String)).toEqual(["3000", "1600", "1400", "1000", "400"]);
    expect(r.tax!.addedToTaxableGains.toString()).toBe("900"); // 500 + 400
    // From 11 March all of it is halved: 700, so 200 less. Same tax year.
    expect(r.wait).toMatchObject({ until: "2027-03-11", days: 68, nextTaxYear: false, underNewRules: false });
    expect([r.wait!.addedToTaxableGains, r.wait!.lessTaxable].map(String)).toEqual(["700", "200"]);
    expect(sell(100).wait).toBeNull();
  });

  it("counts losses already made, which make waiting worthless when they cover the gain", () => {
    const r = sell(150, { year: year(0, 0, 2000) });
    expect([r.tax!.addedToTaxableGains, r.tax!.lossesUsed].map(String)).toEqual(["0", "1400"]);
    expect(r.wait).toBeNull();
    // Losses of 400 come off the new shares' gain first: 500 left either way is 1,000 / 2.
    const part = sell(150, { year: year(0, 0, 400) });
    expect([part.tax!.addedToTaxableGains, part.wait].map(String)).toEqual(["500", "null"]);
  });

  it("lets a loss take away from the year's gains and carries the rest", () => {
    // 100 old at $4: 400 - 1,000 = -600. The year has 500 of other gains: 500 less taxable, 100 carried.
    const r = sell(100, { unitValue: d(4), year: year(0, 500) });
    expect([r.gain, r.tax!.addedToTaxableGains, r.tax!.extraLossToCarry].map(String)).toEqual(["-600", "-500", "100"]);
    expect(r.wait).toBeNull();
  });

  it("starts a later tax year with only the losses left over", () => {
    const late = parcel("2026-09-01", 100, 1000); // discount from 2 September 2027, in the next tax year
    // This year: 300 other gains and 500 losses, so 200 unused. Now: 1,000 more other gains, 800 taxable.
    // Next year: 1,000 - 200 = 800, halved to 400.
    const r = sell(100, { parcels: [late], year: year(0, 300, 500) });
    expect(r.tax!.addedToTaxableGains.toString()).toBe("800");
    expect(r.wait).toMatchObject({ until: "2027-09-02", nextTaxYear: true, underNewRules: true });
    expect([r.wait!.addedToTaxableGains, r.wait!.lessTaxable].map(String)).toEqual(["400", "400"]);
  });

  it("works out no tax from 1 July 2027, and refuses more than is held", () => {
    const r = sell(150, { asOf: plainDate("2027-07-01") });
    expect([r.tax, r.wait, r.gain.toString()]).toEqual([null, null, "1400"]);
    expect(sell(150, { asOf: plainDate("2027-06-30") }).tax!.addedToTaxableGains.toString()).toBe("700");
    expect(() => sell(201)).toThrow(RangeError);
    expect(() => sell(0)).toThrow(RangeError);
  });
});
