import { compareDates, type PlainDate } from "./dates";
import { toDecimal, type Decimal, type DecimalInput } from "./decimal";

/**
 * Prediction scoring (PRODUCT_SPEC §17, issue #196). Pure maths for the
 * predictions ledger: how good were the probabilities (Brier score and
 * calibration), what actually happened to a share bought on the day a
 * prediction was made (splits and dividends included), and how far expected
 * returns were from realised ones.
 */

export class PredictionScoringError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PredictionScoringError";
  }
}

/**
 * Brier score for one prediction over mutually exclusive outcomes: the sum of
 * (probability - happened)^2 over every outcome, where happened is 1 for the
 * outcome that came true and 0 for the rest. 0 is perfect; 2 is the worst
 * (certain of the wrong outcome). Three equal guesses score 0.666667.
 */
export function brierScore(probabilities: readonly DecimalInput[], outcomeIndex: number): Decimal {
  if (probabilities.length < 2) throw new PredictionScoringError("A Brier score needs at least two possible outcomes.");
  if (!Number.isInteger(outcomeIndex) || outcomeIndex < 0 || outcomeIndex >= probabilities.length) {
    throw new PredictionScoringError("The outcome that happened must be one of the predicted outcomes.");
  }
  const ps = probabilities.map((p) => toDecimal(p));
  if (ps.some((p) => p.isNegative() || p.greaterThan(1))) throw new PredictionScoringError("Probabilities must be between 0% and 100%.");
  if (!ps.reduce((s, p) => s.plus(p), toDecimal(0)).equals(1)) throw new PredictionScoringError("Probabilities must add up to 100%.");
  return ps.reduce((sum, p, i) => sum.plus(p.minus(i === outcomeIndex ? 1 : 0).pow(2)), toDecimal(0));
}

export interface ProbabilityEvent {
  /** The probability given that the event would happen, 0 to 1. */
  readonly probability: DecimalInput;
  readonly happened: boolean;
}

export interface CalibrationBucket {
  /** Lower bound of the bucket (inclusive), e.g. 0.3. */
  readonly from: Decimal;
  /** Upper bound (exclusive, except 1 which is inclusive in the last bucket). */
  readonly to: Decimal;
  readonly count: number;
  /** Mean probability given in the bucket; null when empty. */
  readonly meanProbability: Decimal | null;
  /** Share of the bucket's events that happened; null when empty. */
  readonly observedFrequency: Decimal | null;
}

/**
 * Calibration table: events grouped by the probability given, with how often
 * they actually happened. Well calibrated means events given about 30% happen
 * about 30% of the time. Buckets are equal widths of 1 / `buckets`.
 */
export function calibrationBuckets(events: readonly ProbabilityEvent[], buckets = 10): CalibrationBucket[] {
  if (!Number.isInteger(buckets) || buckets < 1 || buckets > 100) throw new PredictionScoringError("Use between 1 and 100 calibration buckets.");
  const width = toDecimal(1).dividedBy(buckets);
  const groups: { sum: Decimal; happened: number; count: number }[] = Array.from({ length: buckets }, () => ({ sum: toDecimal(0), happened: 0, count: 0 }));
  for (const e of events) {
    const p = toDecimal(e.probability);
    if (p.isNegative() || p.greaterThan(1)) throw new PredictionScoringError("Probabilities must be between 0% and 100%.");
    const index = Math.min(buckets - 1, p.dividedBy(width).floor().toNumber());
    const g = groups[index]!;
    g.sum = g.sum.plus(p);
    g.count += 1;
    if (e.happened) g.happened += 1;
  }
  return groups.map((g, i) => ({
    from: width.times(i),
    to: i === buckets - 1 ? toDecimal(1) : width.times(i + 1),
    count: g.count,
    meanProbability: g.count === 0 ? null : g.sum.dividedBy(g.count),
    observedFrequency: g.count === 0 ? null : toDecimal(g.happened).dividedBy(g.count),
  }));
}

/** Mean of Brier scores, or null when there are none. */
export function meanScore(scores: readonly DecimalInput[]): Decimal | null {
  if (scores.length === 0) return null;
  return scores.reduce<Decimal>((s, x) => s.plus(toDecimal(x)), toDecimal(0)).dividedBy(scores.length);
}

export interface SplitEvent {
  readonly exDate: PlainDate;
  /** Holders of `from` shares receive `to` shares. */
  readonly from: DecimalInput;
  readonly to: DecimalInput;
}

export interface DividendEvent {
  readonly exDate: PlainDate;
  /** Cash per share on the ex date, in the share's price currency. */
  readonly amount: DecimalInput;
}

export interface RealisedValue {
  /** Shares held at the end for each share held at the start (splits). */
  readonly shares: Decimal;
  /** End price times shares held. */
  readonly priceValue: Decimal;
  /** Dividends received per starting share, not reinvested. */
  readonly dividends: Decimal;
  /** priceValue + dividends. */
  readonly total: Decimal;
}

