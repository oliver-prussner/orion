import { toDecimal, type Decimal } from "../decimal";
import type { ConfidenceGrade, ScoreResult } from "./types";

/** Opportunity score cap when expected return is below the required return (D-041). */
export const BELOW_REQUIRED_CAP = 50;
/** Starting cut-off on both scores for the four actions; tested and moved only on evidence. */
export const SCORE_CUTOFF = 65;

/** What a verdict says when governance is at its lowest level (D-186). */
export const SERIOUS_RED_FLAGS = "Not a buy candidate yet: its governance is judged to have serious red flags. The reason is on the company's Scores tab.";

export interface OpportunityGates {
  /** Probability-weighted expected return a year is below the policy's required return. */
  readonly belowRequiredReturn: boolean;
  /** A published bear case exists. */
  readonly hasBearCase: boolean;
  /** Any thesis kill criterion is currently broken. */
  readonly killCriterionBroken: boolean;
  /** Buying would break an investment policy limit. */
  readonly policyBreach: boolean;
  /** Governance is judged "Serious red flags", the lowest level, in the quality score (D-186). */
  readonly seriousRedFlags: boolean;
  /** Confidence grade of the company's quality score, if it has one. */
  readonly qualityGrade: ConfidenceGrade | null;
  /** Results or a big announcement after the valuation, as "2027-02-20: Half year results"; null when there is none (D-115). */
  readonly newsSinceValuation: string | null;
  /** The date of the price the score reads, when that is too old to act on (D-118); null when it is recent. */
  readonly oldPriceFrom: string | null;
}

export type OpportunityAction = "buy_candidate" | "wait_for_price" | "special_situation" | "not_now" | "insufficient_evidence";

export interface OpportunityVerdict {
  /** Score after the hard rules; null when evidence is insufficient. */
  readonly score: Decimal | null;
  readonly capped: boolean;
  readonly action: OpportunityAction;
  /** Plain-language reasons for any cap or blocked label, in the order the rules ran. */
  readonly reasons: readonly string[];
}

/**
 * Apply the hard rules that override points (D-041) and place the company in one of
 * the four actions using the quality score. Weighted points cannot rescue a negative
 * expected return, and no "buy candidate" label without a bear case.
 */
export function opportunityVerdict(opportunity: ScoreResult, quality: ScoreResult | null, gates: OpportunityGates): OpportunityVerdict {
  const reasons: string[] = [];
  if (opportunity.total === null || gates.qualityGrade === "D" || quality?.total === null) {
    // The two scores are fixed in different places, so say which one is short.
    reasons.push(
      opportunity.total === null
        ? "Too little evidence for an opportunity score. What's missing is listed on the company's Scores tab."
        : "No verdict yet: the quality score has too little evidence behind it, and a pick needs both scores. What's missing is listed on the company's Scores tab.",
    );
    return { score: null, capped: false, action: "insufficient_evidence", reasons };
  }
  let score = opportunity.total;
  let capped = false;
  if (gates.belowRequiredReturn && score.greaterThan(BELOW_REQUIRED_CAP)) {
    score = toDecimal(BELOW_REQUIRED_CAP);
    capped = true;
    reasons.push(`Expected return is below your required return, so the score is capped at ${BELOW_REQUIRED_CAP}.`);
  }
  const highOpp = score.greaterThanOrEqualTo(SCORE_CUTOFF);
  const highQuality = quality?.total ? quality.total.greaterThanOrEqualTo(SCORE_CUTOFF) : false;
  let action: OpportunityAction = highOpp ? (highQuality ? "buy_candidate" : "special_situation") : highQuality ? "wait_for_price" : "not_now";
  // The same checks for both kinds of pick: a weaker business needs them more, not less (D-206).
  if (action === "buy_candidate" || action === "special_situation") {
    const blocks: string[] = [];
    if (!gates.hasBearCase) blocks.push("no accepted case against");
    if (gates.killCriterionBroken) blocks.push("a kill criterion is broken");
    if (gates.policyBreach) blocks.push("buying would break a policy limit");
    if (blocks.length > 0) {
      action = action === "buy_candidate" ? "wait_for_price" : "not_now";
      reasons.push(`Not a buy candidate yet: ${blocks.join("; ")}.`);
    }
  }
  // At 3 or 4 points of 100, the worst governance hardly moves the quality score, so it stops a pick on its own.
  // Said at any score: no lower price clears it, so "wait for a better price" alone would mislead.
  if (gates.seriousRedFlags) {
    if (action === "buy_candidate") action = "wait_for_price";
    if (action === "special_situation") action = "not_now";
    reasons.push(SERIOUS_RED_FLAGS);
  }
  // Values and score may be right, but nobody can buy at an old price.
  if (gates.oldPriceFrom && (action === "buy_candidate" || action === "special_situation")) {
    action = action === "buy_candidate" ? "wait_for_price" : "not_now";
    reasons.push(`Not a buy candidate yet: Orion's newest price is from ${gates.oldPriceFrom}, too old to act on.`);
  }
  // A price that fell on bad news looks cheap against values worked out before it.
  if (gates.newsSinceValuation && (action === "buy_candidate" || action === "special_situation")) {
    action = action === "buy_candidate" ? "wait_for_price" : "not_now";
    reasons.push(`On hold until the valuation is updated for news since it was done (${gates.newsSinceValuation}).`);
  }
  return { score, capped, action, reasons };
}
