import { describe, expect, it } from "vitest";
import * as finance from "@/core/finance";
import { computeScore, plainDate, storePillars, type RubricScore, type ScoreTemplate } from "@/core/finance";
import { hasSeriousRedFlags } from "./opportunity-facts";

const asOf = plainDate("2027-01-02");
const templates = Object.values(finance).filter((v): v is ScoreTemplate => typeof v === "object" && v !== null && "pillars" in v && "kind" in v && v.kind === "quality");
// Explorers are not judged on governance, so the flag cannot arise there.
const judgedOnGovernance = templates.filter((t) => t.pillars.some((p) => p.subFactors.some((f) => f.key === "governance")));
const governed = (template: ScoreTemplate, score: RubricScore) =>
  computeScore(template, { governance: { kind: "rubric", score, reason: "Made up", evidence: { asOf, category: 7, source: "Made up" } } }, asOf);

describe("hasSeriousRedFlags (D-186)", () => {
  it("reads the lowest governance level in every template that judges it, worked out now or stored", () => {
    expect(templates.filter((t) => !judgedOnGovernance.includes(t)).map((t) => t.id)).toEqual(["quality-explorer"]);
    for (const t of judgedOnGovernance) {
      expect(hasSeriousRedFlags(governed(t, 0)), t.id).toBe(true);
      expect(hasSeriousRedFlags({ pillars: storePillars(governed(t, 0)) }), t.id).toBe(true);
      expect(hasSeriousRedFlags(governed(t, 2.5)), t.id).toBe(false);
    }
  });

  it("is no flag when governance was never judged or there is no quality score", () => {
    expect(hasSeriousRedFlags(computeScore(templates[0]!, {}, asOf))).toBe(false);
    expect(hasSeriousRedFlags(null)).toBe(false);
  });
});
