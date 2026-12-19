import { describe, expect, it } from "vitest";
import { answeredCount, IDEA_CARD_FIELDS, IdeaCardAnswersSchema, ideaCard, judgementAnswers } from "./idea-card";

describe("opportunity card", () => {
  it("has ollie's ten questions", () => {
    expect(IDEA_CARD_FIELDS).toHaveLength(10);
  });

  it("starts every answer unknown and counts answered and judgement-based answers", () => {
    const card = ideaCard({
      what_happened: { status: "answered", text: "Made-up: a contract was announced.", category: "company_reported" },
      why_overlooked: { status: "answered", text: "Made-up: no brokers cover it.", category: "analytical_inference" },
    });
    expect(answeredCount(card)).toBe(2);
    expect(judgementAnswers(card)).toEqual(["why_overlooked"]);
    expect(card.evidence).toEqual({ status: "unknown" });
    expect(IdeaCardAnswersSchema.safeParse(card).success).toBe(true);
  });

  it("refuses an answer without a category, an unknown key or an empty answer", () => {
    expect(IdeaCardAnswersSchema.safeParse({ ...ideaCard(), evidence: { status: "answered", text: "x" } }).success).toBe(false);
    expect(IdeaCardAnswersSchema.safeParse({ ...ideaCard(), extra: { status: "unknown" } }).success).toBe(false);
    expect(IdeaCardAnswersSchema.safeParse({ ...ideaCard(), evidence: { status: "answered", text: " ", category: "speculation" } }).success).toBe(false);
  });
});
