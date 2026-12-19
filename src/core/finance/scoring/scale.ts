import { toDecimal, type Decimal, type DecimalInput } from "../decimal";
import type { Anchor } from "./types";

export class ScoringError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScoringError";
  }
}

/** Checks that anchors are at least two, strictly increasing, with scores 0 to 10. */
export function validateAnchors(anchors: readonly Anchor[], where: string): void {
  if (anchors.length < 2) throw new ScoringError(`${where}: needs at least two anchors.`);
  anchors.forEach((a, i) => {
    if (!(a.score >= 0 && a.score <= 10)) throw new ScoringError(`${where}: anchor score ${a.score} is outside 0 to 10.`);
    if (i > 0 && !toDecimal(a.at).greaterThan(toDecimal(anchors[i - 1]!.at))) throw new ScoringError(`${where}: anchors must be strictly increasing.`);
  });
}

/**
 * Score a metric 0 to 10 from its anchors: linear between neighbouring anchors,
 * the end score beyond either end. Anchors may run up or down (a high debt ratio
 * scores low).
 */
export function scoreFromAnchors(value: DecimalInput, anchors: readonly Anchor[]): Decimal {
  validateAnchors(anchors, "scoreFromAnchors");
  const v = toDecimal(value);
  const first = anchors[0]!;
  const last = anchors.at(-1)!;
  if (v.lessThanOrEqualTo(first.at)) return toDecimal(String(first.score));
  if (v.greaterThanOrEqualTo(last.at)) return toDecimal(String(last.score));
  for (let i = 1; i < anchors.length; i++) {
    const hi = anchors[i]!;
    const lo = anchors[i - 1]!;
    if (v.lessThanOrEqualTo(hi.at)) {
      const t = v.minus(lo.at).dividedBy(toDecimal(hi.at).minus(lo.at));
      return toDecimal(String(lo.score)).plus(t.times(String(hi.score - lo.score)));
    }
  }
  return toDecimal(String(last.score));
}
