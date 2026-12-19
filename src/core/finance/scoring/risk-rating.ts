import { toDecimal, type Decimal, type DecimalInput } from "../decimal";
import { ScoringError } from "./scale";

/**
 * Risk rating 1 (low) to 5 (very high), kept separate from the quality score
 * (D-041). Each measured part and the research risk register give 1 to 5; the
 * rating is the rounded-up average, but never more than one step below the worst
 * single part, so one severe risk is not averaged away.
 */

export interface RiskRegisterItem {
  readonly kind: "financial" | "operational" | "regulatory" | "competitive" | "geopolitical" | "execution";
  /** 1 (rare) to 5 (almost certain). */
  readonly likelihood: number;
  /** 1 (minor) to 5 (severe). */
  readonly impact: number;
}

export interface RiskRatingInputs {
  /** Annualised volatility as a fraction (0.35 = 35%). */
  readonly volatility?: DecimalInput;
  /** Largest drawdown over the window, as a positive fraction (0.5 = 50% fall). */
  readonly maxDrawdown?: DecimalInput;
  /** Net debt / EBITDA in times; omit for companies without EBITDA. */
  readonly netDebtToEbitda?: DecimalInput;
  /** True for companies without operating revenue (explorers, early biotech). */
  readonly preRevenue?: boolean;
  readonly register?: readonly RiskRegisterItem[];
}

export interface RiskRating {
  readonly rating: 1 | 2 | 3 | 4 | 5;
  readonly parts: readonly { readonly part: string; readonly level: number }[];
}

const band = (value: Decimal, cuts: readonly string[]): number => {
  // cuts are the upper bounds of levels 1 to 4; above the last is 5.
  const i = cuts.findIndex((c) => value.lessThanOrEqualTo(c));
  return i === -1 ? 5 : i + 1;
};

export function riskRating(inputs: RiskRatingInputs): RiskRating {
  const parts: { part: string; level: number }[] = [];
  if (inputs.volatility !== undefined) parts.push({ part: "volatility", level: band(toDecimal(inputs.volatility), ["0.15", "0.25", "0.40", "0.60"]) });
  if (inputs.maxDrawdown !== undefined) parts.push({ part: "drawdown", level: band(toDecimal(inputs.maxDrawdown), ["0.15", "0.30", "0.50", "0.70"]) });
  if (inputs.netDebtToEbitda !== undefined) parts.push({ part: "balance_sheet", level: band(toDecimal(inputs.netDebtToEbitda), ["0", "1.5", "3", "4.5"]) });
  if (inputs.preRevenue) parts.push({ part: "pre_revenue", level: 4 });
  for (const item of inputs.register ?? []) {
    for (const v of [item.likelihood, item.impact]) if (!Number.isInteger(v) || v < 1 || v > 5) throw new ScoringError("Risk likelihood and impact must be whole numbers from 1 to 5.");
    // likelihood x impact 1..25 -> 1..5
    parts.push({ part: item.kind, level: band(toDecimal(item.likelihood * item.impact), ["3", "6", "11", "16"]) });
  }
  if (parts.length === 0) throw new ScoringError("A risk rating needs at least one measured part or register item.");
  const avg = Math.ceil(parts.reduce((s, p) => s + p.level, 0) / parts.length);
  const worst = Math.max(...parts.map((p) => p.level));
  const rating = Math.max(avg, worst - 1) as RiskRating["rating"];
  return { rating, parts };
}
