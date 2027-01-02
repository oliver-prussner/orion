import { describe, expect, it } from "vitest";
import { plainDate } from "../dates";
import { toDecimal } from "../decimal";
import {
  computeScore,
  OPPORTUNITY_V1,
  OPPORTUNITY_V2,
  opportunityVerdict,
  QUALITY_EXPLORER_V1,
  QUALITY_STANDARD_V1,
  riskRating,
  SCORE_TEMPLATES,
  scoreFromAnchors,
  scoreMovers,
  ScoringError,
  validateTemplate,
  type InputEvidence,
  type RubricScore,
  type ScoreInputs,
  type ScoreTemplate,
} from "./index";

const asOf = plainDate("2026-12-19");
const ev: InputEvidence = { asOf: plainDate("2026-08-28"), category: 2, source: "Annual report FY2026" };
const metric = (value: string) => ({ kind: "metric" as const, value: toDecimal(value), evidence: ev });
const judged = (score: RubricScore) => ({ kind: "rubric" as const, score, evidence: ev, reason: "test" });
const f1 = (d: { toFixed(n: number): string } | null) => (d === null ? null : d.toFixed(1));

/** A tiny template so totals can be worked by hand: pillar A 60 (two metrics), pillar B 40 (one rubric). */
const tiny: ScoreTemplate = {
  id: "tiny",
  version: 1,
  kind: "quality",
  label: "test",
  pillars: [
    {
      key: "a",
      label: "A",
      weight: 60,
      why: "",
      subFactors: [
        { key: "m1", label: "M1", kind: "metric", unit: "x", anchors: [{ at: "0", score: 0 }, { at: "10", score: 10 }] },
        { key: "m2", label: "M2", kind: "metric", unit: "x", share: 2, anchors: [{ at: "0", score: 10 }, { at: "4", score: 0 }] },
      ],
    },
    { key: "b", label: "B", weight: 40, why: "", subFactors: [{ key: "r1", label: "R1", kind: "rubric", levels: ["0", "2.5", "5", "7.5", "10"] }] },
  ],
};

describe("scoreFromAnchors", () => {
  it("interpolates between anchors and holds the end scores beyond them (hand-worked)", () => {
    const a = [{ at: "0", score: 10 }, { at: "2", score: 5 }, { at: "4", score: 0 }];
    expect(scoreFromAnchors("-1", a).toString()).toBe("10");
    expect(scoreFromAnchors("1", a).toString()).toBe("7.5");
    expect(scoreFromAnchors("3", a).toString()).toBe("2.5");
    expect(scoreFromAnchors("9", a).toString()).toBe("0");
  });

  it("refuses anchors that are not strictly increasing", () => {
    expect(() => scoreFromAnchors("1", [{ at: "2", score: 0 }, { at: "2", score: 10 }])).toThrow(ScoringError);
  });
});

describe("templates", () => {
  it("every shipped template adds to exactly 100 and has valid anchors", () => {
    for (const t of SCORE_TEMPLATES) expect(() => validateTemplate(t)).not.toThrow();
  });

  it("refuses a template whose weights do not add to 100", () => {
    expect(() => validateTemplate({ ...tiny, pillars: [tiny.pillars[0]!] })).toThrow(/add to 60/);
  });
});

