import { expect, it } from "vitest";
import { datesInWords, longDate, shortDate, savedDay } from "./dates";

it("writes dates the way people say them", () => {
  expect(shortDate("2026-12-09")).toBe("9 Dec");
  expect(shortDate("2026-12-09", "2026-12-29")).toBe("9 Dec");
  expect(shortDate("2027-02-03", "2026-12-29")).toBe("3 Feb 2027");
  expect(longDate("2026-12-29")).toBe("Tuesday 29 December");
});

it("puts the dates inside a stored sentence into words", () => {
  expect(datesInWords("Closed at AUD 12 on 2026-12-28 (valued 2025-11-03).", "2026-12-29")).toBe("Closed at AUD 12 on 28 Dec (valued 3 Nov 2025).");
  // Codes, times and impossible dates are left as they were stored.
  expect(datesInWords("Report 2026-12-28-A, 2026-12-28T09:00, 2026-13-40", "2026-12-29")).toBe("Report 2026-12-28-A, 2026-12-28T09:00, 2026-13-40");
});

it("gives the Sydney day something was saved, ahead of UTC until 11 am in summer and 10 am in winter", () => {
  expect(savedDay(new Date("2026-12-28T21:00:00Z"))).toBe("2026-12-29");
  expect(savedDay(new Date("2026-12-29T02:00:00Z"))).toBe("2026-12-29");
  expect(savedDay(new Date("2026-06-30T14:00:00Z"))).toBe("2026-07-01");
});
