import { describe, expect, it } from "vitest";
import type { ScoreRun } from "@/core/db/repositories/score-runs";
import { toDecimal, type PlainDate } from "@/core/finance";
import { pillarLine, pillarNames, priceRisk, rankOpportunities, shownScore } from "./opportunity-ranking";

const run = (over: Partial<ScoreRun> & Pick<ScoreRun, "kind">): ScoreRun => ({
  id: `run-${Math.random()}`,
  securityId: "s",
  templateId: "opportunity.v1",
  templateVersion: 1,
  asOf: "2026-12-19",
  total: toDecimal(60),
  rawTotal: toDecimal(60),
  low: toDecimal(55),
  high: toDecimal(65),
  grade: "B",
  coverage: toDecimal("0.8"),
  strongest: "Expected return",
  weakest: "Catalysts",
  inputs: {},
  pillars: [],
  missing: [],
  verdict: null,
  trigger: "user",
  createdAt: new Date("2026-12-19T00:00:00Z"),
  ...over,
});

describe("rankOpportunities", () => {
  it("ranks by the capped verdict score, then quality, and sets aside D grades", () => {
    const latest = new Map([
      // Raw 80 but capped to 50 by a hard rule.
      ["a", { opportunity: run({ kind: "opportunity", total: toDecimal(80), verdict: { score: "50", capped: true, action: "not_now", reasons: ["Expected return below the required return: capped at 50."] } }) }],
      ["b", { opportunity: run({ kind: "opportunity", verdict: { score: "70", capped: false, action: "buy_candidate", reasons: [] } }), quality: run({ kind: "quality", total: toDecimal(60) }) }],
      ["c", { opportunity: run({ kind: "opportunity", verdict: { score: "70", capped: false, action: "wait_for_price", reasons: [] } }), quality: run({ kind: "quality", total: toDecimal(75) }) }],
      // No verdict stored: falls back to the total.
      ["d", { opportunity: run({ kind: "opportunity", total: toDecimal(65) }) }],
      ["e", { opportunity: run({ kind: "opportunity", grade: "D", total: null, verdict: { score: null, capped: false, action: "insufficient_evidence", reasons: [] } }) }],
      ["f", { quality: run({ kind: "quality" }) }],
    ]);
    const { ranked, notEnoughEvidence } = rankOpportunities(latest);
    expect(ranked.map((r) => [r.securityId, r.score.toString()])).toEqual([
      ["c", "70"],
      ["b", "70"],
      ["d", "65"],
      ["a", "50"],
    ]);
    expect(ranked[3]!.capped).toBe(true);
    expect(ranked[3]!.reasons).toHaveLength(1);
    expect(ranked[2]!.rulesApplied).toBe(false);
    expect(notEnoughEvidence.map((n) => n.securityId)).toEqual(["e"]);
  });

  it("names the strongest and weakest pillars", () => {
    const pillars = [{ key: "downside", label: "Downside protection" }] as unknown as ScoreRun["pillars"];
    expect(pillarLine({ strongest: "downside", weakest: "catalysts", pillars })).toBe("Strongest: Downside protection; weakest: Catalysts and timing");
    expect(pillarNames("Strongest: expected_return; weakest: downside")).toBe("Strongest: Risk-adjusted expected return; weakest: Downside protection");
    expect(pillarNames("Cheap against its assets.")).toBe("Cheap against its assets.");
  });
});

describe("priceRisk", () => {
  const day = (i: number) => `2026-01-${String(i + 1).padStart(2, "0")}` as PlainDate;

  it("needs enough closes", () => {
    expect(priceRisk(Array.from({ length: 20 }, (_, i) => ({ date: day(i), close: toDecimal(1) })))).toBeNull();
  });

  it("rates a flat price as lowest risk", () => {
    const r = priceRisk(Array.from({ length: 25 }, (_, i) => ({ date: day(i), close: toDecimal(2) })))!;
    expect(r.volatility.toString()).toBe("0");
    expect(r.largestFall.toString()).toBe("0");
    expect(r.rating.rating).toBe(1);
  });

  it("rates a swinging price that halves as high risk", () => {
    // Alternates 1.00 and 1.10 (about 10% daily swings), then falls to 0.50.
    const closes = Array.from({ length: 24 }, (_, i) => ({ date: day(i), close: toDecimal(i % 2 === 0 ? "1.00" : "1.10") }));
    closes.push({ date: day(24), close: toDecimal("0.55") });
    const r = priceRisk(closes)!;
    // Largest fall: 1.10 to 0.55 = 50%.
    expect(r.largestFall.toString()).toBe("0.5");
    // Volatility far above 60% a year (level 5), a 50% fall (level 3): rating 4.
    expect(r.rating.parts).toEqual([
      { part: "volatility", level: 5 },
      { part: "drawdown", level: 3 },
    ]);
    expect(r.rating.rating).toBe(4);
  });
});

describe("shownScore", () => {
  it("is the cap when a hard rule capped the score, the total otherwise", () => {
    const verdict = { action: "wait_for_price" as const, reasons: [] };
    expect(shownScore(run({ kind: "opportunity", total: toDecimal("58.1"), verdict: { ...verdict, score: "50", capped: true } }))?.toString()).toBe("50");
    expect(shownScore(run({ kind: "opportunity", total: toDecimal("58.1"), verdict: { ...verdict, score: "58.1", capped: false } }))?.toString()).toBe("58.1");
    expect(shownScore(run({ kind: "quality", total: toDecimal(70) }))?.toString()).toBe("70");
    // Too little evidence on quality gives no verdict, but the points are still worth showing.
    expect(shownScore(run({ kind: "opportunity", total: toDecimal(40), verdict: { score: null, capped: false, action: "insufficient_evidence", reasons: [] } }))?.toString()).toBe("40");
    expect(shownScore(undefined)).toBeNull();
  });
});
