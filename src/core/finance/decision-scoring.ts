import { toDecimal, type Decimal, type DecimalInput } from "./decimal";

/**
 * Decision scoring (PRODUCT_SPEC §17, issue #196): how a decision has turned
 * out against a benchmark over the same days. Pure. Returns are total returns
 * worked out by the caller (price with splits plus dividends, see
 * `realisedValuePerShare`).
 *
 * A buy or hold helped when the security beat the benchmark; a sell or pass
 * helped when it did worse (the money could earn the benchmark instead). A
 * watch is shown without a verdict.
 */

export type ScoredAction = "buy" | "hold" | "sell" | "pass" | "watch";

export interface DecisionScore {
  readonly securityReturn: Decimal;
  readonly benchmarkReturn: Decimal;
  /** securityReturn - benchmarkReturn. */
  readonly excessReturn: Decimal;
  /** null for watch decisions and for a tie. */
  readonly helped: boolean | null;
}

export function scoreDecision(action: ScoredAction, securityReturn: DecimalInput, benchmarkReturn: DecimalInput): DecisionScore {
  const s = toDecimal(securityReturn);
  const b = toDecimal(benchmarkReturn);
  const excess = s.minus(b);
  let helped: boolean | null = null;
  if (action !== "watch" && !excess.isZero()) helped = action === "buy" || action === "hold" ? excess.greaterThan(0) : excess.lessThan(0);
  return { securityReturn: s, benchmarkReturn: b, excessReturn: excess, helped };
}

export interface DecisionRecord {
  readonly helped: boolean | null;
  readonly excessReturn: Decimal;
  readonly action: ScoredAction;
}

/** Share of scored decisions that helped, and the average excess return for acting (buy, hold) and not acting (sell, pass). */
export function summariseDecisions(records: readonly DecisionRecord[]): { scored: number; helped: number; hitRate: Decimal | null } {
  const scored = records.filter((r) => r.helped !== null);
  const helped = scored.filter((r) => r.helped).length;
  return { scored: scored.length, helped, hitRate: scored.length === 0 ? null : toDecimal(helped).dividedBy(scored.length) };
}
