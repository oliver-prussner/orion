import { describe, expect, it } from "vitest";
import { plainDate, type PlainDate } from "./dates";
import { toDecimal } from "./decimal";
import type { LedgerEvent } from "./ledger";
import { money } from "./money";
import { lastTwoTradingDates, PortfolioSummaryError, summarisePortfolioDay, summarisePortfolioPeriod } from "./portfolio-summary";
import { dailyValues, type PricePoint } from "./valuation";

// Made-up holdings and prices; expected values worked by hand.
const d = (s: string) => plainDate(s);
const buy = (id: string, date: string, securityId: string, quantity: string, amount: string, currency = "AUD", fxRate: string | null = null): LedgerEvent => ({
  id,
  type: "buy",
  date: d(date),
  fxRate: fxRate ? toDecimal(fxRate) : null,
  securityId,
  quantity: toDecimal(quantity),
  amount: money(amount, currency),
  fees: money("0", currency),
});

const closes: Record<string, Record<string, [string, "AUD" | "USD"]>> = {
  AAA: { "2026-12-14": ["2.00", "AUD"], "2026-12-15": ["2.20", "AUD"] },
  BBB: { "2026-12-14": ["10.00", "AUD"], "2026-12-15": ["9.50", "AUD"] },
  USX: { "2026-12-14": ["100", "USD"], "2026-12-15": ["101", "USD"] },
};
const prices = (securityId: string, date: PlainDate): PricePoint | null => {
  const c = closes[securityId]?.[date];
  return c ? { close: toDecimal(c[0]), currency: c[1], date } : null;
};
const fx = () => toDecimal("1.5"); // 1 USD = 1.5 AUD on both days

describe("summarisePortfolioDay", () => {
  it("measures the change excluding money added that day, and ranks movers by value effect", () => {
    // Held from 1 Dec: 1,000 AAA, 100 BBB. 10 USX bought on 15 Dec for USD 1,010 at 1.5 = AUD 1,515 (the day's flow).
    const events = [buy("1", "2026-12-01", "AAA", "1000", "1500"), buy("2", "2026-12-01", "BBB", "100", "1100"), buy("3", "2026-12-15", "USX", "10", "1010", "USD", "1.5")];
    const [prev, cur] = dailyValues("AUD", events, [d("2026-12-14"), d("2026-12-15")], prices, fx);
    const s = summarisePortfolioDay("AUD", prev!, cur!);
    // 14 Dec: 1000 x 2.00 + 100 x 10.00 = 3,000. 15 Dec: 2,200 + 950 + 10 x 101 x 1.5 (1,515) = 4,665.
    expect(s.previousValue.toString()).toBe("3000");
    expect(s.value.toString()).toBe("4665");
    // Change = 4,665 - 3,000 - 1,515 = 150 (AAA +200, BBB -50); 150 / 3,000 = 5%.
    expect(s.change.toString()).toBe("150");
    expect(s.changeFraction?.toString()).toBe("0.05");
    // Cost 1,500 + 1,100 + 1,515 = 4,115; unrealised 550.
    expect(s.costBase.toString()).toBe("4115");
    expect(s.unrealisedGain.toString()).toBe("550");
    expect(s.movers.map((m) => [m.securityId, m.priceChange.toString(), m.valueChange.toString()])).toEqual([
      ["AAA", "0.1", "200"],
      ["BBB", "-0.05", "-50"],
    ]);
    expect(s.holdingCount).toBe(3);
  });

  it("refuses days in the wrong order or with missing prices", () => {
    const events = [buy("1", "2026-12-01", "ZZZ", "1", "1")];
    const [a, b] = dailyValues("AUD", events, [d("2026-12-14"), d("2026-12-15")], prices, fx);
    expect(() => summarisePortfolioDay("AUD", b!, a!)).toThrow(/before/);
    expect(() => summarisePortfolioDay("AUD", a!, b!)).toThrow(PortfolioSummaryError);
    expect(() => summarisePortfolioDay("AUD", a!, b!)).toThrow("No price for 1 holding on 2026-12-15");
  });
});

describe("lastTwoTradingDates", () => {
  it("picks the latest close date on or before the day and the one before it", () => {
    const dates = ["2026-12-11", "2026-12-14", "2026-12-11", "2026-12-16"].map(d);
    expect(lastTwoTradingDates(dates, d("2026-12-15"))).toEqual(["2026-12-11", "2026-12-14"]);
    expect(lastTwoTradingDates([d("2026-12-11")], d("2026-12-15"))).toBeNull();
  });
});

describe("summarisePortfolioPeriod", () => {
  it("leaves out money added or taken out on any day after the first", () => {
    const flat = (_: string, date: PlainDate): PricePoint => ({ close: toDecimal(date < "2026-12-15" ? "2" : "3"), currency: "AUD", date });
    const events = [buy("1", "2026-12-01", "AAA", "100", "200"), buy("2", "2026-12-12", "AAA", "50", "100"), buy("3", "2026-12-15", "AAA", "10", "30")];
    const days = dailyValues("AUD", events, ["2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14", "2026-12-15"].map(d), flat, fx);
    const s = summarisePortfolioPeriod("AUD", days);
    // 10 Dec: 100 x 2 = 200. 15 Dec: 160 x 3 = 480. Added 100 + 30, so the change is 480 - 200 - 130 = 150 (75%).
    expect(s.previousValue.toString()).toBe("200");
    expect(s.value.toString()).toBe("480");
    expect(s.change.toString()).toBe("150");
    expect(s.changeFraction?.toString()).toBe("0.75");
  });

  it("needs two days", () => {
    expect(() => summarisePortfolioPeriod("AUD", [])).toThrow(PortfolioSummaryError);
  });
});
