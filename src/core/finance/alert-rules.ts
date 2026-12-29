import type { CurrencyCode } from "./currency";
import { addDays, compareDates, isAfter, type PlainDate } from "./dates";
import { Decimal } from "./decimal";
import { exactPriceText } from "./display";

/**
 * Alert rules for the Automations module (C3/C4, issues #94 and #95). Pure and
 * deterministic: the caller passes in the stored closes (and, for the margin of
 * safety, a stored intrinsic value) and gets back whether the rule fired, a
 * plain-language reason, the figures used and how material it is.
 *
 * Alerts are edge-triggered (`newlyFired`): a rule that stays true day after
 * day alerts once, and can alert again only after a run where it was clear.
 */

export type Materiality = "info" | "notable" | "material";
export const MATERIALITY_ORDER: readonly Materiality[] = ["info", "notable", "material"];

export type RuleStatus = "fired" | "clear" | "insufficient_data";

/** A stored end-of-day close used as evidence. */
export interface CloseObservation {
  readonly date: PlainDate;
  readonly close: Decimal;
  readonly currency: CurrencyCode;
  /** Provider that supplied the price, e.g. "eodhd". */
  readonly provider: string;
}

export interface PriceThresholdRule {
  readonly kind: "price_threshold";
  readonly direction: "above" | "below";
  readonly level: Decimal;
  readonly currency: CurrencyCode;
}

export interface PriceMoveRule {
  readonly kind: "price_move";
  /** Minimum absolute change as a fraction, e.g. 0.05 for 5%. */
  readonly threshold: Decimal;
  /** Calendar days to look back from the latest close (1 = previous day's close). */
  readonly lookbackDays: number;
}

export interface MarginOfSafetyRule {
  readonly kind: "margin_of_safety";
  /** Fires when (value - price) / value is at least this fraction, e.g. 0.25. */
  readonly minMargin: Decimal;
  /** The value compared with: intrinsic value (default) or the buy-below price, where 0% means "at or below it". */
  readonly basis?: "intrinsic_value" | "buy_below";
}

export type AlertRule = PriceThresholdRule | PriceMoveRule | MarginOfSafetyRule;

/** An intrinsic value per share taken from a stored valuation version. */
export interface IntrinsicValue {
  readonly perShare: Decimal;
  readonly currency: CurrencyCode;
  /** Valuation version the value came from, kept as evidence. */
  readonly valuationVersionId: string;
  readonly valuedOn: PlainDate;
  /** Results or a big announcement after the valuation, as "2027-02-20: Half year results" (D-115). */
  readonly newsSince?: string | null;
}

export interface RuleResult {
  readonly status: RuleStatus;
  /** Plain-language explanation of the result, with the figures. */
  readonly reason: string;
  readonly materiality: Materiality;
  /** Figures used, as strings so they store exactly in JSON. */
  readonly figures: Readonly<Record<string, string>>;
  readonly evidence: readonly CloseObservation[];
}

export class AlertRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AlertRuleError";
  }
}

const ZERO = new Decimal(0);

/** "0.0523" → "5.2%" (one decimal place, half-up). */
export function formatPercent(fraction: Decimal): string {
  const text = fraction.times(100).toFixed(1);
  return `${text === "-0.0" ? "0.0" : text}%`;
}

/** A limit ollie set, without padding: "5%", "7.5%". */
function limitText(fraction: Decimal): string {
  return `${fraction.times(100).toFixed()}%`;
}

/** A measured percentage beside its limit: a second decimal shows only when one would hide which side of the limit it is on. */
function besideLimit(value: Decimal, limit: Decimal): string {
  const oneDecimal = (d: Decimal) => d.times(100).toFixed(1);
  return !value.eq(limit) && oneDecimal(value) === oneDecimal(limit) ? `${value.times(100).toFixed(2)}%` : formatPercent(value);
}

function insufficient(reason: string, evidence: readonly CloseObservation[] = []): RuleResult {
  return { status: "insufficient_data", reason, materiality: "info", figures: {}, evidence };
}

function checkSorted(closes: readonly CloseObservation[]): void {
  for (let i = 1; i < closes.length; i++) {
    if (compareDates(closes[i - 1]!.date, closes[i]!.date) >= 0) {
      throw new AlertRuleError("Closes must be in date order with one close per day");
    }
  }
}

/** Fires when the latest close is at or beyond the level. */
export function evaluatePriceThreshold(rule: PriceThresholdRule, latest: CloseObservation | null): RuleResult {
  if (!rule.level.gt(ZERO)) throw new AlertRuleError("A price threshold must be above zero");
  if (!latest) return insufficient("No stored price yet.");
  if (latest.currency !== rule.currency) {
    throw new AlertRuleError(`Threshold is in ${rule.currency} but the price is in ${latest.currency}`);
  }
  const fired = rule.direction === "above" ? latest.close.gte(rule.level) : latest.close.lte(rule.level);
  const distance = latest.close.minus(rule.level).dividedBy(rule.level);
  const close = exactPriceText(latest.close, latest.currency);
  const level = exactPriceText(rule.level, rule.currency);
  const reason = fired
    ? `Closed at ${close} on ${latest.date}, ${rule.direction} your level of ${level} (${formatPercent(distance.abs())} ${rule.direction}).`
    : `Closed at ${close} on ${latest.date}; your level is ${rule.direction} ${level}.`;
  return {
    status: fired ? "fired" : "clear",
    reason,
    materiality: fired ? "notable" : "info",
    figures: { close: latest.close.toString(), level: rule.level.toString(), distance: distance.toString() },
    evidence: [latest],
  };
}

