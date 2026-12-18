import { monthsApart, MATERIAL_FISCAL_GAP_MONTHS } from "../comparison";
import type { CurrencyCode } from "../currency";
import type { PlainDate } from "../dates";
import { toDecimal, type Decimal, type DecimalInput } from "../decimal";
import { ValuationError } from "./errors";

/**
 * Comparable-company valuation (PRODUCT_SPEC §5, roadmap C2, issue #90). Pure and
 * decimal only.
 *
 * Method:
 *   market cap  = price x shares
 *   EV          = market cap + (debt - cash + other claims - non-operating assets) x unit
 *   multiples   EV/revenue, EV/EBITDA, EV/EBIT, P/E (market cap / net income),
 *               P/B (market cap / book equity), P/FCF (market cap / free cash flow)
 * A multiple is "not meaningful" when its denominator is missing, zero or
 * negative (a loss-maker has no P/E), and the reason is kept.
 *
 * Peers only count when their figures cover a comparable period: a 12-month
 * period (annual or trailing twelve months) ending within three months of the
 * target's, with the price in the reporting currency. Anything else is excluded
 * with its reason, never compared silently.
 *
 * Per multiple: outliers outside Tukey's fences (1.5 x the interquartile range
 * beyond the quartiles) are excluded with their reason when there are at least
 * five values; then the median and quartiles (linear interpolation, as
 * Excel's QUARTILE.INC) of the rest. A multiple needs at least three peer values.
 *
 * Implied value per share for the target, at the lower quartile, median and
 * upper quartile of each multiple:
 *   EV multiples:     (multiple x target metric x unit - net claims x unit) / shares
 *   equity multiples: multiple x target metric x unit / shares
 */

export const COMPARABLE_MULTIPLES = ["ev_revenue", "ev_ebitda", "ev_ebit", "pe", "pb", "p_fcf"] as const;
export type ComparableMultiple = (typeof COMPARABLE_MULTIPLES)[number];

export const MULTIPLE_LABELS: Record<ComparableMultiple, string> = {
  ev_revenue: "EV / revenue",
  ev_ebitda: "EV / EBITDA",
  ev_ebit: "EV / EBIT",
  pe: "P / E",
  pb: "P / B",
  p_fcf: "P / FCF",
};

type Metric = "revenue" | "ebitda" | "ebit" | "netIncome" | "bookEquity" | "freeCashFlow";

const MULTIPLE_BASIS: Record<ComparableMultiple, { readonly numerator: "ev" | "marketCap"; readonly metric: Metric }> = {
  ev_revenue: { numerator: "ev", metric: "revenue" },
  ev_ebitda: { numerator: "ev", metric: "ebitda" },
  ev_ebit: { numerator: "ev", metric: "ebit" },
  pe: { numerator: "marketCap", metric: "netIncome" },
  pb: { numerator: "marketCap", metric: "bookEquity" },
  p_fcf: { numerator: "marketCap", metric: "freeCashFlow" },
};

/** Fewest peer values a multiple needs before it gives a range. */
export const MIN_PEERS_PER_MULTIPLE = 3;
/** Fewest values before outliers are looked for; with fewer, quartiles say too little. */
export const MIN_VALUES_FOR_OUTLIER_TEST = 5;

/** One company's figures for one period. Amounts are in `currency` x `unit`; shares are a plain count. */
export interface ComparableCompany {
  readonly companyId: string;
  /** Last day of the 12 months the figures cover. */
  readonly periodEnd: PlainDate;
  /** Length of the period in months; only 12 is comparable. */
  readonly months: number;
  /** Reporting currency of the amounts. */
  readonly currency: CurrencyCode;
  /** Multiplier for every amount, e.g. "1000000" when figures are in millions. */
  readonly unit: DecimalInput;
  readonly sharesOutstanding: DecimalInput;
  readonly debt: DecimalInput;
  readonly cash: DecimalInput;
  /** Minority interests, preferred equity, leases treated as debt. */
  readonly otherClaims?: DecimalInput;
  readonly nonOperatingAssets?: DecimalInput;
  readonly revenue?: DecimalInput | null;
  readonly ebitda?: DecimalInput | null;
  readonly ebit?: DecimalInput | null;
  readonly netIncome?: DecimalInput | null;
  readonly bookEquity?: DecimalInput | null;
  readonly freeCashFlow?: DecimalInput | null;
}

