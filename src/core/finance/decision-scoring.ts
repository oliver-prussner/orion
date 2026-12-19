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
  /**
   * Brokerage on the trade that carried the decision out, as a fraction of its
   * value (issue #256); null when no trade was matched (pass, hold, watch, or
   * not traded yet).
   */
  readonly friction: Decimal | null;
  /** Excess return once brokerage counts against the decision; equals `excessReturn` without a friction. */
  readonly netExcessReturn: Decimal;
  /** The verdict net of brokerage; differs from `helped` only for a marginal decision. */
  readonly helpedNet: boolean | null;
}

const verdict = (action: ScoredAction, excess: Decimal): boolean | null =>
  action === "watch" || excess.isZero() ? null : action === "buy" || action === "hold" ? excess.greaterThan(0) : excess.lessThan(0);

/**
 * Scores one decision. `friction` (brokerage ÷ trade value) is charged to the
 * decision that caused the trade: a buy's excess return falls by it, and a
 * sell's rises by it, since selling only helped if the security then did worse
 * than the benchmark by more than it cost to sell. No tax is counted: Orion
 * holds no marginal tax rate and gives no tax advice.
 */
export function scoreDecision(action: ScoredAction, securityReturn: DecimalInput, benchmarkReturn: DecimalInput, friction?: DecimalInput | null): DecisionScore {
  const s = toDecimal(securityReturn);
  const b = toDecimal(benchmarkReturn);
  const excess = s.minus(b);
  const f = friction === undefined || friction === null ? null : toDecimal(friction);
  if (f && (f.isNegative() || f.greaterThanOrEqualTo(1))) throw new RangeError("Brokerage must be from 0% to below 100% of the trade.");
  const net = !f ? excess : action === "sell" || action === "pass" ? excess.plus(f) : excess.minus(f);
  return { securityReturn: s, benchmarkReturn: b, excessReturn: excess, helped: verdict(action, excess), friction: f, netExcessReturn: net, helpedNet: verdict(action, net) };
}

/** Brokerage as a fraction of the value of the trades that carried out a decision; null when there are none or they have no value. */
export function tradeFriction(trades: readonly { amount: DecimalInput; fees: DecimalInput }[]): Decimal | null {
  const value = trades.reduce((sum, t) => sum.plus(toDecimal(t.amount)), toDecimal(0));
  if (!value.greaterThan(0)) return null;
  return trades.reduce((sum, t) => sum.plus(toDecimal(t.fees)), toDecimal(0)).dividedBy(value);
}

export interface DecisionRecord {
  readonly helped: boolean | null;
  /** The verdict net of brokerage, when it was worked out. */
  readonly helpedNet?: boolean | null;
  readonly excessReturn: Decimal;
  readonly action: ScoredAction;
}

/** Share of scored decisions that helped, and the average excess return for acting (buy, hold) and not acting (sell, pass). */
export function summariseDecisions(records: readonly DecisionRecord[]): { scored: number; helped: number; hitRate: Decimal | null; helpedNet: number; hitRateNet: Decimal | null } {
  const scored = records.filter((r) => r.helped !== null);
  const helped = scored.filter((r) => r.helped).length;
  const scoredNet = records.filter((r) => (r.helpedNet ?? r.helped) !== null);
  const helpedNet = scoredNet.filter((r) => r.helpedNet ?? r.helped).length;
  return {
    scored: scored.length,
    helped,
    hitRate: scored.length === 0 ? null : toDecimal(helped).dividedBy(scored.length),
    helpedNet,
    hitRateNet: scoredNet.length === 0 ? null : toDecimal(helpedNet).dividedBy(scoredNet.length),
  };
}