/**
 * Change from the last close on or before (latest date - lookbackDays) to the
 * latest close. A move of at least twice the threshold is material.
 */
export function evaluatePriceMove(rule: PriceMoveRule, closes: readonly CloseObservation[]): RuleResult {
  if (!Number.isInteger(rule.lookbackDays) || rule.lookbackDays < 1 || rule.lookbackDays > 366) {
    throw new AlertRuleError("Look-back must be a whole number of days from 1 to 366");
  }
  if (!rule.threshold.gt(ZERO)) throw new AlertRuleError("A move threshold must be above zero");
  checkSorted(closes);
  const latest = closes.at(-1);
  if (!latest) return insufficient("No stored price yet.");
  const target = addDays(latest.date, -rule.lookbackDays);
  const start = [...closes].reverse().find((c) => !isAfter(c.date, target));
  if (!start) return insufficient(`No stored close on or before ${target} to compare with.`, [latest]);
  if (start.currency !== latest.currency) throw new AlertRuleError("Closes are in different currencies");
  if (start.close.isZero()) throw new AlertRuleError(`Stored close on ${start.date} is zero`);

  const change = latest.close.dividedBy(start.close).minus(1);
  const size = change.abs();
  const fired = size.gte(rule.threshold);
  const direction = change.gte(ZERO) ? "up" : "down";
  const materiality: Materiality = !fired ? "info" : size.gte(rule.threshold.times(2)) ? "material" : "notable";
  const span = `from ${exactPriceText(start.close, start.currency)} on ${start.date} to ${exactPriceText(latest.close, latest.currency)} on ${latest.date}`;
  const reason = fired
    ? `Moved ${direction} ${besideLimit(size, rule.threshold)} ${span}, beyond your ${limitText(rule.threshold)} threshold.`
    : `Moved ${direction} ${besideLimit(size, rule.threshold)} ${span}; your threshold is ${limitText(rule.threshold)}.`;
  return {
    status: fired ? "fired" : "clear",
    reason,
    materiality,
    figures: { startClose: start.close.toString(), latestClose: latest.close.toString(), change: change.toString() },
    evidence: [start, latest],
  };
}

/** Fires when the latest close is at least `minMargin` below the stored intrinsic value. */
export function evaluateMarginOfSafety(
  rule: MarginOfSafetyRule,
  latest: CloseObservation | null,
  value: IntrinsicValue | null,
): RuleResult {
  if (rule.minMargin.lt(ZERO) || rule.minMargin.gte(1)) {
    throw new AlertRuleError("Margin of safety must be from 0% up to (not including) 100%");
  }
  const buyBelow = rule.basis === "buy_below";
  const what = buyBelow ? "buy-below price" : "intrinsic value";
  if (!value) return insufficient(buyBelow ? "No buy-below price yet (needs a valuation with expected returns and a required return in your policy)." : "No accepted valuation yet.");
  if (!latest) return insufficient("No stored price yet.");
  if (!value.perShare.gt(ZERO)) throw new AlertRuleError("Intrinsic value must be above zero");
  if (value.currency !== latest.currency) {
    throw new AlertRuleError(`Valuation is in ${value.currency} but the price is in ${latest.currency}`);
  }
  const margin = value.perShare.minus(latest.close).dividedBy(value.perShare);
  const fired = margin.gte(rule.minMargin);
  const valueText = `${exactPriceText(value.perShare.toDecimalPlaces(2), value.currency)} (valued ${value.valuedOn})`;
  const reason = fired
    ? `Closed at ${exactPriceText(latest.close, latest.currency)} on ${latest.date}, ${besideLimit(margin, rule.minMargin)} below your ${what} of ${valueText}${rule.minMargin.isZero() ? "" : `; your minimum margin is ${limitText(rule.minMargin)}`}.${value.newsSince ? ` News came out after that valuation (${value.newsSince}), so the value may be out of date: read it before you act.` : ""}`
    : buyBelow
      ? `Price is ${formatPercent(margin.abs())} ${margin.isNegative() ? "above" : "below"} the buy-below price at ${exactPriceText(latest.close, latest.currency)} on ${latest.date} against ${valueText}${rule.minMargin.isZero() ? "" : `; you asked for ${limitText(rule.minMargin)} below`}.`
      : `Margin of safety is ${besideLimit(margin, rule.minMargin)} at ${exactPriceText(latest.close, latest.currency)} on ${latest.date} against ${valueText}; you asked for ${limitText(rule.minMargin)}.`;
  return {
    status: fired ? "fired" : "clear",
    reason,
    materiality: fired ? "notable" : "info",
    figures: {
      close: latest.close.toString(),
      [buyBelow ? "buyBelow" : "intrinsicValue"]: value.perShare.toString(),
      margin: margin.toString(),
      valuationVersionId: value.valuationVersionId,
    },
    evidence: [latest],
  };
}

/**
 * Targets (e.g. security ids) whose rule fired now but did not fire on the
 * previous run, so a condition that persists alerts only once. A target with
 * insufficient data on the previous run counts as not fired.
 */
export function newlyFired(previous: ReadonlyMap<string, RuleStatus>, current: ReadonlyMap<string, RuleStatus>): string[] {
  const out: string[] = [];
  for (const [target, status] of current) {
    if (status === "fired" && previous.get(target) !== "fired") out.push(target);
  }
  return out.sort();
}

/** True when `level` is at or above `minimum` (e.g. only notify for "material"). */
export function meetsMateriality(level: Materiality, minimum: Materiality): boolean {
  return MATERIALITY_ORDER.indexOf(level) >= MATERIALITY_ORDER.indexOf(minimum);
}
