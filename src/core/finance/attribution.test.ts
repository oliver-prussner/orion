import { describe, expect, it } from "vitest";
import { attributePerformance, AttributionError, dividendsAndFees, NO_SECTOR } from "./attribution";
import type { LedgerEvent } from "./ledger";
import { money } from "./money";
import { plainDate } from "./dates";
import { Decimal } from "./decimal";
import type { DailyValue, HoldingValue } from "./valuation";

const d = plainDate;
const D = (n: number | string) => new Decimal(n);
const holding = (securityId: string, quantity: number, close: number, currency: "AUD" | "USD", rate: number, date: string): HoldingValue => ({
  securityId,
  quantity: D(quantity),
  costBase: D(0),
  price: { close: D(close), currency, date: d(date) },
  marketValue: D(quantity).times(close).times(rate),
  unrealisedGain: null,
});
const day = (date: string, holdings: HoldingValue[], flows: Record<string, number> = {}): DailyValue => {
  const securityFlows = new Map(Object.entries(flows).map(([k, v]) => [k, D(v)]));
  return {
    date: d(date),
    holdings,
    value: holdings.reduce((s, h) => s.plus(h.marketValue!), D(0)),
    costBase: D(0),
    flow: [...securityFlows.values()].reduce((s, v) => s.plus(v), D(0)),
    securityFlows,
    missingPrices: [],
  };
};

// Hand-worked: A is an ASX holding (AUD); U a US holding bought in USD, valued in AUD.
// Day 0: A 10 x 10 = 100; U 5 x US$20 x 1.5 = 150.
// Day 1: A 11; buy 10 more A at 11 plus 1 brokerage (flow +111). U still US$20, rate 1.6 (160).
// Day 2: A 12 (20 x 12 = 240); U US$22 at 1.6 (176), and a A$2 dividend from U (flow -2).
const DAYS = [
  day("2026-01-01", [holding("A", 10, 10, "AUD", 1, "2026-01-01"), holding("U", 5, 20, "USD", 1.5, "2026-01-01")]),
  day("2026-01-02", [holding("A", 20, 11, "AUD", 1, "2026-01-02"), holding("U", 5, 20, "USD", 1.6, "2026-01-02")], { A: 111 }),
  day("2026-01-03", [holding("A", 20, 12, "AUD", 1, "2026-01-03"), holding("U", 5, 22, "USD", 1.6, "2026-01-03")], { U: -2 }),
];

