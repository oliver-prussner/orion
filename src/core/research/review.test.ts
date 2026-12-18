import { describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import { addMonthsKeepingMonthEnd, defaultReviewDate, reportingRhythm } from "./review";

const d = plainDate;

describe("addMonthsKeepingMonthEnd", () => {
  it("keeps month ends at month ends and other days as they are", () => {
    expect(addMonthsKeepingMonthEnd(d("2025-06-30"), 6)).toBe("2025-12-31");
    expect(addMonthsKeepingMonthEnd(d("2025-12-31"), 2)).toBe("2026-02-28");
    expect(addMonthsKeepingMonthEnd(d("2024-02-29"), 12)).toBe("2025-02-28");
    expect(addMonthsKeepingMonthEnd(d("2025-06-15"), 6)).toBe("2025-12-15");
  });
});

describe("defaultReviewDate", () => {
  it("reviews a week after the next results when the reporting rhythm is known", () => {
    // Half-yearly reporter, last period 30 June 2026, published 18 Dec 2026:
    // next period end 31 Dec 2026, results by 28 Feb 2027, review 7 March 2027.
    expect(defaultReviewDate(d("2026-12-18"), { lastPeriodEnd: d("2026-06-30"), periodMonths: 6 })).toMatchObject({ date: "2027-03-07", basis: "after_results" });
    // Annual reporter, last year end 31 Dec 2025, published 18 Dec 2026: next year end 31 Dec 2026 -> 28 Feb 2027 + 7 = 7 March 2027.
    expect(defaultReviewDate(d("2026-12-18"), { lastPeriodEnd: d("2025-12-31"), periodMonths: 12 }).date).toBe("2027-03-07");
    // Published on a period end: that period's results are the next ones.
    expect(defaultReviewDate(d("2026-06-30"), { lastPeriodEnd: d("2025-06-30"), periodMonths: 12 }).date).toBe("2026-09-07");
    // Period ended but results not out yet (or not stored): still those results.
    expect(defaultReviewDate(d("2026-07-15"), { lastPeriodEnd: d("2025-06-30"), periodMonths: 12 }).date).toBe("2026-09-07");
    // Results due date already passed but not stored: the following period.
    expect(defaultReviewDate(d("2026-09-01"), { lastPeriodEnd: d("2025-06-30"), periodMonths: 12 }).date).toBe("2027-09-07");
    // Quarterly reporter: 31 Mar 2026 stored, published 10 May 2026 -> 30 June quarter, due 31 Aug, review 7 Sept.
    expect(defaultReviewDate(d("2026-05-10"), { lastPeriodEnd: d("2026-03-31"), periodMonths: 3 }).date).toBe("2026-09-07");
  });

  it("falls back to a fixed interval", () => {
    expect(defaultReviewDate(d("2026-12-18"))).toMatchObject({ date: "2027-06-18", basis: "interval" });
    expect(defaultReviewDate(d("2026-12-18"), null, 3).date).toBe("2027-03-18");
    expect(defaultReviewDate(d("2026-12-18"), { lastPeriodEnd: d("2026-06-30"), periodMonths: 5 }).basis).toBe("interval");
  });
});

describe("reportingRhythm", () => {
  it("uses the shortest period and the latest period end", () => {
    expect(
      reportingRhythm([
        { periodEnd: d("2025-06-30"), periodLength: "annual" },
        { periodEnd: d("2025-12-31"), periodLength: "half_year" },
        { periodEnd: d("2026-06-30"), periodLength: "annual" },
      ]),
    ).toEqual({ lastPeriodEnd: "2026-06-30", periodMonths: 6 });
    expect(reportingRhythm([])).toBeNull();
  });
});
