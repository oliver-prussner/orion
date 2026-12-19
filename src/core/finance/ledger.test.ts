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
      [[buy, { id: "k", type: "takeover", date: day("2026-01-05"), securityId: "A", quantity: d(11), newSecurityId: "B", newQuantity: d(1) }], /only 10 are held/],
      [[buy, { id: "k", type: "takeover", date: day("2026-01-05"), securityId: "A", quantity: d(10), newSecurityId: "B", newQuantity: d(1), cash: aud("3") }], /market value/],
      [[{ id: "x", type: "split", date: day("2026-01-05"), securityId: "Z", from: d(1), to: d(2) }], /not held/],
    ];
    for (const [events, message] of cases) {
      expect(() => replayLedger("AUD", events)).toThrow(LedgerError);
      expect(() => replayLedger("AUD", events)).toThrow(message);
    }
  });
});

describe("capital returns (C7, #103)", () => {
  const buy = (id: string, date: string, quantity: number, cost: string): LedgerEvent => ({
    id, type: "buy", date: day(date), securityId: "R", quantity: d(quantity), amount: aud(cost), fees: aud("0"),
  });

  it("reduces each parcel's cost base by its share of the return (hand-worked)", () => {
    // 100 units cost 500, 300 units cost 900. Return of 0.50 per unit = 200: shares 50 and 150.
    const r = replayLedger("AUD", [
      buy("b1", "2024-01-10", 100, "500"),
      buy("b2", "2025-03-01", 300, "900"),
      { id: "c1", type: "capital_return", date: day("2025-06-01"), securityId: "R", amount: aud("200") },
    ]);
    expect(r.parcels.map((p) => [p.sourceEventId, p.quantity.toFixed(), p.costBase.toFixed(2)])).toEqual([
      ["b1", "100", "450.00"],
      ["b2", "300", "750.00"],
    ]);
    expect(r.realisedGains).toEqual([]);
    expect(r.cash.get("AUD")!.toFixed(2)).toBe("-1200.00");
  });

  it("records the amount above a parcel's cost base as a gain and leaves cost at zero (hand-worked)", () => {
    // 10 units cost 20 (bought 2024-01-10) and 10 units cost 80. Return of 60 = 30 each:
    // first parcel cost 20 → 0 with a 10 gain held 508 days; second 80 → 50.
    const r = replayLedger("AUD", [
      buy("b1", "2024-01-10", 10, "20"),
      buy("b2", "2024-06-01", 10, "80"),
      { id: "c1", type: "capital_return", date: day("2025-06-01"), securityId: "R", amount: aud("60") },
    ]);
    expect(r.parcels.map((p) => p.costBase.toFixed(2))).toEqual(["0.00", "50.00"]);
    expect(r.realisedGains).toHaveLength(1);
    const g = r.realisedGains[0]!;
    expect([g.saleEventId, g.sourceEventId, g.quantity.toFixed(), g.gain.toFixed(2), g.daysHeld]).toEqual(["c1", "b1", "0", "10.00", 508]);
  });

  it("refuses a return on a security not held, or a zero amount", () => {
    expect(() => replayLedger("AUD", [{ id: "c1", type: "capital_return", date: day("2025-06-01"), securityId: "R", amount: aud("1") }])).toThrow(LedgerError);
    expect(() =>
      replayLedger("AUD", [buy("b1", "2024-01-10", 1, "1"), { id: "c1", type: "capital_return", date: day("2025-06-01"), securityId: "R", amount: aud("0") }]),
    ).toThrow(/greater than zero/);
  });
});

