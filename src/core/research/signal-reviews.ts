import { toDecimal, type OutlookEstimate, type OutlookHorizon, type OutlookResult } from "@/core/finance";
import { SIGNAL_LABELS, type SignalKind } from "./signals";

/**
 * Learning from measured signals (D-055). A review names the main cause of one
 * result from a fixed list, so causes can be counted. A cause becomes a lesson
 * only once it repeats across enough different signals; until then it is one
 * story about one share. Lessons are shown beside new signals and never change
 * an estimate: only measured results do that.
 */
export const REVIEW_CAUSES = {
  thesis_played_out: "What the signal pointed to happened",
  already_priced: "The news was already in the price when it became public",
  signal_was_routine: "The event was routine and meant less than it seemed",
  later_company_news: "Later company news outweighed it",
  sector_or_commodity: "The company's sector or commodity moved it",
  funding_or_dilution: "New shares or funding needs changed the outcome",
  takeover: "A takeover offer decided the price",
  no_clear_cause: "No clear cause: within the share's ordinary moves",
} as const;
export type ReviewCause = keyof typeof REVIEW_CAUSES;
export const REVIEW_CAUSE_KEYS = Object.keys(REVIEW_CAUSES) as [ReviewCause, ...ReviewCause[]];

/** Marks always reviewed. The 1 and 6 month marks are reviewed only after a surprise, since most of what they show is noise. */
const REVIEWED_MONTHS: readonly OutlookHorizon[] = [3, 12];
/** Different signals that must share a cause before it counts as a lesson (ollie: repeat 5 to 10 times). */
export const MIN_SIGNALS_FOR_LESSON = 5;
/** And their share of the reviewed signals of that kind and outcome. */
export const MIN_SHARE_FOR_LESSON = "0.5";

/** Whether a measured mark deserves a review: the 3 and 12 month marks, or a result outside the range that holds four times in five. */
export function needsReview(estimate: OutlookEstimate, result: OutlookResult): boolean {
  if (result.status !== "done") return false;
  if (REVIEWED_MONTHS.includes(estimate.months)) return true;
  return result.excess.lessThan(estimate.low80) || result.excess.greaterThan(estimate.high80);
}

export interface CountedReview {
  readonly signalId: string;
  readonly kind: string;
  readonly direction: "opportunity" | "warning";
  readonly right: boolean;
  readonly cause: ReviewCause;
}

export interface SignalLesson {
  readonly kind: string;
  readonly direction: "opportunity" | "warning";
  readonly right: boolean;
  readonly cause: ReviewCause;
  readonly signals: number;
  readonly reviewed: number;
  readonly text: string;
}

/**
 * Causes that repeat. Each signal counts once per cause however many of its
 * marks were reviewed. "No clear cause" is counted in the total but is never a
 * lesson itself.
 */
export function signalLessons(reviews: readonly CountedReview[]): SignalLesson[] {
  const groups = new Map<string, CountedReview[]>();
  for (const r of reviews) {
    const key = `${r.kind}|${r.direction}|${r.right}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const out: SignalLesson[] = [];
  for (const group of groups.values()) {
    const { kind, direction, right } = group[0]!;
    const reviewed = new Set(group.map((r) => r.signalId)).size;
    for (const cause of REVIEW_CAUSE_KEYS) {
      if (cause === "no_clear_cause") continue;
      const signals = new Set(group.filter((r) => r.cause === cause).map((r) => r.signalId)).size;
      if (signals < MIN_SIGNALS_FOR_LESSON || toDecimal(signals).div(reviewed).lt(MIN_SHARE_FOR_LESSON)) continue;
      const label = SIGNAL_LABELS[kind as SignalKind] ?? kind;
      out.push({ kind, direction, right, cause, signals, reviewed, text: `${label}: of ${reviewed} reviewed signals that turned out ${right ? "right" : "wrong"}, ${signals} had the same main cause. ${REVIEW_CAUSES[cause]}.` });
    }
  }
  return out.sort((a, b) => b.signals - a.signals);
}
