import { PRICED_EXCHANGES } from "@/core/marketdata/exchanges";
import { exactPriceText, priceText, rebaseYearlyReturn, toDecimal, worthToHolder, type Decimal, type PlainDate, type SubFactorInput } from "@/core/finance";
import { adjustedReturn, METHOD_LABELS, type ReturnAdjustment, type ValuationMethod } from "@/core/predictions/track-record";
import type { PriceOutput } from "@/core/valuation/inputs";
import { priceNow, type ImpliedGrowth } from "@/core/valuation/market-implied";

/**
 * The measured half of the opportunity score (D-041, template OPPORTUNITY_V2),
 * worked out from Orion's own records: the latest valuation version, the latest
 * close and the last 200 closes, the policy's required return and Orion's
 * forecast track record. Pure: callers load the records and pass them in.
 *
 * Prices: the valuation's bear, bull and probability-weighted 3-year values are
 * compared with the latest stored close when it is newer than the valuation's
 * price and in the same currency, so the score answers "is the price right now".
 * The expected return is read through the track record (returnAdjustment) before
 * the required return is taken off; with no record it is used as forecast.
 */

/** Sub-factors this module fills; the form asks only for the rest. */
const VALUATION_KEYS = ["excess_return_3y", "upside_to_downside", "bear_loss", "growth_gap"] as const;
/** Measured since D-087; a proposal saved before then may still give a figure, which Orion's own replaces. */
export const ONCE_GIVEN_KEYS: ReadonlySet<string> = new Set(["claims_checked", "liquidity_multiple"]);
export const OPPORTUNITY_MEASURED_KEYS: ReadonlySet<string> = new Set([...VALUATION_KEYS, "price_to_200d", ...ONCE_GIVEN_KEYS]);

/** Trading days whose traded value is averaged: about a month. */
export const LIQUIDITY_DAYS = 20;
/** Closes needed for the 200-day average. */
export const MOVING_AVERAGE_DAYS = 200;
/** Score given to upside-to-downside when the price is at or below the bear value (the template's top anchor). */
const NO_DOWNSIDE_RATIO = "8";
const HORIZON_YEARS = 3;

export interface OpportunityValuation {
  readonly method: ValuationMethod;
  readonly versionNumber: number;
  readonly asOf: PlainDate;
  readonly currency: string;
  readonly bearValue: string;
  readonly bullValue: string;
  readonly price: PriceOutput | null;
}

export interface OpportunityFactsInput {
  readonly valuation: OpportunityValuation | null;
  readonly latestClose: { readonly date: PlainDate; readonly close: Decimal; readonly currency: string; readonly assumed?: boolean } | null;
  /** Recent closes in the valuation's currency, any order; only the newest 200 by date are used. */
  readonly closes: readonly { readonly date: PlainDate; readonly close: Decimal }[];
  readonly requiredReturnPercent: Decimal | null;
  readonly adjustment: ReturnAdjustment | null;
  /** What today's price assumes (DCF versions only), worked out at the same price as priceNow gives. */
  readonly marketImplied?: ImpliedGrowth | null;
  readonly claims: ClaimsRead | null;
  readonly trading: TradingRead;
}

/** The claims of the latest published research and how many were held against their sources (D-044). */
export interface ClaimsRead {
  readonly publishedOn: PlainDate;
  /** Claims that cite a source. */
  readonly sourced: number;
  /** Confirmed by ollie. */
  readonly confirmed: number;
  /** Found to be supported by Claude, not yet accepted or dismissed. */
  readonly awaiting: number;
  /** Looked at with any outcome, by either. */
  readonly looked: number;
  /** The latest day one was looked at; null when none was. */
  readonly lookedOn: PlainDate | null;
}

export interface TradingRead {
  /** Closes with the day's volume, all in one currency; only the newest LIQUIDITY_DAYS by date are used. */
  readonly days: readonly { readonly date: PlainDate; readonly close: Decimal; readonly volume: Decimal }[];
  readonly currency: string | null;
  /** The largest single holding ollie's policy allows, in that currency; or why it is not known. */
  readonly position: { readonly value: Decimal; readonly how: string } | { readonly gap: string };
}

export interface OpportunityFacts {
  readonly inputs: Record<string, SubFactorInput>;
  /** Why a measured sub-factor was left out, by key. */
  readonly gaps: Record<string, string>;
  /** The 3-year expected return a year after the track-record reading; null when it could not be worked out. */
  readonly expectedReturn3y: Decimal | null;
  /** That return is below the policy's required return (a hard rule in the verdict). */
  readonly belowRequiredReturn: boolean;
}

/** True for a new company and for one on an exchange without a price feed (D-166). */
const NO_CLOSES = `No stored price yet. Orion collects prices for ${PRICED_EXCHANGES.join(", ")} only.`;

