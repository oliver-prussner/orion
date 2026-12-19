import { describe, expect, it } from "vitest";
import { credibility, type PromiseRecord } from "./credibility";
import { plainDate } from "./dates";

const p = (dueBy: string, outcome: PromiseRecord["outcome"], resolvedOn: string | null = null): PromiseRecord => ({
  dueBy: plainDate(dueBy),
  outcome,
  resolvedOn: resolvedOn ? plainDate(resolvedOn) : null,
});

describe("credibility", () => {
  it("scores delivered 1, partly 0.5 and missed 0 over resolved promises (hand-checked)", () => {
    const c = credibility(
      [
        p("2026-06-30", "delivered", "2026-06-15"), // on time
        p("2026-06-30", "delivered", "2026-08-01"), // late
        p("2026-09-30", "partly", "2026-09-30"),
        p("2026-12-31", "missed", "2027-01-05"),
        p("2027-01-31", null), // overdue on 2027-02-10
        p("2027-06-30", null), // not due yet
      ],
      plainDate("2027-02-10"),
    );
    expect(c).toMatchObject({ promises: 6, resolved: 4, delivered: 2, partly: 1, missed: 1, pending: 2, overdue: 1 });
    // (1 + 1 + 0.5 + 0) / 4 = 62.5%; on time 1 / 4 = 25%.
    expect(c.hitRatePercent!.toString()).toBe("62.5");
    expect(c.onTimePercent!.toString()).toBe("25");
  });

  it("has no rates until a promise is resolved", () => {
    const c = credibility([p("2026-01-31", null)], plainDate("2027-01-01"));
    expect(c).toMatchObject({ resolved: 0, overdue: 1, hitRatePercent: null, onTimePercent: null });
    expect(credibility([], plainDate("2027-01-01"))).toMatchObject({ promises: 0, hitRatePercent: null });
  });

  it("counts a promise due today as not yet overdue", () => {
    expect(credibility([p("2027-01-01", null)], plainDate("2027-01-01")).overdue).toBe(0);
  });
});
