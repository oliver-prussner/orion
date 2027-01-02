import { describe, expect, it } from "vitest";
import type { ScoreRun } from "@/core/db/repositories/score-runs";
import { toDecimal } from "@/core/finance";
import { rankOpportunities } from "@/core/research/opportunity-ranking";
import { mainRiskOf, opportunityCards, riskWords } from "./opportunities";

const run = (over: Partial<ScoreRun> & Pick<ScoreRun, "kind">): ScoreRun => ({
  id: "r",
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

const empty = { bearCases: new Map(), bearValues: new Map(), invalidation: new Map(), killCriteria: new Map(), risk: new Map() };

describe("opportunityCards", () => {
  const ranking = rankOpportunities(
    new Map([
      ["a", { opportunity: run({ kind: "opportunity", verdict: { score: "72", capped: false, action: "buy_candidate", reasons: [] } }), quality: run({ kind: "quality", total: toDecimal(68), grade: "A" }) }],
      ["b", { opportunity: run({ kind: "opportunity", total: toDecimal(55) }) }],
      ["c", { opportunity: run({ kind: "opportunity", grade: "D", total: null }) }],
    ]),
  );
  const securities = new Map([
    ["a", { ticker: "AAA", name: "Alpha Example" }],
    ["c", { ticker: "CCC", name: "Gamma Example" }],
  ]);

  it("builds each card with its reasons, bear case and what would prove it wrong", () => {
    const { cards, more, notEnoughEvidence } = opportunityCards({
      ...empty,
      ranking,
      securities,
      bearCases: new Map([["a", { summary: "Grade falls at depth.", verdict: "moderate" as const, versionNumber: 2 }]]),
      bearValues: new Map([["a", { bearValue: toDecimal("0.80"), currency: "AUD", versionNumber: 3 }]]),
      invalidation: new Map([["a", "Drilling misses the extension."]]),
      killCriteria: new Map([["a", ["Cash runway under 4 quarters."]]]),
    });
    expect(cards.map((c) => c.ticker)).toEqual(["AAA", "Unknown"]);
    const a = cards[0]!;
    expect(a.quality?.total?.toString()).toBe("68");
    expect(a.reasons).toEqual(["Strongest: Expected return; weakest: Catalysts"]);
    expect(a.bearCase?.verdict).toBe("moderate");
    expect(a.bearValue?.bearValue.toString()).toBe("0.8");
    expect(a.provenWrong).toEqual(["Drilling misses the extension.", "Cash runway under 4 quarters."]);
    expect(cards[1]!.reasons[0]).toContain("no caps were checked");
    expect(cards[1]!.bearCase).toBeNull();
    expect(cards[1]!.provenWrong).toEqual([]);
    expect(more).toBe(0);
    expect(notEnoughEvidence).toEqual([{ securityId: "c", ticker: "CCC", asOf: "2026-12-19" }]);
  });

  it("names the main risk in the case against while nothing says when to give up", () => {
    const against = (mainRisk: string | null) => new Map([["a", { summary: "Summary.", verdict: "moderate" as const, versionNumber: 1, mainRisk }]]);
    const wrongIf = (over: object) => opportunityCards({ ...empty, ranking, securities, ...over }).cards[0]!.provenWrong;
    expect(wrongIf({ bearCases: against("The supply deal ends.") })).toEqual(["The main risk in the case against comes true: The supply deal ends."]);
    expect(wrongIf({ bearCases: against("The supply deal ends."), killCriteria: new Map([["a", ["Sales fall."]]]) })).toEqual(["Sales fall."]);
    expect(wrongIf({ bearCases: against(null) })).toEqual([]);
    expect(mainRiskOf([{ title: "First", severity: "major" }, { title: "Breaks it", severity: "thesis_breaking" }])).toBe("Breaks it");
    expect(mainRiskOf([{ title: "First", severity: "major" }])).toBe("First");
    expect([mainRiskOf([]), mainRiskOf("old")]).toEqual([null, null]);
  });

  it("keeps to the limit and counts the rest", () => {
    const { cards, more } = opportunityCards({ ...empty, ranking, securities }, 1);
    expect(cards).toHaveLength(1);
    expect(more).toBe(1);
  });

  it("describes the risk rating", () => {
    const words = riskWords({ rating: { rating: 4, parts: [] }, volatility: toDecimal("0.7"), largestFall: toDecimal("0.5"), from: "2025-12-19" as never, to: "2026-12-18" as never });
    expect(words).toBe("4/5 (high) from price swings and the largest fall since 2025-12-19");
  });
});
