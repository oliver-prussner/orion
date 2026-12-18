import { describe, expect, it } from "vitest";
import { plainDate } from "./dates";
import { toDecimal as d } from "./decimal";
import type { LedgerEvent } from "./ledger";
import { missingLedgerEntries, type ReportedAction } from "./ledger-checks";
import { money } from "./money";

// Hand-worked expectations. Made-up securities "A" and "B".
const aud = (v: string) => money(v, "AUD");
const day = plainDate;

const events: LedgerEvent[] = [
  { id: "t1", type: "buy", date: day("2025-01-10"), securityId: "A", quantity: d(100), amount: aud("1000"), fees: aud("10") },
  // Dividend recorded on its pay date.
  { id: "t2", type: "dividend", date: day("2025-03-27"), securityId: "A", amount: aud("50") },
  { id: "t3", type: "buy", date: day("2025-06-10"), securityId: "A", quantity: d(50), amount: aud("600"), fees: aud("10") },
  { id: "t4", type: "sell", date: day("2026-02-15"), securityId: "A", quantity: d(150), amount: aud("1800"), fees: aud("20") },
  { id: "t5", type: "buy", date: day("2026-05-01"), securityId: "B", quantity: d(10), amount: aud("100"), fees: aud("0") },
];

const dividend = (securityId: string, exDate: string, payDate: string | null, amount: string): ReportedAction => ({
  securityId,
  type: "dividend",
  exDate: day(exDate),
  payDate: payDate ? day(payDate) : null,
  amount: d(amount),
  currency: "AUD",
});

describe("missingLedgerEntries", () => {
  it("flags a dividend paid while held with no ledger entry, with the expected amount", () => {
    const actions = [
      dividend("A", "2025-03-06", "2025-03-27", "0.50"), // recorded (t2)
      dividend("A", "2025-09-04", "2025-09-25", "0.60"), // held 150 then: missing, 150 x 0.60 = 90
      dividend("A", "2026-03-05", "2026-03-26", "0.70"), // sold everything on 15 Feb: not held
      dividend("B", "2026-04-20", "2026-05-10", "1.00"), // bought after the ex-date: not entitled
    ];
    const missing = missingLedgerEntries("AUD", events, actions, day("2026-12-18"));
    expect(missing.map((m) => [m.action.exDate, m.unitsHeld.toString(), m.expectedAmount?.toString()])).toEqual([["2025-09-04", "150", "90"]]);
  });

  it("waits until two weeks have passed since the pay date (or 45 days after the ex-date without one)", () => {
    const paid = dividend("B", "2026-11-20", "2026-12-10", "1.00");
    expect(missingLedgerEntries("AUD", events, [paid], day("2026-12-24"))).toEqual([]);
    expect(missingLedgerEntries("AUD", events, [paid], day("2026-12-25"))).toHaveLength(1);
    const noPayDate = dividend("B", "2026-10-01", null, "1.00"); // assumed paid 15 Nov, checked from 30 Nov
    expect(missingLedgerEntries("AUD", events, [noPayDate], day("2026-11-29"))).toEqual([]);
    expect(missingLedgerEntries("AUD", events, [noPayDate], day("2026-11-30"))[0]?.expectedAmount?.toString()).toBe("10");
  });

  it("flags a split while held unless one is recorded within two weeks", () => {
    const split: ReportedAction = { securityId: "B", type: "split", exDate: day("2026-08-03") };
    expect(missingLedgerEntries("AUD", events, [split], day("2026-12-18")).map((m) => m.unitsHeld.toString())).toEqual(["10"]);
    const withSplit: LedgerEvent[] = [...events, { id: "t6", type: "split", date: day("2026-08-10"), securityId: "B", from: d(1), to: d(2) }];
    expect(missingLedgerEntries("AUD", withSplit, [split], day("2026-12-18"))).toEqual([]);
    // Ex-dates after asOf are not checked.
    expect(missingLedgerEntries("AUD", events, [{ ...split, exDate: day("2027-01-04") }], day("2026-12-18"))).toEqual([]);
  });
});
