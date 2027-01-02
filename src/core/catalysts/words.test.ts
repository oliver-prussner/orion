import { describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import { dateStanding, dateTitle } from "./words";

describe("calendar words", () => {
  const today = plainDate("2027-01-02");
  const eventDate = plainDate("2027-01-11");

  it("says once whether a date is confirmed, expected or only a deadline", () => {
    expect(dateStanding(today, { eventDate, confirmed: true })).toBe("in 9 days");
    expect(dateStanding(today, { eventDate, confirmed: false })).toBe("in 9 days, expected but not confirmed");
    expect(dateStanding(today, { eventDate, confirmed: false, atDeadline: true })).toBe("in 9 days at the latest, often earlier");
    expect(dateTitle({ title: "Half-year results (expected)" })).toBe("Half-year results");
    expect(dateTitle({ title: "AGM" })).toBe("AGM");
  });
});
