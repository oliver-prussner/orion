import { z } from "zod";
import { EVIDENCE_CATEGORIES } from "@/core/sources/evidence";

/**
 * The opportunity card (intelligence design Phase 1, issue #203): ollie's ten
 * questions for every idea, each answered with its evidence category or left
 * "unknown". A card is versioned: each save is a new row, so what Orion knew
 * when is kept. Signals fill what data allows and leave the rest unknown.
 */

export const IDEA_CARD_FIELDS = [
  { key: "what_happened", label: "What has happened or is developing" },
  { key: "evidence", label: "The evidence" },
  { key: "first_available", label: "When the information first became available" },
  { key: "why_overlooked", label: "Why the market may be overlooking it" },
  { key: "what_next", label: "What could happen next" },
  { key: "financial_impact", label: "Potential financial impact" },
  { key: "price_impact", label: "Potential share price impact" },
  { key: "timeframe", label: "Expected timeframe" },
  { key: "invalidation", label: "What would invalidate it" },
  { key: "priced_in", label: "How much is already in the share price" },
] as const;

export type IdeaCardKey = (typeof IDEA_CARD_FIELDS)[number]["key"];
export const IDEA_CARD_KEYS = IDEA_CARD_FIELDS.map((f) => f.key) as [IdeaCardKey, ...IdeaCardKey[]];
export const MAX_IDEA_CARD_ANSWER = 2000;

const CATEGORY_IDS = EVIDENCE_CATEGORIES.map((c) => c.id) as [string, ...string[]];

/** One answer: text with its evidence category, or unknown. */
export const IdeaCardAnswerSchema = z.union([
  z.strictObject({ status: z.literal("unknown") }),
  z.strictObject({
    status: z.literal("answered"),
    text: z.string().trim().min(1, "Write the answer or mark it unknown.").max(MAX_IDEA_CARD_ANSWER, `Use at most ${MAX_IDEA_CARD_ANSWER} characters.`),
    category: z.enum(CATEGORY_IDS, "Choose the evidence category."),
  }),
]);
export type IdeaCardAnswer = z.infer<typeof IdeaCardAnswerSchema>;

export const IdeaCardAnswersSchema = z.strictObject(Object.fromEntries(IDEA_CARD_KEYS.map((k) => [k, IdeaCardAnswerSchema])) as Record<IdeaCardKey, typeof IdeaCardAnswerSchema>);
export type IdeaCardAnswers = Record<IdeaCardKey, IdeaCardAnswer>;

export const UNKNOWN: IdeaCardAnswer = { status: "unknown" };

/** A card with every answer unknown, then the given answers filled in. */
export function ideaCard(answers: Partial<IdeaCardAnswers> = {}): IdeaCardAnswers {
  return Object.fromEntries(IDEA_CARD_KEYS.map((k) => [k, answers[k] ?? UNKNOWN])) as IdeaCardAnswers;
}

/** How many of the ten questions have an answer. */
export function answeredCount(card: IdeaCardAnswers): number {
  return IDEA_CARD_KEYS.filter((k) => card[k].status === "answered").length;
}

/** Answers resting on judgement (categories 6 to 8) rather than a source: shown so a card full of guesses is visible as such. */
export function judgementAnswers(card: IdeaCardAnswers): IdeaCardKey[] {
  return IDEA_CARD_KEYS.filter((k) => {
    const a = card[k];
    return a.status === "answered" && ["orion_assumption", "analytical_inference", "speculation"].includes(a.category);
  });
}