describe("performance attribution", () => {
  const result = attributePerformance({
    days: DAYS,
    dividends: new Map([["U", D(2)]]),
    fees: new Map([["A", D(1)]]),
    sectors: new Map([["A", "Materials"]]),
    benchmarks: [{ label: "ASX 200 fund", closes: [{ date: d("2026-01-01"), value: D(100) }, { date: d("2026-01-02"), value: D(102) }, { date: d("2026-01-03"), value: D(105) }] }],
  });
  const a = result.holdings.find((h) => h.securityId === "A")!;
  const u = result.holdings.find((h) => h.securityId === "U")!;

  it("splits each holding's gain into price, currency, dividends and fees", () => {
    // A: 240 - 100 - 111 = 29 = price 30 (10 units +1, then 20 units +1) - fees 1.
    expect([a.gain, a.price, a.currency, a.dividends, a.fees].map(String)).toEqual(["29", "30", "0", "0", "1"]);
    // U: 176 - 150 + 2 = 28 = currency 10 (5 x US$20 x 0.1) + price 16 (5 x US$2 x 1.6) + dividend 2.
    expect([u.gain, u.price, u.currency, u.dividends, u.fees].map(String)).toEqual(["28", "16", "10", "2", "0"]);
    expect([result.gain, result.price, result.currency, result.dividends, result.fees].map(String)).toEqual(["57", "46", "10", "2", "1"]);
  });

  it("weights capital by days invested (Modified Dietz) so contributions add up to the return", () => {
    // A: 100 + 111 x (1 of 2 days left) = 155.5; U: 150 (the dividend falls on the last day).
    expect(a.averageCapital.toString()).toBe("155.5");
    expect(u.averageCapital.toString()).toBe("150");
    expect(result.return!.toFixed(6)).toBe("0.186579"); // 57 / 305.5
    expect(a.contribution.plus(u.contribution).toFixed(12)).toBe(result.return!.toFixed(12));
    expect(a.ownReturn!.toFixed(6)).toBe("0.186495"); // 29 / 155.5
  });

  it("adds up by sector, unset sectors last", () => {
    expect(result.sectors.map((s) => [s.sector, s.gain.toString()])).toEqual([
      ["Materials", "29"],
      [NO_SECTOR, "28"],
    ]);
  });

  it("compares with the same money in the benchmark on the same days: selection effects sum to the excess", () => {
    const b = result.benchmarks[0]!;
    expect(b.benchmarkReturn!.toString()).toBe("0.05");
    // A: 100 x 5% + 111 x (105 / 102 - 1) = 8.264706. U: 150 x 5% = 7.5, and the dividend left on the last day.
    expect(b.sameMoneyGain!.toFixed(6)).toBe("15.764706");
    expect(b.excess!.toFixed(6)).toBe("0.134976"); // (57 - 15.764706) / 305.5
    const sumSelection = [...b.selectionByHolding.values()].reduce((s, v) => s.plus(v), D(0));
    expect(sumSelection.toFixed(12)).toBe(b.excess!.toFixed(12));
    // A: (29 - 8.264706) / 305.5.
    expect(b.selectionByHolding.get("A")!.toFixed(6)).toBe("0.067873");
    expect([...b.selectionBySector.values()].reduce((s, v) => s.plus(v), D(0)).toFixed(12)).toBe(b.excess!.toFixed(12));
  });

  it("does not credit money for a rise before it was invested", () => {
    // The fund goes 100, 150, 150. Money put in on day 1 missed the rise, so the same money in the fund made nothing.
    const days = [day("2026-01-01", []), day("2026-01-02", [holding("A", 10, 10, "AUD", 1, "2026-01-02")], { A: 100 }), day("2026-01-03", [holding("A", 10, 11, "AUD", 1, "2026-01-03")])];
    const closes = [["2026-01-01", 100], ["2026-01-02", 150], ["2026-01-03", 150]].map(([date, value]) => ({ date: d(String(date)), value: D(value!) }));
    const [b] = attributePerformance({ days, dividends: new Map(), fees: new Map(), sectors: new Map(), benchmarks: [{ label: "fund", closes }] }).benchmarks;
    expect([b!.benchmarkReturn!.toString(), b!.sameMoneyGain!.toString(), b!.excess!.toString()]).toEqual(["0.5", "0", "0.2"]); // 10 gained on 50 average
  });

  it("says why a benchmark cannot be compared", () => {
    const r = attributePerformance({ days: DAYS, dividends: new Map(), fees: new Map(), sectors: new Map(), benchmarks: [{ label: "IVV", closes: [{ date: d("2025-06-01"), value: D(1) }] }] });
    expect(r.benchmarks[0]).toMatchObject({ benchmarkReturn: null, excess: null, note: "No IVV price within a week of 2026-01-01." });
  });

  it("leaves out excluded holdings and refuses a period without prices", () => {
    const r = attributePerformance({ days: DAYS, exclude: new Set(["U"]), dividends: new Map(), fees: new Map(), sectors: new Map(), benchmarks: [] });
    expect(r.holdings.map((h) => h.securityId)).toEqual(["A"]);
    const gap = [DAYS[0]!, { ...DAYS[1]!, holdings: [{ ...DAYS[1]!.holdings[0]!, marketValue: null }, DAYS[1]!.holdings[1]!] }, DAYS[2]!];
    expect(() => attributePerformance({ days: gap, dividends: new Map(), fees: new Map(), sectors: new Map(), benchmarks: [] })).toThrow(AttributionError);
  });
});

describe("dividends and fees for a period", () => {
  const events: LedgerEvent[] = [
    { id: "1", type: "buy", date: d("2026-01-01"), securityId: "A", quantity: D(10), amount: money(100, "AUD"), fees: money(10, "AUD") },
    { id: "2", type: "buy", date: d("2026-01-02"), securityId: "A", quantity: D(10), amount: money(110, "AUD"), fees: money(1, "AUD") },
    { id: "3", type: "sell", date: d("2026-01-03"), securityId: "U", quantity: D(1), amount: money(20, "USD"), fees: money(2, "USD"), fxRate: D("1.5") },
    { id: "4", type: "fee", date: d("2026-01-03"), securityId: "A", amount: money("0.5", "AUD") },
    { id: "5", type: "fee", date: d("2026-01-03"), amount: money(9, "AUD") },
    // Ex-date in the period, paid after it: counts. US$2 less US$0.30 withheld, at 1.5.
    { id: "6", type: "dividend", date: d("2026-01-10"), exDate: d("2026-01-02"), securityId: "U", amount: money(2, "USD"), withholdingTax: money("0.3", "USD"), fxRate: D("1.5") },
    { id: "7", type: "dividend", date: d("2026-01-04"), securityId: "A", amount: money(5, "AUD") },
  ];

  it("counts events after the start and up to the end, in the base currency", () => {
    const { dividends, fees } = dividendsAndFees("AUD", events, d("2026-01-01"), d("2026-01-03"));
    // A: brokerage 1 on the 2nd plus a 0.5 fee; the 10 on the starting day is before the period. U: US$2 x 1.5.
    expect(Object.fromEntries([...fees].map(([k, v]) => [k, String(v)]))).toEqual({ A: "1.5", U: "3" });
    expect(Object.fromEntries([...dividends].map(([k, v]) => [k, String(v)]))).toEqual({ U: "2.55" });
  });

  it("needs an exchange rate for foreign amounts", () => {
    const bad: LedgerEvent[] = [{ id: "x", type: "fee", date: d("2026-01-02"), securityId: "U", amount: money(1, "USD") }];
    expect(() => dividendsAndFees("AUD", bad, d("2026-01-01"), d("2026-01-03"))).toThrow(/exchange rate/);
  });
});
