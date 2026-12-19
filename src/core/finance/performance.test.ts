import { describe, expect, it } from "vitest";
import { addDays, plainDate, type PlainDate } from "./dates";
import { toDecimal } from "./decimal";
import { currency } from "./currency";
import { measurePerformance } from "./performance";

const AUD = currency("AUD");
import type { DailyValue } from "./valuation";

const held = (value: string | null, flow = "0", date = "2025-01-01"): DailyValue => ({
  date: plainDate(date),
  holdings: [{ securityId: "A", quantity: toDecimal(1), costBase: toDecimal(0), price: null, marketValue: value === null ? null : toDecimal(value), unrealisedGain: null }],
  value: value === null ? null : toDecimal(value),
  costBase: toDecimal(0),
  flow: toDecimal(flow),
  missingPrices: value === null ? ["A"] : [],
});
const empty = (date: string): DailyValue => ({ date: plainDate(date), holdings: [], value: toDecimal(0), costBase: toDecimal(0), flow: toDecimal(0), missingPrices: [] });
const on = (d: DailyValue, date: PlainDate): DailyValue => ({ ...d, date });

describe("measurePerformance", () => {
  it("measures a buy, a rise and a top-up (hand-worked)", () => {
    // Day 1: buy 1,000. Day 2: worth 1,100. Day 3: up 5% to 1,155, then 1,100 added at the close: 2,255.
    // TWR = 1.10 x 1.05 - 1 = 15.5%. Gain = 2,255 - 0 - 2,100 = 155.
    const days = [empty("2025-01-01"), held("1000", "1000", "2025-01-02"), held("1100", "0", "2025-01-03"), held("2255", "1100", "2025-01-04")];
    const outcome = measurePerformance(days);
    expect(outcome.status).toBe("ok");
    if (outcome.status !== "ok") return;
    expect(outcome.result.timeWeighted.toFixed(6)).toBe("0.155000");
    expect(outcome.result.gain.toFixed(2)).toBe("155.00");
    expect(outcome.result.netFlows.toFixed(2)).toBe("2100.00");
    expect(outcome.result.days).toBe(3);
    expect(outcome.result.timeWeightedAnnualised).toBeNull();
    expect(outcome.result.moneyWeighted).toBeNull();
  });

  it("adds risk figures once there are 20 trading-day returns", () => {
    // Mon 6 Jan 2025 buy at 1,000, then alternately +10% and -10% each calendar day for four weeks.
    // Weekends are dropped (the last day, a Sunday, is kept): 19 weekday returns after the buy day plus the last day = 20; the index never gets back above its first high.
    const days: DailyValue[] = [empty("2025-01-05"), held("1000", "1000", "2025-01-06")];
    let value = toDecimal(1000);
    for (let i = 1; i <= 27; i++) {
      value = value.times(i % 2 === 1 ? "1.1" : "0.9");
      days.push(held(value.toString(), "0", addDays(plainDate("2025-01-06"), i)));
    }
    const outcome = measurePerformance(days);
    expect(outcome.status).toBe("ok");
    if (outcome.status !== "ok") return;
    expect(outcome.result.risk?.returns).toBe(20);
    expect(outcome.result.risk?.maxDrawdown.depth.isNegative()).toBe(true);
    const short = measurePerformance(days.slice(0, 10));
    expect(short.status === "ok" && short.result.risk).toBeNull();
  });

  it("skips the empty days before the first purchase", () => {
    const days = [empty("2025-01-01"), empty("2025-01-02"), empty("2025-01-03"), held("1000", "1000", "2025-01-04"), held("1050", "0", "2025-01-05")];
    const outcome = measurePerformance(days);
    expect(outcome.status === "ok" && outcome.result.from).toBe("2025-01-03");
    expect(outcome.status === "ok" && outcome.result.timeWeighted.toFixed(6)).toBe("0.050000");
  });

  it("counts a dividend paid out as part of the return", () => {
    // Value flat at 1,000 but 50 of dividends paid out: 5% return, gain 50.
    const days = [held("1000", "0", "2025-01-01"), held("1000", "-50", "2025-01-02")];
    const outcome = measurePerformance(days);
    expect(outcome.status === "ok" && outcome.result.timeWeighted.toFixed(6)).toBe("0.050000");
    expect(outcome.status === "ok" && outcome.result.gain.toFixed(2)).toBe("50.00");
  });

  it("annualises and adds the money-weighted rate over a full year", () => {
    // 1,000 held for 365 days grows to 1,100: 10% either way.
    const start = plainDate("2025-01-01");
    const days = [held("1000", "0", start), on(held("1100"), addDays(start, 365))];
    const outcome = measurePerformance(days);
    expect(outcome.status).toBe("ok");
    if (outcome.status !== "ok") return;
    expect(outcome.result.timeWeightedAnnualised!.toFixed(6)).toBe("0.100000");
    expect(outcome.result.moneyWeighted!.toFixed(6)).toBe("0.100000");
  });

  it("refuses to measure when any day lacks a price", () => {
    const days = [held("1000", "0", "2025-01-01"), held(null, "0", "2025-01-02"), held("1100", "0", "2025-01-03")];
    expect(measurePerformance(days)).toEqual({ status: "missing_prices", firstMissingOn: "2025-01-02", securityIds: ["A"] });
  });

  it("can start after the last day without prices, and says so", () => {
    // No price on day 2; from day 3 (1,000) to day 4 (1,100): +10%.
    const days = [held("900", "0", "2025-01-01"), held(null, "0", "2025-01-02"), held("1000", "0", "2025-01-03"), held("1100", "0", "2025-01-04")];
    const outcome = measurePerformance(days, { startAfterGaps: true });
    expect(outcome.status).toBe("ok");
    if (outcome.status !== "ok") return;
    expect([outcome.result.from, outcome.result.shortened, outcome.result.timeWeighted.toFixed(6)]).toEqual(["2025-01-03", true, "0.100000"]);
    // Gap on the last day: nothing left to measure.
    expect(measurePerformance([held("1000", "0", "2025-01-01"), held(null, "0", "2025-01-02")], { startAfterGaps: true }).status).toBe("missing_prices");
  });

  it("says when nothing was held", () => {
    expect(measurePerformance([empty("2025-01-01"), empty("2025-01-02")])).toEqual({ status: "no_holdings" });
    expect(measurePerformance([])).toEqual({ status: "no_holdings" });
  });

  it("gives a reason for every figure it leaves empty", () => {
    const outcome = measurePerformance([held("1000", "0", "2025-01-01"), held("1000", "-50", "2025-01-02")], { benchmarkCloses: [] });
    expect(outcome.status === "ok" && outcome.result.notes).toEqual({
      timeWeightedAnnualised: "A yearly rate needs 365 days; this period has 1.",
      moneyWeighted: "Needs 90 days of history; this period has 1.",
      risk: "Needs 20 trading-day returns (about a month of prices).",
      relative: "Needs 20 trading-day returns (about a month of prices).",
    });
  });
});

