import { describe, expect, it } from "vitest";
import { cautiousRate, MIN_WORDS, reportTone, toneShift } from "./report-tone";

/** A made-up report: `filler` neutral words plus the given words. */
const report = (filler: number, ...extra: string[]) => [...Array.from({ length: filler }, (_, i) => (i % 2 ? "revenue" : "grew")), ...extra];
const times = (n: number, ...words: string[]) => Array.from({ length: n }, () => words).flat();

describe("report tone", () => {
  it("counts cautious words and phrases on whole words", () => {
    const tone = reportTone(["the", "material", "weakness", "and", "headwinds", "declined", "declinedness", "going", "concern", "material"]);
    expect(tone.terms).toEqual({ "material weakness": 1, weakness: 1, headwinds: 1, declined: 1, "going concern": 1 });
    expect(tone.cautious).toBe(5);
    expect(tone.words).toBe(10);
  });

  it("gives hits per 10,000 words, and nothing for a short report", () => {
    expect(cautiousRate(reportTone(report(9_990, ...times(10, "uncertain"))))).toBe(10);
    expect(cautiousRate(reportTone(report(MIN_WORDS - 2, "adverse")))).toBeNull();
  });

  it("flags a clear rise and a newly present severe phrase, not ordinary drift", () => {
    const before = reportTone(report(10_000, ...times(10, "uncertain")));
    const steady = reportTone(report(10_000, ...times(12, "uncertain")));
    expect(toneShift(before, steady)).toBeNull();
    const worse = reportTone(report(10_000, ...times(10, "uncertain"), ...times(9, "headwinds")));
    // 10 in 10,010 words is 9.99 per 10,000; 19 in 10,019 is 18.96.
    expect(toneShift(before, worse)).toEqual({ before: 9.99, after: 18.96, rose: true, rising: [{ term: "headwinds", before: 0, after: 9 }], newSevere: [] });
    const concern = reportTone(report(10_000, ...times(10, "uncertain"), "going", "concern"));
    expect(toneShift(before, concern)).toMatchObject({ rose: false, newSevere: ["going concern"] });
    expect(toneShift(concern, concern)).toBeNull();
  });
});
