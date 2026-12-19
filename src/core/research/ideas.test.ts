import { describe, expect, it } from "vitest";
import { checkIdeaStep, currentIdeaStages, nextIdeaStages } from "./ideas";

describe("idea pipeline rules", () => {
  it("moves forward one stage at a time, can drop at any open stage and can start again after an end", () => {
    expect(nextIdeaStages(null)).toEqual(["spotted"]);
    expect(nextIdeaStages("spotted")).toEqual(["triaged", "dropped"]);
    expect(nextIdeaStages("researched")).toEqual(["decided", "dropped"]);
    expect(nextIdeaStages("dropped")).toEqual(["spotted"]);
  });

  it("needs a reason, and a source only when spotting", () => {
    expect(checkIdeaStep(null, { stage: "spotted", reason: " Cheap ", source: " Screen " })).toEqual({ stage: "spotted", reason: "Cheap", source: "Screen" });
    expect(checkIdeaStep("spotted", { stage: "triaged", reason: "Why", source: "ignored" })).toEqual({ stage: "triaged", reason: "Why", source: null });
    expect(() => checkIdeaStep(null, { stage: "spotted", reason: "Cheap" })).toThrow(/where you spotted/);
    expect(() => checkIdeaStep(null, { stage: "triaged", reason: "x" })).toThrow(/not in the pipeline can move to spotted/);
    expect(() => checkIdeaStep("spotted", { stage: "triaged", reason: "x".repeat(1001) })).toThrow(/under 1000/);
  });

  it("takes the latest recorded step per security", () => {
    const at = (s: string) => new Date(`2026-12-0${s}T00:00:00Z`);
    const latest = currentIdeaStages([
      { securityId: "A", stage: "spotted", occurredOn: "2026-12-01", createdAt: at("1") },
      { securityId: "A", stage: "triaged", occurredOn: "2026-12-01", createdAt: at("2") },
      { securityId: "B", stage: "spotted", occurredOn: "2026-12-03", createdAt: at("3") },
    ] as const);
    expect([...latest].map(([id, s]) => [id, s.stage])).toEqual([
      ["A", "triaged"],
      ["B", "spotted"],
    ]);
  });
});
