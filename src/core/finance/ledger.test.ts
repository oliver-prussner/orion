import { describe, expect, it } from "vitest";
import { plainDate } from "./dates";
import { toDecimal as d } from "./decimal";
import { holdingsFromParcels, LedgerError, replayLedger, type LedgerEvent } from "./ledger";
import { money } from "./money";

// Golden tests: every expected value below was worked out by hand (shown in
// the comments) before the engine was run. Made-up securities "A", "B", "US".

const aud = (v: string) => money(v, "AUD");
const day = plainDate;

const history: LedgerEvent[] = [
  // Parcel 1: 100 x $10.00 + $10 brokerage = cost $1,010.
  { id: "t1", type: "buy", date: day("2025-01-10"), securityId: "A", quantity: d(100), amount: aud("1000"), fees: aud("10") },
  // Parcel 2: 50 x $12.00 + $10 brokerage = cost $610.
  { id: "t2", type: "buy", date: day("2025-06-10"), securityId: "A", quantity: d(50), amount: aud("600"), fees: aud("10") },
  // Fully franked dividend $75 with $32.14 franking credit.
  { id: "t3", type: "dividend", date: day("2025-09-01"), securityId: "A", amount: aud("75"), frankingCredit: aud("32.14") },
  // Sell 120 x $15.00 = $1,800 less $20 brokerage = $1,780 proceeds.
  { id: "t4", type: "sell", date: day("2026-02-15"), securityId: "A", quantity: d(120), amount: aud("1800"), fees: aud("20") },
  // 2-for-1 split: 30 remaining units become 60, cost unchanged.
  { id: "t5", type: "split", date: day("2026-03-01"), securityId: "A", from: d(1), to: d(2) },
  // Scrip takeover: 60 A for 15 B (1 B per 4 A), cost and date carried over.
  { id: "t6", type: "takeover", date: day("2026-04-01"), securityId: "A", quantity: d(60), newSecurityId: "B", newQuantity: d(15) },
];

describe("replayLedger (golden)", () => {
  const result = replayLedger("AUD", history);

  it("uses the oldest parcels first and splits proceeds by units sold", () => {
    expect(result.realisedGains.map((g) => ({ ...g, quantity: g.quantity.toString(), costBase: g.costBase.toString(), proceeds: g.proceeds.toFixed(6), gain: g.gain.toFixed(6) }))).toEqual([
      // Parcel 1 whole: proceeds 1,780 x 100/120 = 1,483.333333; gain 1,483.333333 - 1,010 = 473.333333; 401 days.
      { saleEventId: "t4", securityId: "A", sourceEventId: "t1", acquiredOn: "2025-01-10", disposedOn: "2026-02-15", quantity: "100", costBase: "1010", proceeds: "1483.333333", gain: "473.333333", daysHeld: 401 },
      // 20 of parcel 2: cost 610 x 20/50 = 244; proceeds the remaining 296.666667; gain 52.666667; 250 days.
      { saleEventId: "t4", securityId: "A", sourceEventId: "t2", acquiredOn: "2025-06-10", disposedOn: "2026-02-15", quantity: "20", costBase: "244", proceeds: "296.666667", gain: "52.666667", daysHeld: 250 },
    ]);
    // The parts add up to the proceeds exactly, with no rounding drift.
    const total = result.realisedGains.reduce((t, g) => t.plus(g.proceeds), d(0));
    expect(total.toString()).toBe("1780");
  });

  it("carries the remaining parcel through the split and the takeover", () => {
    // 30 units, cost 610 - 244 = 366; split to 60; exchanged for 15 B, still acquired 2025-06-10.
    expect(result.parcels.map((p) => [p.securityId, p.sourceEventId, p.acquiredOn, p.quantity.toString(), p.costBase.toString()])).toEqual([
      ["B", "t2", "2025-06-10", "15", "366"],
    ]);
    expect(holdingsFromParcels(result.parcels).map((h) => [h.securityId, h.quantity.toString(), h.costBase.toString(), h.firstAcquiredOn])).toEqual([
      ["B", "15", "366", "2025-06-10"],
    ]);
  });

  it("records dividend income with franking and the cash moved", () => {
    expect(result.income.map((i) => [i.eventId, i.gross.toString(), i.frankingCredit.toString()])).toEqual([["t3", "75", "32.14"]]);
    // -1,010 - 610 + 75 + 1,800 - 20 = 235.
    expect(result.cash.get("AUD")?.toString()).toBe("235");
  });
});

describe("replayLedger rules", () => {
  it("converts foreign trades to the base currency at the recorded rate", () => {
    // 10 x US$100 + US$5 brokerage at 1 USD = 1.5 AUD: cost A$1,507.50.
    const r = replayLedger("AUD", [
      { id: "u1", type: "buy", date: day("2026-01-05"), securityId: "US", quantity: d(10), amount: money("1000", "USD"), fees: money("5", "USD"), fxRate: d("1.5") },
    ]);
    expect(r.parcels[0]?.costBase.toString()).toBe("1507.5");
    expect(r.cash.get("USD")?.toString()).toBe("-1005");
  });

  it("splits several parcels in one sale and keeps the remainder's cost exact", () => {
    // 3 parcels of 1 unit at $1, $2, $4 (no brokerage); sell 2 for $9: gains (4.5-1) and (4.5-2).
    const r = replayLedger("AUD", [
      { id: "a", type: "buy", date: day("2026-01-01"), securityId: "A", quantity: d(1), amount: aud("1"), fees: aud("0") },
      { id: "b", type: "buy", date: day("2026-01-02"), securityId: "A", quantity: d(1), amount: aud("2"), fees: aud("0") },
      { id: "c", type: "buy", date: day("2026-01-03"), securityId: "A", quantity: d(1), amount: aud("4"), fees: aud("0") },
      { id: "s", type: "sell", date: day("2026-01-04"), securityId: "A", quantity: d(2), amount: aud("9"), fees: aud("0") },
    ]);
    expect(r.realisedGains.map((g) => g.gain.toString())).toEqual(["3.5", "2.5"]);
    expect(r.parcels.map((p) => p.sourceEventId)).toEqual(["c"]);
  });

  it("fails loudly on impossible or unsupported histories", () => {
    const buy: LedgerEvent = { id: "b", type: "buy", date: day("2026-01-02"), securityId: "A", quantity: d(10), amount: aud("100"), fees: aud("0") };
    const cases: [LedgerEvent[], RegExp][] = [
      [[buy, { id: "s", type: "sell", date: day("2026-01-03"), securityId: "A", quantity: d(11), amount: aud("1"), fees: aud("0") }], /only 10 are held/],
      [[buy, { id: "e", type: "deposit", date: day("2026-01-01"), amount: aud("5") }], /before the previous transaction/],
      [[{ ...buy, amount: money("100", "USD"), fees: money("0", "USD") }], /needs an exchange rate/],
      [[buy, { id: "k", type: "takeover", date: day("2026-01-05"), securityId: "A", quantity: d(5), newSecurityId: "B", newQuantity: d(1) }], /partial takeovers/],
      [[buy, { id: "k", type: "takeover", date: day("2026-01-05"), securityId: "A", quantity: d(10), newSecurityId: "B", newQuantity: d(1), cash: aud("3") }], /cash component/],
      [[{ id: "x", type: "split", date: day("2026-01-05"), securityId: "Z", from: d(1), to: d(2) }], /not held/],
    ];
    for (const [events, message] of cases) {
      expect(() => replayLedger("AUD", events)).toThrow(LedgerError);
      expect(() => replayLedger("AUD", events)).toThrow(message);
    }
  });
});
