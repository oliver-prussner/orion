import { describe, expect, it } from "vitest";
import { credibility, judgeGuidance, promiseOverdue, resultDueBy, type PromiseRecord } from "./credibility";
import { plainDate } from "./dates";
import { toDecimal } from "./decimal";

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

  it("gives a guided number 90 days to be reported before it counts as overdue", () => {
    const guided: PromiseRecord = { ...p("2026-12-31", null), kind: "guidance" };
    expect(resultDueBy(guided)).toBe("2027-03-31");
    expect(promiseOverdue(guided, plainDate("2027-03-31"))).toBe(false);
    expect(promiseOverdue(guided, plainDate("2027-04-01"))).toBe(true);
    expect(promiseOverdue({ ...guided, kind: "milestone" }, plainDate("2027-01-01"))).toBe(true);
    expect(promiseOverdue({ ...guided, outcome: "missed" }, plainDate("2027-04-01"))).toBe(false);
  });

  it("counts a guided number as on time once met, though it is reported after its period (D-192)", () => {
    const c = credibility([{ kind: "guidance", dueBy: plainDate("2026-06-30"), outcome: "delivered", resolvedOn: plainDate("2026-08-20") }, { kind: "milestone", dueBy: plainDate("2026-06-30"), outcome: "delivered", resolvedOn: plainDate("2026-08-20") }], plainDate("2027-01-01"));
    expect(c.onTimePercent!.toString()).toBe("50");
  });
});

describe("judgeGuidance (D-192)", () => {
  const d = (x: string) => toDecimal(x);
  const range = (low: string | null, high: string | null, better: "higher" | "lower") => ({ low: low === null ? null : d(low), high: high === null ? null : d(high), better });
  it("is kept at the near end or better, partly within 5% of it, else missed", () => {
    // 5% of 180 is 9, so 171 is the last that is partly kept; 5% of 2,000 is 100.
    for (const [actual, want] of [["210", "delivered"], ["180", "delivered"], ["171", "partly"], ["170.9", "missed"]]) expect(judgeGuidance(range("180", "200", "higher"), d(actual!))).toBe(want);
    for (const [actual, want] of [["1800", "delivered"], ["2000", "delivered"], ["2100", "partly"], ["2101", "missed"]]) expect(judgeGuidance(range("1900", "2000", "lower"), d(actual!))).toBe(want);
  });
  it("works for a guided loss and gives no verdict without the end that decides", () => {
    // A loss of 20 to 25: 5% of 25 is 1.25.
    for (const [actual, want] of [["-25", "delivered"], ["-26.25", "partly"], ["-26.3", "missed"]]) expect(judgeGuidance(range("-25", "-20", "higher"), d(actual!))).toBe(want);
    expect(judgeGuidance(range(null, "200", "higher"), d("190"))).toBeNull();
  });
});
