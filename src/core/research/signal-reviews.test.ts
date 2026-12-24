import { describe, expect, it } from "vitest";
import { plainDate, toDecimal, type OutlookEstimate, type OutlookResult } from "@/core/finance";
import { needsReview, signalLessons, type CountedReview } from "./signal-reviews";

const estimate = (months: OutlookEstimate["months"]): OutlookEstimate => ({ months, expected: toDecimal(0), low50: toDecimal("-0.05"), high50: toDecimal("0.05"), low80: toDecimal("-0.1"), high80: toDecimal("0.1"), beatProbability: toDecimal("0.5") });
const done = (excess: string): OutlookResult => ({ status: "done", due: plainDate("2026-09-01"), excess: toDecimal(excess), beat: Number(excess) > 0, inHalfRange: false, brier: toDecimal("0.25") });

describe("needsReview", () => {
  it("always reviews 3 and 12 months, and 1 and 6 only after a surprise", () => {
    expect(needsReview(estimate(3), done("0.01"))).toBe(true);
    expect(needsReview(estimate(12), done("0.01"))).toBe(true);
    expect(needsReview(estimate(1), done("0.1"))).toBe(false);
    expect(needsReview(estimate(1), done("0.11"))).toBe(true);
    expect(needsReview(estimate(6), done("-0.11"))).toBe(true);
    expect(needsReview(estimate(3), { status: "pending", due: plainDate("2026-09-01") })).toBe(false);
  });
});

describe("signalLessons", () => {
  const review = (signalId: string, cause: CountedReview["cause"], right = false): CountedReview => ({ signalId, kind: "large_contract", direction: "opportunity", right, cause });
  const priced = (n: number) => Array.from({ length: n }, (_, i) => review(`p${i}`, "already_priced"));

  it("needs five different signals", () => {
    expect(signalLessons(priced(4))).toEqual([]);
    // The same signal reviewed at two marks still counts once.
    expect(signalLessons([...priced(4), review("p0", "already_priced")])).toEqual([]);
    expect(signalLessons(priced(5))).toMatchObject([{ cause: "already_priced", signals: 5, reviewed: 5, text: "Large contract: of 5 reviewed signals that turned out wrong, 5 had the same main cause. The news was already in the price when it became public." }]);
  });

  it("needs half of the reviewed signals with that outcome", () => {
    const others = Array.from({ length: 6 }, (_, i) => review(`o${i}`, "no_clear_cause"));
    expect(signalLessons([...priced(5), ...others])).toEqual([]);
    expect(signalLessons([...priced(5), ...others.map((o) => ({ ...o, right: true }))])).toHaveLength(1);
  });

  it("never turns luck into a lesson", () => expect(signalLessons(Array.from({ length: 9 }, (_, i) => review(`n${i}`, "no_clear_cause")))).toEqual([]));
});