/** A peer adds a share price (needed for its multiples). */
export interface ComparablePeer extends ComparableCompany {
  readonly price: DecimalInput;
  readonly priceCurrency: CurrencyCode;
}

/** The target may carry a price, to show its own multiples against the peers. */
export interface ComparableTarget extends ComparableCompany {
  readonly price?: DecimalInput;
  readonly priceCurrency?: CurrencyCode;
}

export type PeerExclusionReason =
  | { readonly kind: "not-12-months"; readonly months: number }
  | { readonly kind: "fiscal-year-end-gap"; readonly months: number }
  | { readonly kind: "price-currency-differs"; readonly priceCurrency: string; readonly reportingCurrency: string };

export type MultipleNotMeaningfulReason = "missing" | "zero" | "negative" | "non-positive-numerator";

export interface PeerMultipleValue {
  readonly companyId: string;
  readonly value: Decimal | null;
  readonly reason: MultipleNotMeaningfulReason | null;
}

export interface MultipleStatistics {
  readonly multiple: ComparableMultiple;
  /** Every included peer's value, or why it has none. */
  readonly values: readonly PeerMultipleValue[];
  /** Peers dropped as outliers, with the fences they fell outside. */
  readonly outliers: readonly { readonly companyId: string; readonly value: Decimal; readonly lowerFence: Decimal; readonly upperFence: Decimal }[];
  /** Number of values the statistics use (after outliers). */
  readonly count: number;
  /** null when fewer than MIN_PEERS_PER_MULTIPLE values remain. */
  readonly lowerQuartile: Decimal | null;
  readonly median: Decimal | null;
  readonly upperQuartile: Decimal | null;
  readonly insufficientReason: string | null;
}

export interface ImpliedValue {
  readonly multiple: ComparableMultiple;
  /** null with a reason when the multiple has no statistics or the target metric is not meaningful. */
  readonly low: Decimal | null;
  readonly mid: Decimal | null;
  readonly high: Decimal | null;
  readonly reason: string | null;
  /** The target's own multiple at its price, when it has one. */
  readonly targetMultiple: Decimal | null;
  /** targetMultiple / peer median - 1: positive means the target trades at a premium. */
  readonly premiumToMedian: Decimal | null;
}

export interface ComparablesResult {
  readonly currency: CurrencyCode;
  readonly includedPeers: readonly string[];
  readonly excludedPeers: readonly { readonly companyId: string; readonly reason: PeerExclusionReason }[];
  readonly statistics: readonly MultipleStatistics[];
  readonly implied: readonly ImpliedValue[];
  /** Range across the usable multiples: lowest low, median of the mids, highest high. null when none is usable. */
  readonly range: { readonly low: Decimal; readonly mid: Decimal; readonly high: Decimal; readonly multiplesUsed: number } | null;
}

function optional(value: DecimalInput | null | undefined): Decimal | null {
  return value === null || value === undefined ? null : toDecimal(value);
}

function netClaims(c: ComparableCompany): Decimal {
  return toDecimal(c.debt)
    .minus(toDecimal(c.cash))
    .plus(toDecimal(c.otherClaims ?? "0"))
    .minus(toDecimal(c.nonOperatingAssets ?? "0"));
}

function validateCompany(c: ComparableCompany, role: string): void {
  if (!toDecimal(c.unit).greaterThan(0)) throw new ValuationError(`${role} ${c.companyId}: unit must be above zero.`);
  if (!toDecimal(c.sharesOutstanding).greaterThan(0)) throw new ValuationError(`${role} ${c.companyId}: shares outstanding must be above zero.`);
}

/** Market cap and EV in whole currency units. */
export function marketValues(company: ComparableCompany, price: DecimalInput): { marketCap: Decimal; enterpriseValue: Decimal } {
  validateCompany(company, "Company");
  const p = toDecimal(price);
  if (!p.greaterThan(0)) throw new ValuationError(`Company ${company.companyId}: price must be above zero.`);
  const marketCap = p.times(toDecimal(company.sharesOutstanding));
  return { marketCap, enterpriseValue: marketCap.plus(netClaims(company).times(toDecimal(company.unit))) };
}

