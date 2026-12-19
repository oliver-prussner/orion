import { describe, expect, it } from "vitest";
import { plainDate } from "./dates";
import { toDecimal as d } from "./decimal";
import { summarisePriceHistory } from "./price-history";

const c = (date: string, close: string) => ({ date: plainDate(date), close: d(close) });

// Hand-worked golden values with made-up closes.
describe("summarisePriceHistory", () => {
  const closes = [
    c("2026-06-30", "8.00"),
    c("2026-03-31", "10.00"), // out of order on purpose
    c("2026-05-29", "12.50"),
    c("2026-06-01", "7.50"),
    c("2026-04-30", "12.50"),
  ];

  it("finds latest, range and the changes the history covers", () => {
    const s = summarisePriceHistory(closes)!;
    expect([s.first.date, s.latest.date]).toEqual(["2026-03-31", "2026-06-30"]);
    // Ties: the earliest date wins.
    expect([s.high.date, s.high.close.toString(), s.low.date, s.low.close.toString()]).toEqual(["2026-04-30", "12.5", "2026-06-01", "7.5"]);
    // 1 month: start 2026-05-30 -> last close on or before is 2026-05-29 at 12.50; 8.00 / 12.50 - 1 = -0.36.
    // 3 months: start 2026-03-30 is before the first close (2026-03-31), so it is left out.
    expect(s.changes.map((p) => [p.months, p.from.date, p.change.absolute.toString(), p.change.fraction.toString()])).toEqual([[1, "2026-05-29", "-4.5", "-0.36"]]);
  });

  it("uses a close exactly on the period start", () => {
    const s = summarisePriceHistory([c("2026-03-30", "10"), c("2026-06-30", "11")], [3])!;
    expect(s.changes[0]!.from.date).toBe("2026-03-30");
    expect(s.changes[0]!.change.fraction.toString()).toBe("0.1");
  });

  it("is null without closes and refuses two closes on one date", () => {
    expect(summarisePriceHistory([])).toBeNull();
    expect(() => summarisePriceHistory([c("2026-01-02", "1"), c("2026-01-02", "2")])).toThrow(RangeError);
  });
});