/**
 * What one share held from `start` (exclusive) to `end` (inclusive) became:
 * splits change the number of shares, and each dividend is paid on the shares
 * held on its ex date (a split on the same ex date counts first). Dividends are
 * added as cash, not reinvested, and franking credits are left out.
 */
export function realisedValuePerShare(
  endPrice: DecimalInput,
  start: PlainDate,
  end: PlainDate,
  splits: readonly SplitEvent[],
  dividends: readonly DividendEvent[],
): RealisedValue {
  if (compareDates(start, end) > 0) throw new PredictionScoringError("The end date is before the start date.");
  const inWindow = (d: PlainDate) => compareDates(d, start) > 0 && compareDates(d, end) <= 0;
  const ordered = splits.filter((s) => inWindow(s.exDate)).sort((a, b) => compareDates(a.exDate, b.exDate));
  for (const s of ordered) {
    if (!toDecimal(s.from).greaterThan(0) || !toDecimal(s.to).greaterThan(0)) throw new PredictionScoringError("Split ratios must be above zero.");
  }
  const sharesOn = (date: PlainDate) =>
    ordered.filter((s) => compareDates(s.exDate, date) <= 0).reduce((n, s) => n.times(toDecimal(s.to)).dividedBy(toDecimal(s.from)), toDecimal(1));
  const shares = sharesOn(end);
  const priceValue = toDecimal(endPrice).times(shares);
  const cash = dividends.filter((d) => inWindow(d.exDate)).reduce((sum, d) => sum.plus(toDecimal(d.amount).times(sharesOn(d.exDate))), toDecimal(0));
  return { shares, priceValue, dividends: cash, total: priceValue.plus(cash) };
}

/** Yearly return that turns `start` into `end` over `years`: (end / start)^(1 / years) - 1. */
export function annualisedReturn(start: DecimalInput, end: DecimalInput, years: number): Decimal {
  const s = toDecimal(start);
  const e = toDecimal(end);
  if (!s.greaterThan(0)) throw new PredictionScoringError("The starting price must be above zero.");
  if (e.isNegative()) throw new PredictionScoringError("The ending value cannot be below zero.");
  if (!(years > 0)) throw new PredictionScoringError("The period must be longer than zero years.");
  if (e.isZero()) return toDecimal(-1);
  return e.dividedBy(s).pow(toDecimal(1).dividedBy(years)).minus(1);
}

/** Index of the value closest to `actual`; the earlier one wins a tie. */
export function nearestOutcome(values: readonly DecimalInput[], actual: DecimalInput): number {
  if (values.length === 0) throw new PredictionScoringError("There are no predicted values to compare with.");
  const a = toDecimal(actual);
  let best = 0;
  let bestGap = toDecimal(values[0]!).minus(a).abs();
  values.forEach((v, i) => {
    const gap = toDecimal(v).minus(a).abs();
    if (gap.lessThan(bestGap)) {
      best = i;
      bestGap = gap;
    }
  });
  return best;
}

/**
 * Distance of each scenario's forecast from what was reported (method 2
 * predictions, D-034): the average over the metrics of |forecast - reported| /
 * |reported|. Metrics reported as zero are left out, since a relative gap from
 * zero means nothing; at least one metric must remain. Returns the index of
 * the nearest scenario (the first on a tie) and every distance.
 */
export function nearestOnFundamentals(
  scenarios: readonly (readonly DecimalInput[])[],
  reported: readonly DecimalInput[],
): { index: number; distances: Decimal[] } {
  if (scenarios.length === 0) throw new PredictionScoringError("There are no predicted values to compare with.");
  if (scenarios.some((s) => s.length !== reported.length)) throw new PredictionScoringError("Each scenario needs a forecast for every reported figure.");
  const used = reported.map((r, i) => ({ r: toDecimal(r), i })).filter(({ r }) => !r.isZero());
  if (used.length === 0) throw new PredictionScoringError("Every reported figure is zero, so no relative gap can be measured.");
  const distances = scenarios.map((s) => used.reduce((sum, { r, i }) => sum.plus(toDecimal(s[i]!).minus(r).abs().dividedBy(r.abs())), toDecimal(0)).dividedBy(used.length));
  let index = 0;
  distances.forEach((d, i) => {
    if (d.lessThan(distances[index]!)) index = i;
  });
  return { index, distances };
}

export interface ErrorSummary {
  readonly count: number;
  /** Mean of (actual - predicted). Positive: predictions were too low on average. */
  readonly meanError: Decimal | null;
  readonly meanAbsoluteError: Decimal | null;
}

/** Summarises realised-minus-predicted errors, e.g. yearly returns. */
export function summariseErrors(errors: readonly DecimalInput[]): ErrorSummary {
  if (errors.length === 0) return { count: 0, meanError: null, meanAbsoluteError: null };
  const ds = errors.map((e) => toDecimal(e));
  const n = ds.length;
  return {
    count: n,
    meanError: ds.reduce((s, e) => s.plus(e), toDecimal(0)).dividedBy(n),
    meanAbsoluteError: ds.reduce((s, e) => s.plus(e.abs()), toDecimal(0)).dividedBy(n),
  };
}