/** One company's multiples at a price; each is null with the reason when not meaningful. */
export function companyMultiples(company: ComparableCompany, price: DecimalInput): Record<ComparableMultiple, { value: Decimal | null; reason: MultipleNotMeaningfulReason | null }> {
  const { marketCap, enterpriseValue } = marketValues(company, price);
  const unit = toDecimal(company.unit);
  const out = {} as Record<ComparableMultiple, { value: Decimal | null; reason: MultipleNotMeaningfulReason | null }>;
  for (const multiple of COMPARABLE_MULTIPLES) {
    const basis = MULTIPLE_BASIS[multiple];
    const metric = optional(company[basis.metric]);
    const numerator = basis.numerator === "ev" ? enterpriseValue : marketCap;
    if (metric === null) out[multiple] = { value: null, reason: "missing" };
    else if (metric.isZero()) out[multiple] = { value: null, reason: "zero" };
    else if (metric.isNegative()) out[multiple] = { value: null, reason: "negative" };
    else if (!numerator.greaterThan(0)) out[multiple] = { value: null, reason: "non-positive-numerator" };
    else out[multiple] = { value: numerator.dividedBy(metric.times(unit)), reason: null };
  }
  return out;
}

/** Quantile by linear interpolation between closest ranks (Excel QUARTILE.INC, R type 7). `sorted` ascending, non-empty. */
export function quantile(sorted: readonly Decimal[], q: DecimalInput): Decimal {
  if (sorted.length === 0) throw new ValuationError("A quantile needs at least one value.");
  const p = toDecimal(q);
  if (p.isNegative() || p.greaterThan(1)) throw new ValuationError("Quantile must be between 0 and 1.");
  const position = p.times(sorted.length - 1);
  const lowerIndex = position.floor().toNumber();
  const fraction = position.minus(lowerIndex);
  const lower = sorted[lowerIndex] as Decimal;
  const upper = sorted[Math.min(lowerIndex + 1, sorted.length - 1)] as Decimal;
  return lower.plus(upper.minus(lower).times(fraction));
}

function sortDecimals(values: readonly Decimal[]): Decimal[] {
  return [...values].sort((a, b) => a.comparedTo(b));
}

/** Statistics for one multiple over the peers' values. */
export function multipleStatistics(multiple: ComparableMultiple, values: readonly PeerMultipleValue[]): MultipleStatistics {
  const meaningful = values.filter((v): v is PeerMultipleValue & { value: Decimal } => v.value !== null);
  let kept = meaningful;
  const outliers: MultipleStatistics["outliers"][number][] = [];
  if (meaningful.length >= MIN_VALUES_FOR_OUTLIER_TEST) {
    const sorted = sortDecimals(meaningful.map((v) => v.value));
    const q1 = quantile(sorted, "0.25");
    const q3 = quantile(sorted, "0.75");
    const spread = q3.minus(q1).times("1.5");
    const lowerFence = q1.minus(spread);
    const upperFence = q3.plus(spread);
    kept = [];
    for (const v of meaningful) {
      if (v.value.lessThan(lowerFence) || v.value.greaterThan(upperFence)) outliers.push({ companyId: v.companyId, value: v.value, lowerFence, upperFence });
      else kept.push(v);
    }
  }
  if (kept.length < MIN_PEERS_PER_MULTIPLE) {
    return {
      multiple,
      values,
      outliers,
      count: kept.length,
      lowerQuartile: null,
      median: null,
      upperQuartile: null,
      insufficientReason: `Only ${kept.length} peer value${kept.length === 1 ? "" : "s"}; at least ${MIN_PEERS_PER_MULTIPLE} are needed.`,
    };
  }
  const sorted = sortDecimals(kept.map((v) => v.value));
  return {
    multiple,
    values,
    outliers,
    count: kept.length,
    lowerQuartile: quantile(sorted, "0.25"),
    median: quantile(sorted, "0.5"),
    upperQuartile: quantile(sorted, "0.75"),
    insufficientReason: null,
  };
}

function exclusionReason(target: ComparableCompany, peer: ComparablePeer): PeerExclusionReason | null {
  if (peer.months !== 12) return { kind: "not-12-months", months: peer.months };
  const gap = monthsApart(target.periodEnd, peer.periodEnd);
  if (gap > MATERIAL_FISCAL_GAP_MONTHS) return { kind: "fiscal-year-end-gap", months: gap };
  if (peer.priceCurrency !== peer.currency) return { kind: "price-currency-differs", priceCurrency: peer.priceCurrency, reportingCurrency: peer.currency };
  return null;
}

