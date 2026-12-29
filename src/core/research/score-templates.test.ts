import { describe, expect, it } from "vitest";
import { proposalFormValues, scoreProposalProblems, scoreTemplate } from "./score-templates";

const ok = {
  kind: "quality" as const,
  templateId: "quality-standard",
  judgements: { pricing_power: { score: 7.5, reason: "Raised prices twice without losing volume (annual report p. 12)." } },
  metrics: { industry_growth: { value: " 0.05 ", source: "Industry report 2026", category: 5 } },
};

describe("score proposals", () => {
  it("accepts judgements and metrics that fit the template", () => {
    expect(scoreProposalProblems(ok)).toEqual([]);
  });

  it("names every problem: wrong template, unknown keys, wrong kinds, bad values and measured factors", () => {
    expect(scoreProposalProblems({ ...ok, templateId: "opportunity" })).toEqual(['"opportunity" is not a quality template.']);
    const problems = scoreProposalProblems({
      ...ok,
      judgements: { pricing_power: { score: 6, reason: "x" }, nope: { score: 5, reason: "x" }, industry_growth: { score: 5, reason: "x" }, market_share: { score: 5, reason: " " } },
      metrics: { roic_5y: { value: "0.2", source: "x", category: 2 }, industry_growth: { value: "5%", source: "x", category: 2 }, customer_concentration: { value: "0.1", source: "x", category: 1 } },
    });
    expect(problems).toEqual([
      "pricing_power: score must be 0, 2.5, 5, 7.5 or 10.",
      "nope: not a sub-factor of quality-standard.",
      "industry_growth: a measured figure, give it under metrics.",
      "market_share: give a reason of at most 500 characters.",
      "roic_5y: Orion works this out itself; leave it out.",
      "industry_growth: value must be a plain decimal such as 0.12.",
      "customer_concentration: evidence category must be one of 2, 3, 4, 5, 7.",
    ]);
  });

  it("lets the debt figures be given for a company whose accounts leave them out (D-075)", () => {
    const source = "Annual report FY2026, note 14: no borrowings";
    expect(scoreProposalProblems({ ...ok, metrics: { interest_cover: { value: "12", source, category: 2 }, net_debt_to_ebitda: { value: "-0.8", source, category: 2 } } })).toEqual([]);
  });

  it("refuses opportunity factors Orion measures from the valuation and prices", () => {
    expect(scoreProposalProblems({ kind: "opportunity", templateId: "opportunity", judgements: {}, metrics: { upside_to_downside: { value: "2", source: "x", category: 7 } } })).toEqual([
      "upside_to_downside: Orion works this out itself; leave it out.",
    ]);
    expect(scoreTemplate("opportunity", "opportunity")?.kind).toBe("opportunity");
    expect(scoreTemplate("quality", "opportunity")).toBeNull();
  });

  it("turns a proposal into the score form's field values", () => {
    expect(proposalFormValues(ok)).toEqual({
      "score.pricing_power": "7.5",
      "reason.pricing_power": "Raised prices twice without losing volume (annual report p. 12).",
      "value.industry_growth": "0.05",
      "source.industry_growth": "Industry report 2026",
      "category.industry_growth": "5",
    });
  });
});