describe("computeScore", () => {
  it("adds weighted sub-factor points to the total (hand-worked)", () => {
    // m1 = 8 -> 8/10; pillar A share 1 of 3 = 20 points max -> 16. m2 = 1 -> 7.5; 40 max -> 30. r1 7.5 of 40 -> 30. Total 76.
    const r = computeScore(tiny, { m1: metric("8"), m2: metric("1"), r1: judged(7.5) }, asOf);
    expect(f1(r.total)).toBe("76.0");
    expect(r.pillars.map((p) => f1(p.points))).toEqual(["46.0", "30.0"]);
    // Range only from the rubric: 7.5 +/- 1.25 of 40 points = +/- 5.
    expect([f1(r.low), f1(r.high)]).toEqual(["71.0", "81.0"]);
    expect(r.grade).toBe("A");
    expect(r.strongest).toBe("a");
    expect(r.weakest).toBe("b");
  });

  it("scores missing data at 5, widens the range and lowers the grade (hand-worked)", () => {
    // r1 missing: 5 of 40 = 20 -> total 66; range +/- 2.5 of 40 = +/- 10; coverage 60% -> grade C.
    const r = computeScore(tiny, { m1: metric("8"), m2: metric("1") }, asOf);
    expect(f1(r.total)).toBe("66.0");
    expect([f1(r.low), f1(r.high)]).toEqual(["56.0", "76.0"]);
    expect(r.coverage.toString()).toBe("0.6");
    expect(r.grade).toBe("C");
    expect(r.missing).toEqual(["r1"]);
  });

  it("shows no total when evidence covers under half the weight", () => {
    const r = computeScore(tiny, { r1: judged(10) }, asOf);
    expect(r.grade).toBe("D");
    expect(r.total).toBeNull();
    expect(f1(r.rawTotal)).toBe("70.0");
  });

  it("counts stale evidence at half its weight in coverage", () => {
    const old = { ...ev, asOf: plainDate("2025-01-01") };
    const r = computeScore(tiny, { m1: { kind: "metric", value: toDecimal("8"), evidence: old }, m2: metric("1"), r1: judged(5) }, asOf);
    // m1 backs 20 x 0.5 = 10, m2 40, r1 40: coverage 0.9 -> A.
    expect(r.coverage.toString()).toBe("0.9");
    expect(r.pillars[0]!.subFactors[0]!.status).toBe("stale");
  });

  it("refuses evidence dated after the score date (no look-ahead)", () => {
    expect(() => computeScore(tiny, { m1: { kind: "metric", value: toDecimal("1"), evidence: { ...ev, asOf: plainDate("2027-01-01") } } }, asOf)).toThrow(/look-ahead/);
  });

  it("refuses unknown keys, wrong input kinds and off-scale rubric scores", () => {
    expect(() => computeScore(tiny, { nope: metric("1") }, asOf)).toThrow(/unknown/);
    expect(() => computeScore(tiny, { r1: metric("1") }, asOf)).toThrow(/expected a rubric/);
    expect(() => computeScore(tiny, { r1: judged(3 as RubricScore) }, asOf)).toThrow(/rubric score/);
  });

  it("scores a strong standard-template company with every input (hand-worked)", () => {
    const inputs: ScoreInputs = {
      roic_5y: metric("0.20"), roic_stability: metric("0.02"), pricing_power: judged(7.5), moat_rubric: judged(7.5), market_share: judged(7.5),
      net_debt_to_ebitda: metric("0"), interest_cover: metric("10"), current_ratio: metric("2"), cash_conversion: metric("1.1"), share_growth_3y: metric("0"),
      revenue_cagr_5y: metric("0.08"), eps_cagr_5y: metric("0.08"), fcf_ps_cagr_5y: metric("0.08"), runway: judged(5), growth_trend: judged(5),
      guidance_delivery: metric("0.9"), capital_allocation: judged(7.5), insider_alignment: judged(5), governance: judged(7.5),
      industry_growth: metric("0.03"), competitive_intensity: judged(5), cyclicality: judged(5), customer_concentration: metric("0.2"), disruption: judged(5),
    };
    // Moat: (10 + 10 + 7.5 x 3) / 5 = 8.5 -> 21.25. Financial 10 -> 20. Growth 5 -> 10.
    // Management (10 + 7.5 + 5 + 7.5) / 4 = 7.5 -> 11.25. Industry 5 -> 10. Total 72.5.
    const r = computeScore(QUALITY_STANDARD_V1, inputs, asOf);
    expect(f1(r.total)).toBe("72.5");
    expect(r.strongest).toBe("financial_strength");
    expect(r.grade).toBe("A");
  });

  it("scores an explorer on its own template (hand-worked)", () => {
    const r = computeScore(QUALITY_EXPLORER_V1, { runway_quarters: metric("4"), dilution_3y: metric("0.15"), study_stage: judged(5), permits: judged(5) }, asOf);
    // Everything measured or missing sits at 5, so the total is 50; backed weight 25 + 15 = 40% -> grade D.
    expect(f1(r.rawTotal)).toBe("50.0");
    expect(r.grade).toBe("D");
  });
});

describe("scoreMovers", () => {
  it("lists the sub-factors with the largest possible swing first", () => {
    const r = computeScore(tiny, { m1: metric("8"), m2: metric("1"), r1: judged(7.5) }, asOf);
    // r1: up 10, down -30; m2: up 10, down -30; m1: up 4, down -16. Ties broken by key.
    expect(scoreMovers(r).map((m) => [m.key, f1(m.up), f1(m.down)])).toEqual([["m2", "10.0", "-30.0"], ["r1", "10.0", "-30.0"], ["m1", "4.0", "-16.0"]]);
  });
});

