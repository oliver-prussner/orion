import { describe, expect, it } from "vitest";
import type { StoredInput, StoredVerdict } from "@/core/finance";
import { computeScore, OPPORTUNITY_CURRENT, plainDate, restoreInput, storeInput, storeVerdict, toDecimal, type OpportunityVerdict } from "@/core/finance";
import { judgedInputs, judgedOn, scoreMoved } from "./opportunity-refresh";

const rubric = (asOf: string): StoredInput => ({ kind: "rubric", score: 7.5, reason: "Made-up.", period: null, asOf, category: 7, source: "ollie's judgement" });
const metric = (value: string, asOf: string): StoredInput => ({ kind: "metric", value, period: "FY2026", asOf, category: 5, source: "Made-up report" });

describe("stored inputs", () => {
  it("come back exactly as stored, with their own evidence date", () => {
    for (const stored of [rubric("2026-12-01"), metric("0.1234567890123", "2026-11-30")]) expect(storeInput(restoreInput(stored))).toEqual(stored);
  });

  it("refuse a level the template does not have", () => {
    expect(() => restoreInput({ ...rubric("2026-12-01"), score: 6 } as StoredInput)).toThrow(/unknown level/);
  });
});

describe("judgedInputs and judgedOn", () => {
  it("leave out what Orion measures and use the newest judgement's day", () => {
    const run = { asOf: "2026-12-29", inputs: { catalyst_strength: rubric("2026-12-01"), portfolio_fit: rubric("2026-12-03"), revisions: metric("30", "2026-12-05"), liquidity_multiple: metric("30", "2026-12-05"), bear_loss: metric("0.2", "2026-12-29") } };
    expect(Object.keys(judgedInputs(run)).sort()).toEqual(["catalyst_strength", "portfolio_fit", "revisions"]);
    expect(judgedOn(run)).toBe("2026-12-03");
    expect(judgedOn({ asOf: "2026-12-29", inputs: {} })).toBe("2026-12-29");
  });
});

describe("scoreMoved", () => {
  const result = computeScore(OPPORTUNITY_CURRENT, {}, plainDate("2026-12-29"));
  const verdict: OpportunityVerdict = { score: toDecimal(40), capped: false, action: "not_now", reasons: [] };
  const same = { grade: result.grade, rawTotal: result.rawTotal, verdict: storeVerdict(verdict) as StoredVerdict };

  it("ignores a move under a point and reports one of a point", () => {
    expect(scoreMoved(same, result, verdict)).toBe(false);
    expect(scoreMoved({ ...same, rawTotal: result.rawTotal.plus("0.9") }, result, verdict)).toBe(false);
    expect(scoreMoved({ ...same, rawTotal: result.rawTotal.plus(1) }, result, verdict)).toBe(true);
  });

  it("reports a new grade, action, cap or reason, and a run from before the hard rules", () => {
    expect(scoreMoved({ ...same, grade: "A" }, result, verdict)).toBe(true);
    expect(scoreMoved({ ...same, verdict: null }, result, verdict)).toBe(true);
    for (const v of [{ action: "buy_candidate" }, { capped: true }, { reasons: ["Made-up."] }]) expect(scoreMoved(same, result, { ...verdict, ...v } as OpportunityVerdict)).toBe(true);
  });
});
