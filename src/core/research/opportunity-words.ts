import { SERIOUS_RED_FLAGS, type StoredVerdict } from "@/core/finance";

const ACTION_WORDS = {
  buy_candidate: "buy candidate",
  wait_for_price: "good company, wait for a better price",
  special_situation: "cheap, but not a top business: keep it small",
  not_now: "not now: neither cheap enough nor a top business",
  insufficient_evidence: "not enough evidence",
} as const;

/**
 * Orion's opportunity verdict in plain words. A score that is high enough can
 * still be held back, by news newer than its valuation or by a missing check;
 * "wait for a better price" would then send ollie looking at the wrong thing.
 */
export function verdictWords(verdict: { readonly action: StoredVerdict["action"]; readonly reasons?: readonly string[] }): string {
  const reasons = verdict.reasons ?? [];
  if (reasons.includes(SERIOUS_RED_FLAGS)) return "serious red flags, so not a buy at any price";
  if (reasons.some((r) => r.startsWith("On hold until the valuation is updated"))) return "on hold until its valuation is updated";
  if (reasons.some((r) => r.startsWith("Not a buy candidate yet"))) return "scores well, but not a buy yet";
  if (reasons.some((r) => r.startsWith("No verdict yet"))) return "no verdict until its quality score has enough evidence";
  return ACTION_WORDS[verdict.action];
}

/** The same words to start a line with. */
export function verdictTitle(verdict: Parameters<typeof verdictWords>[0]): string {
  const words = verdictWords(verdict);
  return words.charAt(0).toUpperCase() + words.slice(1);
}