describe("sold rights (C7, #102)", () => {
  const buy = (id: string, date: string, quantity: number, cost: string): LedgerEvent => ({
    id, type: "buy", date: day(date), securityId: "R", quantity: d(quantity), amount: aud(cost), fees: aud("0"),
  });

  it("records the whole amount as gains spread by units, dated from each parcel (hand-worked)", () => {
    // 100 units bought 2024-01-10 and 300 bought 2025-03-01; rights sold for 80 on 2025-06-01.
    // Shares 80 x 100/400 = 20 (508 days) and the remaining 60 (92 days). Cost bases unchanged.
    const r = replayLedger("AUD", [
      buy("b1", "2024-01-10", 100, "500"),
      buy("b2", "2025-03-01", 300, "900"),
      { id: "r1", type: "rights_sale", date: day("2025-06-01"), securityId: "R", amount: aud("80") },
    ]);
    expect(r.parcels.map((p) => [p.sourceEventId, p.quantity.toFixed(), p.costBase.toFixed(2)])).toEqual([
      ["b1", "100", "500.00"],
      ["b2", "300", "900.00"],
    ]);
    expect(r.realisedGains.map((g) => [g.saleEventId, g.sourceEventId, g.acquiredOn, g.quantity.toFixed(), g.costBase.toFixed(2), g.gain.toFixed(2), g.daysHeld])).toEqual([
      ["r1", "b1", "2024-01-10", "0", "0.00", "20.00", 508],
      ["r1", "b2", "2025-03-01", "0", "0.00", "60.00", 92],
    ]);
    expect(r.cash.get("AUD")!.toFixed(2)).toBe("-1320.00");
  });

  it("keeps the parts adding up to the amount exactly", () => {
    // Thirds: 10 / 3 = 3.333..., the last parcel takes the remainder.
    const r = replayLedger("AUD", [
      buy("b1", "2024-01-10", 1, "1"),
      buy("b2", "2024-02-10", 1, "1"),
      buy("b3", "2024-03-10", 1, "1"),
      { id: "r1", type: "rights_sale", date: day("2025-06-01"), securityId: "R", amount: aud("10") },
    ]);
    const total = r.realisedGains.reduce((t, g) => t.plus(g.gain), d(0));
    expect(total.toString()).toBe("10");
  });

  it("refuses rights on a security not held, or a zero amount", () => {
    expect(() => replayLedger("AUD", [{ id: "r1", type: "rights_sale", date: day("2025-06-01"), securityId: "R", amount: aud("1") }])).toThrow(/not held/);
    expect(() =>
      replayLedger("AUD", [buy("b1", "2024-01-10", 1, "1"), { id: "r1", type: "rights_sale", date: day("2025-06-01"), securityId: "R", amount: aud("0") }]),
    ).toThrow(/greater than zero/);
  });
});

describe("demergers (C7, #103)", () => {
  const buy = (id: string, date: string, quantity: number, cost: string): LedgerEvent => ({
    id, type: "buy", date: day(date), securityId: "P", quantity: d(quantity), amount: aud(cost), fees: aud("0"),
  });

  it("splits units and cost base, keeping acquisition dates (hand-worked)", () => {
    // 100 units cost 1,000 and 300 units cost 6,000; 1 child share per 4 held = 100 child shares,
    // shared 25 and 75. 20% of cost moves: 200 and 1,200.
    const r = replayLedger("AUD", [
      buy("b1", "2023-05-01", 100, "1000"),
      buy("b2", "2024-05-01", 300, "6000"),
      { id: "m1", type: "demerger", date: day("2025-02-01"), securityId: "P", newSecurityId: "C", newQuantity: d(100), costBaseShare: d("0.2") },
    ]);
    expect(r.parcels.map((p) => [p.securityId, p.sourceEventId, p.acquiredOn, p.quantity.toFixed(), p.costBase.toFixed(2)])).toEqual([
      ["P", "b1", "2023-05-01", "100", "800.00"],
      ["P", "b2", "2024-05-01", "300", "4800.00"],
      ["C", "b1", "2023-05-01", "25", "200.00"],
      ["C", "b2", "2024-05-01", "75", "1200.00"],
    ]);
    const total = r.parcels.reduce((sum, p) => sum.plus(p.costBase), d(0));
    expect(total.toFixed(2)).toBe("7000.00");
    expect(r.realisedGains).toEqual([]);
  });

  it("dates the new parcels from the demerger when roll-over is not chosen (hand-worked)", () => {
    // Same split as above, but without roll-over the 25 and 75 child shares count as acquired on 2025-02-01.
    const r = replayLedger("AUD", [
      buy("b1", "2023-05-01", 100, "1000"),
      buy("b2", "2024-05-01", 300, "6000"),
      { id: "m1", type: "demerger", date: day("2025-02-01"), securityId: "P", newSecurityId: "C", newQuantity: d(100), costBaseShare: d("0.2"), rollover: false },
    ]);
    expect(r.parcels.filter((p) => p.securityId === "C").map((p) => [p.sourceEventId, p.acquiredOn, p.quantity.toFixed(), p.costBase.toFixed(2)])).toEqual([
      ["m1", "2025-02-01", "25", "200.00"],
      ["m1", "2025-02-01", "75", "1200.00"],
    ]);
    expect(r.parcels.filter((p) => p.securityId === "P").map((p) => p.acquiredOn)).toEqual(["2023-05-01", "2024-05-01"]);
  });

  it("refuses a share outside 0 to 1, the same security, or a security not held", () => {
    const base = [buy("b1", "2023-05-01", 10, "10")];
    const m = (over: Partial<{ costBaseShare: string; newSecurityId: string; securityId: string }>): LedgerEvent => ({
      id: "m1", type: "demerger", date: day("2025-02-01"), securityId: over.securityId ?? "P", newSecurityId: over.newSecurityId ?? "C",
      newQuantity: d(1), costBaseShare: d(over.costBaseShare ?? "0.1"),
    });
    expect(() => replayLedger("AUD", [...base, m({ costBaseShare: "1.5" })])).toThrow(/between 0 and 1/);
    expect(() => replayLedger("AUD", [...base, m({ newSecurityId: "P" })])).toThrow(/different security/);
    expect(() => replayLedger("AUD", [...base, m({ securityId: "X" })])).toThrow(/not held/);
  });
});