describe("opportunity template version 2 (D-079)", () => {
  /** A share priced at 1, from its bear and bull values and its expected return above the required one; everything judged is neutral. */
  const share = (template: ScoreTemplate, bear: string, bull: string, excess: string, gap: string) => {
    const loss = toDecimal(1).minus(bear);
    const inputs: Record<string, ScoreInputs[string]> = {
      excess_return_3y: metric(excess), upside_to_downside: metric(toDecimal(bull).minus(1).dividedBy(loss).toString()), bear_loss: metric(loss.toString()), growth_gap: metric(gap),
      surprise_record: judged(5), revisions: judged(5), catalyst_strength: judged(5), price_to_200d: metric("1"), claims_checked: metric("0.5"), independent_confirmation: judged(5), liquidity_multiple: metric("5"), portfolio_fit: judged(5),
    };
    if (template.version === 1) inputs.price_to_bear = metric(toDecimal(1).dividedBy(bear).toString());
    return computeScore(template, inputs, asOf).total;
  };

  it("puts a possible four-fold gain ahead of a safe small one, which version 1 did not", () => {
    const big = ["0.5", "4", "0.25", "0.05"] as const;
    const safe = ["0.9", "1.4", "0.06", "0.02"] as const;
    expect(share(OPPORTUNITY_V1, ...big)!.lessThan(share(OPPORTUNITY_V1, ...safe)!)).toBe(true);
    // Return 17.5 of 17.5; upside six times the loss (3 / 0.5) 9 of 10, so 15.75; loss of half 2 of 10, so 2;
    // growth gap 10, two neutral, so 13.33; the rest neutral, 7.5 + 5 + 5: 66.1.
    expect(f1(share(OPPORTUNITY_V2, ...big))).toBe("66.1");
    expect(share(OPPORTUNITY_V2, ...big)!.greaterThan(share(OPPORTUNITY_V2, ...safe)!)).toBe(true);
  });

  it("still scores a fairly priced company well below the cut-off", () => {
    // Return 4 of 10, so 7; upside 1.25 times the loss 3.125 of 10, so 5.5; loss of 40% 4 of 10, so 4; the rest neutral, 10 + 7.5 + 5 + 5: 44.0.
    expect(f1(share(OPPORTUNITY_V2, "0.6", "1.5", "0", "0"))).toBe("44.0");
  });

  it("gives having already risen half the points a dated catalyst gets", () => {
    const at = (key: string, input: ScoreInputs[string]) => computeScore(OPPORTUNITY_V2, { [key]: input }, asOf).pillars.find((p) => p.key === "catalysts")!.subFactors.find((f) => f.key === key)!.maxPoints.toString();
    expect([at("catalyst_strength", judged(5)), at("price_to_200d", metric("1"))]).toEqual(["10", "5"]);
  });
});

