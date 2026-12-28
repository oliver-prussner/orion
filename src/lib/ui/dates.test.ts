import { expect, it } from "vitest";
import { longDate, shortDate } from "./dates";

it("writes dates the way people say them", () => {
  expect(shortDate("2026-12-09")).toBe("9 Dec");
  expect(shortDate("2026-12-09", "2026-12-29")).toBe("9 Dec");
  expect(shortDate("2027-02-03", "2026-12-29")).toBe("3 Feb 2027");
  expect(longDate("2026-12-29")).toBe("Tuesday 29 December");
});
