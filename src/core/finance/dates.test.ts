import { describe, expect, it } from "vitest";
import {
  InvalidDateError,
  addDays,
  addMonths,
  addYears,
  compareDates,
  dateFromParts,
  dateInTimeZone,
  daysBetween,
  endOfPreviousYear,
  isAfter,
  isBefore,
  maxDate,
  minDate,
  plainDate,
} from "./dates";

const d = plainDate;

describe("plain dates", () => {
  it("parses valid ISO dates", () => {
    expect(d("2026-12-16")).toBe("2026-12-16");
    expect(d("2024-02-29")).toBe("2024-02-29");
  });

  it.each(["2025-02-29", "2026-13-01", "2026-04-31", "2026-00-10", "26-12-16", "2026-1-5", "16/12/2026", "2026-12-16T00:00:00Z", ""])(
    "rejects %j",
    (v) => {
      expect(() => d(v)).toThrow(InvalidDateError);
    },
  );

  it("builds dates from parts and rejects impossible ones", () => {
    expect(dateFromParts(2026, 7, 1)).toBe("2026-07-01");
    expect(() => dateFromParts(2026, 2, 29)).toThrow(InvalidDateError);
  });

  it("adds days across month, year and leap boundaries", () => {
    expect(addDays(d("2026-12-31"), 1)).toBe("2027-01-01");
    expect(addDays(d("2024-02-28"), 1)).toBe("2024-02-29");
    expect(addDays(d("2025-02-28"), 1)).toBe("2025-03-01");
    expect(addDays(d("2026-03-01"), -1)).toBe("2026-02-28");
    expect(() => addDays(d("2026-03-01"), 0.5)).toThrow(InvalidDateError);
  });

  it("adds months, clamping to the end of shorter months", () => {
    expect(addMonths(d("2026-01-31"), 1)).toBe("2026-02-28");
    expect(addMonths(d("2024-01-31"), 1)).toBe("2024-02-29");
    expect(addMonths(d("2026-03-31"), -1)).toBe("2026-02-28");
    expect(addMonths(d("2026-05-31"), -3)).toBe("2026-02-28");
    expect(addMonths(d("2026-12-16"), 1)).toBe("2027-01-16");
    expect(addMonths(d("2026-01-15"), -1)).toBe("2025-12-15");
    expect(addMonths(d("2026-01-15"), -13)).toBe("2024-12-15");
    expect(addYears(d("2024-02-29"), 1)).toBe("2025-02-28");
    expect(addYears(d("2024-02-29"), 4)).toBe("2028-02-29");
  });

  it("counts days between dates, including leap years", () => {
    expect(daysBetween(d("2025-12-31"), d("2026-12-31"))).toBe(365);
    expect(daysBetween(d("2023-12-31"), d("2024-12-31"))).toBe(366);
    expect(daysBetween(d("2026-12-16"), d("2026-12-01"))).toBe(-15);
    // Australian financial year FY2026: 1 July 2025 to 30 June 2026 is 365 days inclusive.
    expect(daysBetween(d("2025-07-01"), d("2026-06-30")) + 1).toBe(365);
  });

  it("compares dates", () => {
    expect(compareDates(d("2026-01-02"), d("2026-01-10"))).toBe(-1);
    expect(compareDates(d("2026-01-10"), d("2026-01-10"))).toBe(0);
    expect(compareDates(d("2026-10-01"), d("2026-09-30"))).toBe(1);
    expect(isBefore(d("2025-12-31"), d("2026-01-01"))).toBe(true);
    expect(isAfter(d("2025-12-31"), d("2026-01-01"))).toBe(false);
    expect(maxDate(d("2026-01-01"), d("2025-01-01"))).toBe("2026-01-01");
    expect(minDate(d("2026-01-01"), d("2025-01-01"))).toBe("2025-01-01");
  });

  it("finds the end of the previous year", () => {
    expect(endOfPreviousYear(d("2026-12-16"))).toBe("2025-12-31");
    expect(endOfPreviousYear(d("2026-01-01"))).toBe("2025-12-31");
  });

  // 2026-12-16 14:00 UTC is 17 Dec 01:00 in Sydney (UTC+11, daylight time)
  // and 16 Dec 09:00 in New York (UTC-5).
  it("finds the calendar date in a time zone", () => {
    const now = new Date("2026-12-16T14:00:00Z");
    expect(dateInTimeZone(now, "Australia/Sydney")).toBe("2026-12-17");
    expect(dateInTimeZone(now, "America/New_York")).toBe("2026-12-16");
    expect(dateInTimeZone(new Date("2026-06-30T13:59:59Z"), "Australia/Sydney")).toBe("2026-06-30");
    expect(dateInTimeZone(new Date("2026-06-30T14:00:00Z"), "Australia/Sydney")).toBe("2026-07-01");
  });
});
