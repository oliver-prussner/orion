import type { DiscoveryEvidence } from "./discovery-evidence";
import type { IdeaStage } from "./ideas";

/**
 * Which new companies Orion found, and what each one needs next, so a
 * scheduled Claude session can take one from "found" to "ready for ollie to
 * decide" a step at a time. Pure rules shared by Discover and the connector.
 */

/** How long ASX pre-screens stay in "Found by Orion" (the ASX follow-up runs monthly, a few names at a time). */
const ASX_FOUND_DAYS = 90;

export interface FoundSignal {
  readonly securityId: string;
  readonly kind: string;
  readonly reference: string;
  readonly createdAt: Date;
}

/** The latest run of one reference family (e.g. "prescreen:"), in the order the job recorded it (best first). */
function latestRun<S extends FoundSignal>(signals: readonly S[], prefix: string): S[] {
  const mine = signals.filter((s) => s.reference.startsWith(prefix));
  const latest = mine.reduce<string | null>((ref, s) => (ref === null || s.reference > ref ? s.reference : ref), null);
  return mine.filter((s) => s.reference === latest).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}

/**
 * Discovery candidates: the latest US pre-screen in rank order, the latest
 * inflection screen (companies turning up), then the ASX follow-ups of the
 * last 90 days, newest first.
 */
export function foundByOrion<S extends FoundSignal>(signals: readonly S[], now: Date): S[] {
  const prescreens = signals.filter((s) => s.kind === "discovery_prescreen");
  const since = now.getTime() - ASX_FOUND_DAYS * 24 * 3600 * 1000;
  const asx = prescreens.filter((s) => s.reference.startsWith("prescreen-asx:") && s.createdAt.getTime() >= since).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return [...latestRun(prescreens, "prescreen:"), ...latestRun(signals.filter((s) => s.kind === "discovery_inflection"), "inflection:"), ...asx];
}

/** Drafts already waiting for ollie on one company. */
export interface PendingDrafts {
  readonly valuation: boolean;
  readonly bearCase: boolean;
  readonly qualityScore: boolean;
  readonly opportunityScore: boolean;
  /** Results or a big announcement after the waiting valuation was written (D-113). */
  readonly newsSince?: { readonly on: string; readonly text: string } | null;
}

export type NextStepKey = "research" | "looked_at" | "wait_for_data" | "valuation" | "bear_case" | "quality_score" | "opportunity_score" | "review_drafts" | "decide";

export interface NextStep {
  readonly step: NextStepKey;
  /** Who does it: Claude writes drafts, Orion collects data overnight, ollie reviews and decides. */
  readonly who: "claude" | "orion" | "ollie";
  readonly what: string;
}

/** An idea ollie has finished with needs nothing more. */
export const isOpenIdea = (stage: IdeaStage | null): boolean => stage !== "decided" && stage !== "dropped";

/** Whether ollie saved a score, even one with too little evidence for a total: asking for it again would not help. */
export interface SavedScores {
  readonly quality: boolean;
  readonly opportunity: boolean;
}

/** The next thing a new company needs before ollie can decide on it. */
export function nextResearchStep(e: DiscoveryEvidence, drafts: PendingDrafts, saved: SavedScores = { quality: e.qualityScore, opportunity: e.opportunityScore }): NextStep {
  if (e.research === "none") return { step: "research", who: "claude", what: "Research the company and save the research as a draft." };
  if (!e.hasPrice) return { step: "wait_for_data", who: "orion", what: "Orion collects its price, and its accounts if it is a US company, in the next morning run. Nothing to do until then." };
  if (!e.valuation && !drafts.valuation) return { step: "valuation", who: "claude", what: "Propose valuation inputs from the stored accounts (get_company_figures) and the research, and save them as a draft." };
  if (!e.valuation && drafts.newsSince)
    return { step: "valuation", who: "claude", what: `News came out after the waiting drafts were written (${drafts.newsSince.on}: ${drafts.newsSince.text}). Read it, correct whatever it changes in the research and the scores, and save the valuation draft again, even if its numbers stay the same.` };
  if (!e.bearCase && !drafts.bearCase) return { step: "bear_case", who: "claude", what: "Write the independent case against in a session that has not read Orion's research on this company, and save it as a draft." };
  if (!saved.quality && !drafts.qualityScore) return { step: "quality_score", who: "claude", what: "Propose the quality score judgements as a draft." };
  if (!saved.opportunity && !drafts.opportunityScore) return { step: "opportunity_score", who: "claude", what: "Propose the opportunity score judgements as a draft." };
  const waiting = [
    e.research === "draft" && "research",
    !e.valuation && "valuation",
    !e.bearCase && "case against",
    !saved.quality && "quality score",
    !saved.opportunity && "opportunity score",
  ].filter((w): w is string => typeof w === "string");
  if (waiting.length > 0) return { step: "review_drafts", who: "ollie", what: `Drafts wait for ollie: ${waiting.join(", ")}.` };
  return { step: "decide", who: "ollie", what: "The evidence is in. ollie decides whether to watch it, buy it or pass." };
}
