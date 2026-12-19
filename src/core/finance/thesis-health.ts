import type { Decimal } from "./decimal";

/**
 * Thesis health (Stage C decision quality, issue #191). Pure. A thesis has
 * pillars; each pillar has indicators that pass, fail or are unknown. A pillar
 * with a failed indicator is broken; one with an unknown indicator (no data or
 * not checked yet) needs watching; otherwise it is intact. The thesis takes the
 * worst of its pillars.
 */

export type IndicatorStatus = "pass" | "fail" | "unknown";
export type Health = "intact" | "watch" | "broken";
export type Comparator = "at_least" | "at_most";

/** Compares a metric value with its threshold; unknown without a value. */
export function evaluateMetric(value: Decimal | null, comparator: Comparator, threshold: Decimal): IndicatorStatus {
  if (value === null) return "unknown";
  const ok = comparator === "at_least" ? value.greaterThanOrEqualTo(threshold) : value.lessThanOrEqualTo(threshold);
  return ok ? "pass" : "fail";
}

/** Worst of the statuses: any fail is broken, any unknown is watch, none at all is watch. */
export function pillarHealth(statuses: readonly IndicatorStatus[]): Health {
  if (statuses.includes("fail")) return "broken";
  if (statuses.length === 0 || statuses.includes("unknown")) return "watch";
  return "intact";
}

const RANK: Record<Health, number> = { intact: 0, watch: 1, broken: 2 };

/** The thesis's health: the worst pillar; null when the thesis has no pillars. */
export function thesisHealth(pillars: readonly Health[]): Health | null {
  if (pillars.length === 0) return null;
  return pillars.reduce((worst, h) => (RANK[h] > RANK[worst] ? h : worst), "intact" as Health);
}
