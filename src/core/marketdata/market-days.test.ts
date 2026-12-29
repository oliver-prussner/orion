import { describe, expect, it } from "vitest";
import { addDays, dateFromParts, plainDate, type PlainDate } from "@/core/finance";
import { closesMissed, easterSunday, isMarketOpen, lastTradingDayBefore } from "./market-days";

/** Weekdays of a year on which the exchange is closed. */
function closures(exchange: string, year: number): string[] {
  const out: string[] = [];
  for (let d: PlainDate = dateFromParts(year, 1, 1); d.startsWith(String(year)); d = addDays(d, 1)) {
    const weekday = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (weekday !== 0 && weekday !== 6 && !isMarketOpen(exchange, d)) out.push(d.slice(5));
  }
  return out;
}

describe("market days", () => {
  it("matches ASX's published calendars", () => {
    expect(closures("ASX", 2026)).toEqual(["01-01", "01-26", "04-03", "04-06", "06-08", "12-25", "12-28"]);
    expect(closures("ASX", 2027)).toEqual(["01-01", "01-26", "03-26", "03-29", "06-14", "12-27", "12-28"]);
  });

  it("matches NYSE Group's published calendars, for NASDAQ too", () => {
    expect(closures("NYSE", 2027)).toEqual(["01-01", "01-18", "02-15", "03-26", "05-31", "06-18", "07-05", "09-06", "11-25", "12-24"]);
    expect(closures("NYSE", 2028)).toEqual(["01-17", "02-21", "04-14", "05-29", "06-19", "07-04", "09-04", "11-23", "12-25"]);
    expect(closures("NASDAQ", 2029)).toEqual(["01-01", "01-15", "02-19", "03-30", "05-28", "06-19", "07-04", "09-03", "11-22", "12-25"]);
  });

  it("counts the closes missed since the last one stored, not calendar days", () => {
    const missed = (exchange: string, latest: string, today: string) => closesMissed(exchange, plainDate(latest), plainDate(today));
    // The morning of Wednesday 30 Dec 2026: six days after 24 Dec, but ASX has only traded on Tuesday.
    expect(missed("ASX", "2026-12-24", "2026-12-30")).toBe(1);
    expect(missed("NYSE", "2026-12-24", "2026-12-30")).toBe(2);
    expect(missed("ASX", "2026-12-15", "2026-12-16")).toBe(0);
    expect(missed("ASX", "2026-12-16", "2026-12-16")).toBe(0);
    expect(missed("ASX", "2026-12-10", "2026-12-16")).toBe(3); // Friday, Monday, Tuesday
  });

  it("knows Easter", () => {
    expect([2024, 2025, 2026, 2027, 2028].map(easterSunday)).toEqual(["2024-03-31", "2025-04-20", "2026-04-05", "2027-03-28", "2028-04-16"]);
  });

  it("finds the newest close that can exist, by exchange", () => {
    expect(lastTradingDayBefore(plainDate("2026-12-14"), "ASX")).toBe("2026-12-11"); // Monday: Friday
    expect(lastTradingDayBefore(plainDate("2026-12-16"), "ASX")).toBe("2026-12-15");
    // Tuesday 29 Dec 2026: ASX was shut from Christmas to Monday, New York only on Christmas Day.
    expect(lastTradingDayBefore(plainDate("2026-12-29"), "ASX")).toBe("2026-12-24");
    expect(lastTradingDayBefore(plainDate("2026-12-29"), "NYSE")).toBe("2026-12-28");
    // No rules for this exchange: every weekday counts.
    expect(lastTradingDayBefore(plainDate("2026-12-26"), "LSE")).toBe("2026-12-25");
  });
});
