import { describe, expect, it } from "vitest";
import { currency } from "./currency";
import { plainDate, type PlainDate } from "./dates";
import { toDecimal } from "./decimal";
import type { LedgerEvent } from "./ledger";
import { money } from "./money";
import { timeWeightedReturn, xirr } from "./returns";
import { calendarDays, dailyValues, eventSecurityIds, flowsByDate, type PricePoint } from "./valuation";

const AUD = currency("AUD");
const USD = currency("USD");
const d = plainDate;

// Made-up securities "A" (AUD) and "U" (USD) and prices.
const events: LedgerEvent[] = [
  { id: "b1", type: "buy", date: d("2025-01-01"), securityId: "A", quantity: toDecimal(100), amount: money("1000", AUD), fees: money("10", AUD) },
  { id: "dv", type: "dividend", date: d("2025-01-03"), securityId: "A", amount: money("20", AUD) },
  { id: "b2", type: "buy", date: d("2025-01-03"), securityId: "U", quantity: toDecimal(10), amount: money("100", USD), fees: money("0", USD), fxRate: toDecimal("1.5") },
  { id: "s1", type: "sell", date: d("2025-01-04"), securityId: "A", quantity: toDecimal(50), amount: money("600", AUD), fees: money("10", AUD) },
  { id: "dep", type: "deposit", date: d("2025-01-04"), amount: money("5000", AUD) },
];

const closes: Record<string, Record<string, string>> = {
  A: { "2025-01-01": "10", "2025-01-02": "11", "2025-01-04": "12" },
  U: { "2025-01-03": "10", "2025-01-04": "11" },
};
const prices = (securityId: string, date: PlainDate): PricePoint | null => {
  const known = Object.keys(closes[securityId] ?? {}).filter((k) => k <= date).sort();
  const last = known.at(-1);
  return last ? { close: toDecimal(closes[securityId]![last]!), currency: securityId === "U" ? USD : AUD, date: d(last) } : null;
};
const fx = (from: string, to: string) => (from === "USD" && to === "AUD" ? toDecimal("1.6") : null);

describe("flowsByDate", () => {
  it("counts money into and out of the holdings only (hand-worked)", () => {
    const flows = flowsByDate(AUD, events);
    expect(flows.get("2025-01-01")!.toFixed(2)).toBe("1010.00"); // buy 1,000 + 10 brokerage
    expect(flows.get("2025-01-03")!.toFixed(2)).toBe("130.00"); // -20 dividend + 150 (USD 100 x 1.5)
    expect(flows.get("2025-01-04")!.toFixed(2)).toBe("-590.00"); // sell 600 - 10; deposit ignored
  });
});

describe("dailyValues", () => {
  const days = dailyValues(AUD, events, calendarDays(d("2025-01-01"), d("2025-01-04")), prices, fx);

  it("values holdings at the last close, converted at the day's rate (hand-worked)", () => {
    expect(days.map((x) => [x.date, x.value?.toFixed(2) ?? null])).toEqual([
      ["2025-01-01", "1000.00"], // 100 x 10
      ["2025-01-02", "1100.00"], // 100 x 11
      ["2025-01-03", "1260.00"], // 100 x 11 (carried) + 10 x 10 x 1.6
      ["2025-01-04", "776.00"], // 50 x 12 + 10 x 11 x 1.6
    ]);
    const last = days[3]!;
    const a = last.holdings.find((h) => h.securityId === "A")!;
    expect(a.costBase.toFixed(2)).toBe("505.00"); // half of 1,010
    expect(a.unrealisedGain!.toFixed(2)).toBe("95.00");
  });

  it("reports missing prices instead of guessing", () => {
    const none = dailyValues(AUD, events.slice(0, 1), [d("2024-12-31"), d("2025-01-01")], () => null, fx);
    expect(none[0]).toMatchObject({ value: toDecimal(0), missingPrices: [] }); // nothing held yet
    expect(none[1]!.value).toBeNull();
    expect(none[1]!.missingPrices).toEqual(["A"]);
  });

  it("feeds the return functions", () => {
    // Day returns: 1100/1000; (1260 - 130)/1100; (776 + 590)/1260.
    const twr = timeWeightedReturn(
      days.map((x) => ({ date: x.date, value: x.value! })),
      days.slice(1).map((x) => ({ date: x.date, amount: x.flow })),
    );
    const expected = toDecimal(1100).dividedBy(1000).times(toDecimal(1130).dividedBy(1100)).times(toDecimal(1366).dividedBy(1260)).minus(1);
    expect(twr.toFixed(10)).toBe(expected.toFixed(10));
    // Money-weighted over four days annualises to an absurd rate, which xirr refuses rather than reports.
    const cash = days.filter((x) => !x.flow.isZero()).map((x) => ({ date: x.date, amount: x.flow.negated() }));
    expect(() => xirr([...cash, { date: d("2025-01-04"), amount: days[3]!.value! }])).toThrow(/No rate/);
  });
});

describe("dividends dated on the ex-date", () => {
  // 100 A bought at 10 on 2025-06-26. Ex-date 2025-06-30 (price falls 10 -> 9.50, 0.50 a share),
  // paid 2025-07-15 (price unchanged at 9.50). A period boundary falls at 2025-06-30 / 2025-07-01.
  const dividendEvents: LedgerEvent[] = [
    { id: "b", type: "buy", date: d("2025-06-26"), securityId: "A", quantity: toDecimal(100), amount: money("1000", AUD), fees: money("0", AUD) },
    { id: "dv", type: "dividend", date: d("2025-07-15"), exDate: d("2025-06-30"), securityId: "A", amount: money("50", AUD) },
  ];
  const close = (date: PlainDate): PricePoint => ({ close: toDecimal(date < "2025-06-30" ? "10" : "9.50"), currency: AUD, date });
  const series = (from: string, to: string) => {
    const days = dailyValues(AUD, dividendEvents, calendarDays(d(from), d(to)), (_s, date) => close(date), fx);
    return timeWeightedReturn(
      days.map((x) => ({ date: x.date, value: x.value! })),
      days.slice(1).map((x) => ({ date: x.date, amount: x.flow })),
    );
  };

  it("books the payout on the ex-date, in the period whose price fell (hand-worked)", () => {
    const flows = flowsByDate(AUD, dividendEvents);
    expect(flows.get("2025-06-30")!.toFixed(2)).toBe("-50.00");
    expect(flows.has("2025-07-15")).toBe(false);
    // June: 1,000 -> 950 with 50 paid out = 0%. July: 950 -> 950 = 0%. No false fall then false rise.
    expect(series("2025-06-26", "2025-06-30").toFixed(10)).toBe("0.0000000000");
    expect(series("2025-07-01", "2025-07-31").toFixed(10)).toBe("0.0000000000");
  });

  it("falls back to the pay date when the ex-date is unknown", () => {
    const flows = flowsByDate(AUD, [{ ...dividendEvents[1]!, exDate: null } as LedgerEvent]);
    expect(flows.get("2025-07-15")!.toFixed(2)).toBe("-50.00");
  });
});

describe("eventSecurityIds", () => {
  it("counts shares that only came from a takeover, and skips cash", () => {
    const takeover: LedgerEvent = { id: "t1", type: "takeover", date: d("2025-01-05"), securityId: "A", newSecurityId: "N", quantity: toDecimal(50), newQuantity: toDecimal(25) };
    expect(eventSecurityIds([...events, takeover])).toEqual(["A", "U", "N"]);
  });
});