const pct = (d: Decimal, places = 1) => `${d.times(100).toFixed(places)}%`;
const money = (d: Decimal, currency: string) => (d.abs().lessThan(1) ? exactPriceText(d, currency) : priceText(d, currency));

export function opportunityFacts({ valuation: v, latestClose, closes, requiredReturnPercent, adjustment, marketImplied, claims, trading }: OpportunityFactsInput): OpportunityFacts {
  const inputs: Record<string, SubFactorInput> = {};
  const gaps: Record<string, string> = {};
  let expectedReturn3y: Decimal | null = null;
  let belowRequiredReturn = false;

  // The 200-day average needs only prices.
  const recent = [...closes].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, MOVING_AVERAGE_DAYS);
  if (!latestClose) gaps.price_to_200d = NO_CLOSES;
  else if (recent.length < MOVING_AVERAGE_DAYS) gaps.price_to_200d = `Only ${recent.length} days of prices so far; ${MOVING_AVERAGE_DAYS} needed for the average.`;
  else {
    const average = recent.reduce((s, c) => s.plus(c.close), toDecimal(0)).dividedBy(MOVING_AVERAGE_DAYS);
    inputs.price_to_200d = {
      kind: "metric",
      value: latestClose.close.dividedBy(average),
      evidence: { asOf: latestClose.date, category: 1, source: `Closed at ${exactPriceText(latestClose.close, latestClose.currency)} on ${latestClose.date} against the 200-day average of ${money(average, latestClose.currency)}` },
    };
  }

  // How much of the research was checked. None at all is unknown, not a score of zero: nobody has looked yet.
  if (!claims) gaps.claims_checked = "No accepted research yet.";
  else if (claims.sourced === 0) gaps.claims_checked = "The accepted research has no claims that cite a source.";
  else if (claims.looked === 0) gaps.claims_checked = `None of the ${claims.sourced} sourced claims in the accepted research has been checked against its source yet.`;
  else {
    inputs.claims_checked = {
      kind: "metric",
      value: toDecimal(claims.confirmed + claims.awaiting).dividedBy(claims.sourced),
      evidence: {
        asOf: claims.lookedOn ?? claims.publishedOn,
        category: 7,
        source: `${claims.confirmed + claims.awaiting} of ${claims.sourced} sourced claims hold up against their source: ${claims.confirmed} confirmed by you, ${claims.awaiting} read by Claude and waiting for you (research accepted ${claims.publishedOn})`,
      },
    };
  }

  // How easily the shares trade, against the most ollie's policy lets them put in one company.
  const month = [...trading.days].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, LIQUIDITY_DAYS);
  if (month.length === 0) gaps.liquidity_multiple = NO_CLOSES;
  else if (month.length < LIQUIDITY_DAYS) gaps.liquidity_multiple = `Only ${month.length} days with a price and the number of shares traded; ${LIQUIDITY_DAYS} needed.`;
  else if ("gap" in trading.position) gaps.liquidity_multiple = trading.position.gap;
  else {
    const daily = month.reduce((s, d) => s.plus(d.close.times(d.volume)), toDecimal(0)).dividedBy(LIQUIDITY_DAYS);
    inputs.liquidity_multiple = {
      kind: "metric",
      value: daily.dividedBy(trading.position.value),
      evidence: { asOf: month[0]!.date, category: 1, source: `About ${priceText(daily, trading.currency ?? "", 0).trim()} traded a day over the last ${LIQUIDITY_DAYS} trading days, against ${trading.position.how}` },
    };
  }

  if (!v || !v.price) {
    const why = v ? `Valuation version ${v.versionNumber} has no price to compare with.` : "No valuation yet.";
    for (const key of VALUATION_KEYS) gaps[key] = why;
    return { inputs, gaps, expectedReturn3y, belowRequiredReturn };
  }

  // Today's price when a newer close in the same currency exists, else the valuation's own.
  const now = priceNow(v, latestClose)!;
  const useClose = now.fromClose;
  const price = now.price;
  const priceDate: PlainDate = now.date;
  const pricedAt = `price ${money(price, v.currency)} on ${priceDate}`;
  const label = `Valuation version ${v.versionNumber} (${METHOD_LABELS[v.method]}, ${v.asOf})`;
  if (!price.greaterThan(0)) {
    for (const key of VALUATION_KEYS) gaps[key] = "The price is not above zero.";
    return { inputs, gaps, expectedReturn3y, belowRequiredReturn };
  }
  const evidence = (source: string) => ({ asOf: priceDate, category: 7, source });

  const bear = worthToHolder(v.bearValue);
  const bull = toDecimal(v.bullValue);
  const downside = bear.lessThan(price) ? price.minus(bear).dividedBy(price) : toDecimal(0);
  const upside = bull.greaterThan(price) ? bull.minus(price).dividedBy(price) : toDecimal(0);
  const values = `bear ${toDecimal(v.bearValue).isNegative() ? "below zero, counted as nothing" : money(bear, v.currency)}, bull ${money(bull, v.currency)}`;

  inputs.bear_loss = { kind: "metric", value: downside, evidence: evidence(`${label}: ${values}; ${pricedAt}`) };
  inputs.upside_to_downside = downside.isZero()
    ? { kind: "metric", value: toDecimal(NO_DOWNSIDE_RATIO), evidence: evidence(`${label}: the ${pricedAt} is at or below the bear value, so there is no downside to it; scored at the top anchor`) }
    : { kind: "metric", value: upside.dividedBy(downside), evidence: evidence(`${label}: upside ${pct(upside)} to bull against downside ${pct(downside)} to bear; ${values}; ${pricedAt}`) };

  // Probability-weighted value in 3 years, against today's price, read through the record.
  const atHorizon = v.price.expectedReturns?.find((h) => h.years === HORIZON_YEARS);
  if (!atHorizon) gaps.excess_return_3y = v.price.expectedReturnsError ?? `${label} has no bear, base and bull probabilities.`;
  else {
    const stored = toDecimal(atHorizon.annualReturn);
    const raw = useClose ? rebaseYearlyReturn(stored, HORIZON_YEARS, toDecimal(v.price.price), price) : stored;
    const adjusted = adjustment ? adjustedReturn(raw, adjustment) : raw;
    expectedReturn3y = adjusted;
    const record =
      !adjustment || adjustment.status === "no_record"
        ? `Used as forecast: ${adjustment?.note ?? "no track record loaded."}`
        : `Read through Orion's record (${adjustment.basis}, ${adjustment.count} resolved): ${pct(raw)} becomes ${pct(adjusted)}. ${adjustment.note}`;
    if (!requiredReturnPercent) gaps.excess_return_3y = "Set a required return in your investment policy.";
    else {
      const required = requiredReturnPercent.dividedBy(100);
      belowRequiredReturn = adjusted.lessThan(required);
      inputs.excess_return_3y = {
        kind: "metric",
        value: adjusted.minus(required),
        evidence: evidence(
          `${label}: probability-weighted value in ${HORIZON_YEARS} years ${money(toDecimal(atHorizon.expectedValue), v.currency)} against the ${pricedAt}, ${pct(raw)} a year. ${record} Less your required return of ${requiredReturnPercent.toString()}%.`,
        ),
      };
    }
  }

  // Reverse DCF: base-case growth against the growth the price needs (DCF versions only),
  // at today's price when market-implied expectations were worked out, else at the valuation's.
  const reverse = v.price.reverse?.revenueGrowth;
  const atToday = marketImplied?.growth;
  if (v.method !== "dcf") gaps.growth_gap = "Explorer valuations have no revenue forecast to compare with the price.";
  else if (atToday && !("error" in atToday)) {
    inputs.growth_gap = { kind: "metric", value: atToday.base.minus(atToday.implied), evidence: { asOf: marketImplied!.priceDate, category: 7, source: `${label}: ${marketImplied!.growthSentence}` } };
  } else if (atToday && "error" in atToday && atToday.priceBeyond) {
    // No growth from -50% to 100% a year explains the price: the widest gap there is, not an unknown (D-106).
    const above = atToday.priceBeyond === "above";
    inputs.growth_gap = {
      kind: "metric",
      value: toDecimal(above ? -1 : 1),
      evidence: { asOf: marketImplied!.priceDate, category: 7, source: `${label}: ${marketImplied!.growthSentence} The price is ${above ? "higher" : "lower"} than the value at any of them, so this is scored at the ${above ? "bottom" : "top"}.` },
    };
  } else if (atToday && "error" in atToday) gaps.growth_gap = atToday.error;
  else if (!reverse) gaps.growth_gap = `${label} was saved before the reverse DCF existed.`;
  else if ("error" in reverse) gaps.growth_gap = reverse.error;
  else {
    const entered = toDecimal(reverse.entered);
    const implied = toDecimal(reverse.implied);
    inputs.growth_gap = {
      kind: "metric",
      value: entered.minus(implied),
      evidence: {
        asOf: v.asOf,
        category: 7,
        source: `${label}: base-case revenue growth ${pct(entered)} a year against ${pct(implied)} implied by the price of ${money(toDecimal(v.price.price), v.currency)} (reverse DCF at the valuation's price)`,
      },
    };
  }
  return { inputs, gaps, expectedReturn3y, belowRequiredReturn };
}
