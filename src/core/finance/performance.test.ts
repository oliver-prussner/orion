import { describe, expect, it } from "vitest";
import { addDays, plainDate, type PlainDate } from "./dates";
import { toDecimal } from "./decimal";
import { measurePerformance } from "./performance";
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
});