describe("opportunityVerdict", () => {
  const opp = (excess: string) =>
    computeScore(
      OPPORTUNITY_V1,
      {
        excess_return_3y: metric(excess), upside_to_downside: metric("4"), bear_loss: metric("0.1"), price_to_bear: metric("1"),
        growth_gap: metric("0.05"), surprise_record: judged(10), revisions: judged(10), catalyst_strength: judged(10), price_to_200d: metric("1.2"),
        claims_checked: metric("0.9"), independent_confirmation: judged(10), liquidity_multiple: metric("20"), portfolio_fit: judged(10),
      },
      asOf,
    );
  const quality = (score: RubricScore) => computeScore(tiny, { m1: metric(String(score)), m2: metric(String(4 - (score * 4) / 10)), r1: judged(score) }, asOf);
  const gates = { belowRequiredReturn: false, hasBearCase: true, killCriterionBroken: false, policyBreach: false, seriousRedFlags: false, qualityGrade: "A" as const, newsSinceValuation: null, oldPriceFrom: null };

  it("labels a high-quality, high-opportunity company a buy candidate", () => {
    // Opportunity: every factor 10 except price_to_200d 7.5 (half of 15 points' pillar) -> 100 - 1.875 = 98.1.
    const v = opportunityVerdict(opp("0.15"), quality(10), gates);
    expect(f1(v.score)).toBe("98.1");
    expect(v.action).toBe("buy_candidate");
  });

  it("caps the score at 50 when expected return is below the required return", () => {
    const v = opportunityVerdict(opp("0.15"), quality(10), { ...gates, belowRequiredReturn: true });
    expect(f1(v.score)).toBe("50.0");
    expect(v.capped).toBe(true);
    expect(v.action).toBe("wait_for_price");
  });

  it("blocks the buy-candidate label without a bear case or with a broken kill criterion", () => {
    const v = opportunityVerdict(opp("0.15"), quality(10), { ...gates, hasBearCase: false, killCriterionBroken: true });
    expect(v.action).toBe("wait_for_price");
    expect(v.reasons[0]).toMatch(/no accepted case against; a kill criterion is broken/);
  });

  it("calls a low-quality, high-opportunity company a special situation", () => {
    expect(opportunityVerdict(opp("0.15"), quality(2.5), gates).action).toBe("special_situation");
    // It has to pass the same checks as a buy candidate (D-206).
    for (const [gate, why] of [[{ hasBearCase: false }, "no accepted case against"], [{ killCriterionBroken: true }, "a kill criterion is broken"], [{ policyBreach: true }, "buying would break a policy limit"]] as const) {
      const v = opportunityVerdict(opp("0.15"), quality(2.5), { ...gates, ...gate });
      expect([v.action, v.reasons]).toEqual(["not_now", [`Not a buy candidate yet: ${why}.`]]);
    }
  });

  it("holds back a pick whose valuation is older than the news, and says why (D-115)", () => {
    const old = { ...gates, newsSinceValuation: "2027-02-20: Half year results (made-up)" };
    const good = opportunityVerdict(opp("0.15"), quality(10), old);
    expect([f1(good.score), good.action, good.reasons]).toEqual(["98.1", "wait_for_price", ["On hold until the valuation is updated for news since it was done (2027-02-20: Half year results (made-up))."]]);
    expect(opportunityVerdict(opp("0.15"), quality(2.5), old).action).toBe("not_now");
    // Nothing to hold back when it is no pick anyway.
    expect(opportunityVerdict(opp("0.15"), quality(10), { ...old, belowRequiredReturn: true }).reasons).toHaveLength(1);
  });

  it("never makes a pick of a company whose governance has serious red flags, whatever the score (D-186)", () => {
    const flagged = { ...gates, seriousRedFlags: true };
    const good = opportunityVerdict(opp("0.15"), quality(10), flagged);
    expect([f1(good.score), good.action]).toEqual(["98.1", "wait_for_price"]);
    expect(good.reasons).toEqual([expect.stringMatching(/serious red flags/)]);
    expect(opportunityVerdict(opp("0.15"), quality(2.5), flagged).action).toBe("not_now");
  });

  it("holds back a pick whose price is too old to buy at (D-118)", () => {
    const old = { ...gates, oldPriceFrom: "2027-01-04" };
    const good = opportunityVerdict(opp("0.15"), quality(10), old);
    expect([good.action, good.reasons]).toEqual(["wait_for_price", ["Not a buy candidate yet: Orion's newest price is from 2027-01-04, too old to act on."]]);
    expect(opportunityVerdict(opp("0.15"), quality(2.5), old).action).toBe("not_now");
  });

  it("reports insufficient evidence when the quality grade is D", () => {
    const v = opportunityVerdict(opp("0.15"), null, { ...gates, qualityGrade: "D" });
    expect(v.action).toBe("insufficient_evidence");
    expect(v.score).toBeNull();
    // It names the score that is short: this opportunity score has all its evidence (D-124).
    expect(v.reasons).toEqual([expect.stringMatching(/^No verdict yet: the quality score has too little evidence/)]);
    expect(opportunityVerdict({ ...opp("0.15"), total: null }, quality(10), gates).reasons).toEqual([expect.stringMatching(/^Too little evidence for an opportunity score/)]);
  });
});

describe("riskRating", () => {
  it("averages the parts, rounding up (hand-worked)", () => {
    // Volatility 0.30 -> 3; drawdown 0.25 -> 2; net debt 1 -> 2. Average 7/3 -> 3.
    expect(riskRating({ volatility: "0.30", maxDrawdown: "0.25", netDebtToEbitda: "1" }).rating).toBe(3);
  });

  it("never rates more than one step below the worst single risk", () => {
    // Three low parts (1) and one register item 5 x 5 = 25 -> 5. Average 2 -> held at 4.
    expect(riskRating({ volatility: "0.1", maxDrawdown: "0.1", netDebtToEbitda: "-1", register: [{ kind: "regulatory", likelihood: 5, impact: 5 }] }).rating).toBe(4);
  });

  it("needs at least one input and whole-number register scores", () => {
    expect(() => riskRating({})).toThrow(ScoringError);
    expect(() => riskRating({ register: [{ kind: "execution", likelihood: 6, impact: 1 }] })).toThrow(ScoringError);
  });
});