describe("holdings without a price on the last day (#246)", () => {
  // Two holdings: A priced every day; B priced on days 1-2, then no price (suspended).
  type Spec = { a: string; b: string | null; bLastPrice?: string; flowA?: string; flowB?: string; bCurrency?: "AUD" | "USD" };
  const day = (date: string, x: Spec): DailyValue => {
    const a = { securityId: "A", quantity: toDecimal(1), costBase: toDecimal(0), price: { close: toDecimal(x.a), currency: AUD, date: plainDate(date) }, marketValue: toDecimal(x.a), unrealisedGain: null };
    const bPrice = x.b !== null ? { close: toDecimal(x.b), currency: AUD, date: plainDate(date) } : x.bLastPrice ? { close: toDecimal(1), currency: x.bCurrency ?? AUD, date: plainDate(x.bLastPrice) } : null;
    const bUsable = x.b !== null;
    const b = { securityId: "B", quantity: toDecimal(1), costBase: toDecimal(0), price: bUsable ? bPrice : x.bCurrency ? bPrice : null, marketValue: bUsable ? toDecimal(x.b!) : null, unrealisedGain: null };
    const flowA = toDecimal(x.flowA ?? "0");
    const flowB = toDecimal(x.flowB ?? "0");
    return {
      date: plainDate(date),
      holdings: [a, b],
      value: bUsable ? toDecimal(x.a).plus(x.b!) : null,
      costBase: toDecimal(0),
      flow: flowA.plus(flowB),
      securityFlows: new Map([["A", flowA], ["B", flowB]]),
      missingPrices: bUsable ? [] : ["B"],
    };
  };

  it("leaves the stale holding out of the whole period and names it (hand-worked)", () => {
    // A: 1,000 -> 1,100 -> 1,210 (+21%). B: 500 -> 400, then no price. A 100 dividend paid by B on day 2 is left out with B.
    const days = [day("2025-01-01", { a: "1000", b: "500" }), day("2025-01-02", { a: "1100", b: "400", flowB: "-100" }), day("2025-01-03", { a: "1210", b: null, bLastPrice: "2025-01-02" })];
    const outcome = measurePerformance(days);
    expect(outcome.status).toBe("ok");
    if (outcome.status !== "ok") return;
    expect(outcome.result.timeWeighted.toFixed(6)).toBe("0.210000");
    expect([outcome.result.startValue.toFixed(2), outcome.result.endValue.toFixed(2), outcome.result.netFlows.toFixed(2)]).toEqual(["1000.00", "1210.00", "0.00"]);
    expect(outcome.result.excluded).toEqual([{ securityId: "B", reason: "stale_price", lastPriceOn: "2025-01-02", detail: "No price since 2025-01-02." }]);
  });

  it("says when the missing piece is an exchange rate", () => {
    const days = [day("2025-01-01", { a: "1000", b: "500" }), day("2025-01-02", { a: "1100", b: null, bLastPrice: "2025-01-02", bCurrency: "USD" })];
    const outcome = measurePerformance(days);
    expect(outcome.status === "ok" && outcome.result.excluded.map((e) => [e.reason, e.detail])).toEqual([["no_fx_rate", "No exchange rate for USD on 2025-01-02."]]);
  });

  it("also leaves out holdings linked to it by a takeover or demerger", () => {
    const days = [day("2025-01-01", { a: "1000", b: "500" }), day("2025-01-02", { a: "1100", b: null })];
    const outcome = measurePerformance(days, { linked: new Map([["B", new Set(["A"])], ["A", new Set(["B"])]]) });
    expect(outcome).toEqual({ status: "missing_prices", firstMissingOn: "2025-01-02", securityIds: ["B", "A"] });
  });

  it("still refuses when a gap is earlier in the period, not on the last day", () => {
    const days = [day("2025-01-01", { a: "1000", b: "500" }), day("2025-01-02", { a: "1100", b: null }), day("2025-01-03", { a: "1210", b: "450" })];
    expect(measurePerformance(days)).toMatchObject({ status: "missing_prices", firstMissingOn: "2025-01-02", securityIds: ["B"] });
  });
});