describe("partial and part-cash takeovers (C7, #104)", () => {
  const buy = (id: string, date: string, quantity: number, cost: string): LedgerEvent => ({
    id, type: "buy", date: day(date), securityId: "T", quantity: d(quantity), amount: aud(cost), fees: aud("0"),
  });

  it("exchanges only the units given up, oldest parcels first (hand-worked)", () => {
    // 60 units cost 600 then 40 cost 800. 70 given up for 35 N: all of parcel 1 and 10 of parcel 2 (cost 200).
    const r = replayLedger("AUD", [
      buy("b1", "2024-01-02", 60, "600"),
      buy("b2", "2024-06-03", 40, "800"),
      { id: "k", type: "takeover", date: day("2025-02-01"), securityId: "T", quantity: d(70), newSecurityId: "N", newQuantity: d(35) },
    ]);
    expect(r.parcels.map((p) => [p.securityId, p.sourceEventId, p.quantity.toFixed(), p.costBase.toFixed(2), p.acquiredOn])).toEqual([
      ["T", "b2", "30", "600.00", "2024-06-03"],
      ["N", "b1", "30", "600.00", "2024-01-02"],
      ["N", "b2", "5", "200.00", "2024-06-03"],
    ]);
    expect(r.realisedGains).toEqual([]);
  });

  it("splits cost base between cash and shares when there is a gain (hand-worked)", () => {
    // 100 units cost 1,000. Paid 300 cash plus 50 N worth 900: cash fraction 300 / 1,200 = 25%.
    // Cash part: cost 250, proceeds 300, gain 50. Shares keep cost 750 and the original date.
    const r = replayLedger("AUD", [
      buy("b1", "2023-03-01", 100, "1000"),
      { id: "k", type: "takeover", date: day("2025-02-01"), securityId: "T", quantity: d(100), newSecurityId: "N", newQuantity: d(50), cash: aud("300"), newMarketValue: aud("900") },
    ]);
    expect(r.parcels.map((p) => [p.securityId, p.quantity.toFixed(), p.costBase.toFixed(2), p.acquiredOn])).toEqual([["N", "50", "750.00", "2023-03-01"]]);
    expect(r.realisedGains.map((g) => [g.costBase.toFixed(2), g.proceeds.toFixed(2), g.gain.toFixed(2), g.quantity.toFixed()])).toEqual([["250.00", "300.00", "50.00", "25"]]);
    expect(r.cash.get("AUD")!.toFixed(2)).toBe("-700.00");
  });

  it("treats a part-cash exchange at a loss as a full disposal with no roll-over (hand-worked)", () => {
    // Cost 1,000; 200 cash plus shares worth 500 = 700: loss of 300, new shares start at 500 on the takeover date.
    const r = replayLedger("AUD", [
      buy("b1", "2023-03-01", 100, "1000"),
      { id: "k", type: "takeover", date: day("2025-02-01"), securityId: "T", quantity: d(100), newSecurityId: "N", newQuantity: d(50), cash: aud("200"), newMarketValue: aud("500") },
    ]);
    expect(r.parcels.map((p) => [p.sourceEventId, p.costBase.toFixed(2), p.acquiredOn])).toEqual([["k", "500.00", "2025-02-01"]]);
    expect(r.realisedGains.map((g) => g.gain.toFixed(2))).toEqual(["-300.00"]);
  });

  it("tests roll-over per parcel: the gain parcel rolls over, the loss parcel is disposed of (hand-worked)", () => {
    // Parcel 1: 50 units cost 200. Parcel 2: 50 units cost 1,000. Whole takeover: 100 cash plus 50 N worth 900 = 1,000,
    // less than the total cost of 1,200, but the ATO tests each parcel. Each parcel gets half: 50 cash + 450 shares = 500.
    // Cash fraction 100 / 1,000 = 10%.
    // Parcel 1 (500 >= 200): roll-over. Cash part cost 20, proceeds 50, gain 30, 5 units. N parcel: 25 units, cost 180, 2023 date.
    // Parcel 2 (500 < 1,000): full disposal, proceeds 500, loss 500. N parcel: 25 units at market value 450, takeover date.
    const r = replayLedger("AUD", [
      buy("b1", "2023-03-01", 50, "200"),
      buy("b2", "2024-03-01", 50, "1000"),
      { id: "k", type: "takeover", date: day("2025-02-01"), securityId: "T", quantity: d(100), newSecurityId: "N", newQuantity: d(50), cash: aud("100"), newMarketValue: aud("900") },
    ]);
    expect(r.parcels.map((p) => [p.sourceEventId, p.quantity.toFixed(), p.costBase.toFixed(2), p.acquiredOn])).toEqual([
      ["b1", "25", "180.00", "2023-03-01"],
      ["k", "25", "450.00", "2025-02-01"],
    ]);
    expect(r.realisedGains.map((g) => [g.sourceEventId, g.quantity.toFixed(), g.costBase.toFixed(2), g.proceeds.toFixed(2), g.gain.toFixed(2)])).toEqual([
      ["b1", "5", "20.00", "50.00", "30.00"],
      ["b2", "50", "1000.00", "500.00", "-500.00"],
    ]);
  });

  it("tests scrip-only roll-over per parcel when the market value is given (hand-worked)", () => {
    // Parcel 1: 10 units cost 100; parcel 2: 10 units cost 500. 20 T for 10 N worth 600: each parcel gets 300.
    // Parcel 1 rolls over (300 >= 100). Parcel 2 is disposed of at a loss of 200; its 5 N start at 300.
    const r = replayLedger("AUD", [
      buy("b1", "2023-03-01", 10, "100"),
      buy("b2", "2024-03-01", 10, "500"),
      { id: "k", type: "takeover", date: day("2025-02-01"), securityId: "T", quantity: d(20), newSecurityId: "N", newQuantity: d(10), newMarketValue: aud("600") },
    ]);
    expect(r.parcels.map((p) => [p.sourceEventId, p.quantity.toFixed(), p.costBase.toFixed(2), p.acquiredOn])).toEqual([
      ["b1", "5", "100.00", "2023-03-01"],
      ["k", "5", "300.00", "2025-02-01"],
    ]);
    expect(r.realisedGains.map((g) => [g.sourceEventId, g.gain.toFixed(2)])).toEqual([["b2", "-200.00"]]);
    expect(r.cash.get("AUD")!.toFixed(2)).toBe("-600.00");
  });
});