/** Value implied for the target by one multiple's statistic. */
function impliedPerShare(target: ComparableTarget, multiple: ComparableMultiple, statistic: Decimal): Decimal {
  const unit = toDecimal(target.unit);
  const shares = toDecimal(target.sharesOutstanding);
  const metric = optional(target[MULTIPLE_BASIS[multiple].metric]) as Decimal;
  const value = statistic.times(metric).times(unit);
  const equity = MULTIPLE_BASIS[multiple].numerator === "ev" ? value.minus(netClaims(target).times(unit)) : value;
  return equity.dividedBy(shares);
}

const NOT_MEANINGFUL_TEXT: Record<MultipleNotMeaningfulReason, string> = {
  missing: "the target has no figure for it",
  zero: "the target's figure is zero",
  negative: "the target's figure is negative",
  "non-positive-numerator": "the target's value is not above zero",
};

export function valueByComparables(target: ComparableTarget, peers: readonly ComparablePeer[]): ComparablesResult {
  validateCompany(target, "Target");
  if (target.months !== 12) throw new ValuationError("The target's figures must cover 12 months (annual or trailing twelve months).");
  const ids = new Set<string>([target.companyId]);
  for (const peer of peers) {
    if (ids.has(peer.companyId)) throw new ValuationError(`Company ${peer.companyId} appears twice; a peer cannot also be the target.`);
    ids.add(peer.companyId);
    validateCompany(peer, "Peer");
  }

  const included: ComparablePeer[] = [];
  const excludedPeers: ComparablesResult["excludedPeers"][number][] = [];
  for (const peer of peers) {
    const reason = exclusionReason(target, peer);
    if (reason) excludedPeers.push({ companyId: peer.companyId, reason });
    else included.push(peer);
  }

  const peerMultiples = included.map((peer) => ({ companyId: peer.companyId, multiples: companyMultiples(peer, peer.price) }));
  const targetMultiples =
    target.price !== undefined && (target.priceCurrency ?? target.currency) === target.currency ? companyMultiples(target, target.price) : null;

  const statistics: MultipleStatistics[] = [];
  const implied: ImpliedValue[] = [];
  for (const multiple of COMPARABLE_MULTIPLES) {
    const stats = multipleStatistics(
      multiple,
      peerMultiples.map((p) => ({ companyId: p.companyId, value: p.multiples[multiple].value, reason: p.multiples[multiple].reason })),
    );
    statistics.push(stats);

    const targetMultiple = targetMultiples?.[multiple].value ?? null;
    const premiumToMedian = targetMultiple !== null && stats.median !== null ? targetMultiple.dividedBy(stats.median).minus(1) : null;
    const metric = optional(target[MULTIPLE_BASIS[multiple].metric]);
    const metricReason: MultipleNotMeaningfulReason | null = metric === null ? "missing" : metric.isZero() ? "zero" : metric.isNegative() ? "negative" : null;

    if (stats.median === null || stats.lowerQuartile === null || stats.upperQuartile === null) {
      implied.push({ multiple, low: null, mid: null, high: null, reason: stats.insufficientReason, targetMultiple, premiumToMedian });
    } else if (metricReason !== null) {
      implied.push({ multiple, low: null, mid: null, high: null, reason: `Not meaningful: ${NOT_MEANINGFUL_TEXT[metricReason]}.`, targetMultiple, premiumToMedian });
    } else {
      implied.push({
        multiple,
        low: impliedPerShare(target, multiple, stats.lowerQuartile),
        mid: impliedPerShare(target, multiple, stats.median),
        high: impliedPerShare(target, multiple, stats.upperQuartile),
        reason: null,
        targetMultiple,
        premiumToMedian,
      });
    }
  }

  const usable = implied.filter((i): i is ImpliedValue & { low: Decimal; mid: Decimal; high: Decimal } => i.low !== null && i.mid !== null && i.high !== null);
  const range =
    usable.length === 0
      ? null
      : {
          low: usable.reduce((min, i) => (i.low.lessThan(min) ? i.low : min), usable[0]!.low),
          mid: quantile(sortDecimals(usable.map((i) => i.mid)), "0.5"),
          high: usable.reduce((max, i) => (i.high.greaterThan(max) ? i.high : max), usable[0]!.high),
          multiplesUsed: usable.length,
        };

  return { currency: target.currency, includedPeers: included.map((p) => p.companyId), excludedPeers, statistics, implied, range };
}
