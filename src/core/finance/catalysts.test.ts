import { describe, expect, it } from "vitest";
import { eventsDue, whenFrom } from "./catalysts";
import { plainDate } from "./dates";

const e = (id: string, date: string) => ({ id, eventDate: plainDate(date) });

describe("eventsDue", () => {
  const events = [e("past", "2027-02-27"), e("today", "2027-02-28"), e("edge", "2027-03-07"), e("late", "2027-03-08"), e("early", "2027-03-01")];

  it("takes events from today to the end of the window, soonest first", () => {
    // 2027-02-28 + 7 days = 2027-03-07 (not a leap year).
    expect(eventsDue(events, plainDate("2027-02-28"), 7).map((x) => x.id)).toEqual(["today", "early", "edge"]);
  });

  it("with a zero-day window only takes today's events", () => {
    expect(eventsDue(events, plainDate("2027-02-28"), 0).map((x) => x.id)).toEqual(["today"]);
  });

  it("refuses a window outside 0 to 90 days", () => {
    expect(() => eventsDue(events, plainDate("2027-02-28"), -1)).toThrow(/between 0 and 90/);
    expect(() => eventsDue(events, plainDate("2027-02-28"), 91)).toThrow(/between 0 and 90/);
    expect(() => eventsDue(events, plainDate("2027-02-28"), 1.5)).toThrow(/between 0 and 90/);
  });
});

describe("whenFrom", () => {
  it("says when, in plain words", () => {
    expect(whenFrom(plainDate("2027-02-28"), plainDate("2027-02-28"))).toBe("today");
    expect(whenFrom(plainDate("2027-02-28"), plainDate("2027-03-01"))).toBe("tomorrow");
    expect(whenFrom(plainDate("2028-02-28"), plainDate("2028-03-01"))).toBe("in 2 days");
    expect(() => whenFrom(plainDate("2027-03-01"), plainDate("2027-02-28"))).toThrow(/before/);
  });
});
