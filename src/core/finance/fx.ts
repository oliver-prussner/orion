import { currency as toCurrency, type CurrencyCode } from "./currency";
import { Decimal, toDecimal, type DecimalInput } from "./decimal";
import type { PlainDate } from "./dates";
import { money, type Money } from "./money";

/**
 * An exchange rate: 1 unit of `base` buys `rate` units of `quote`.
 * Example: base USD, quote AUD, rate 1.5234 means US$1 = A$1.5234.
 */
export interface FxRate {
  readonly base: CurrencyCode;
  readonly quote: CurrencyCode;
  readonly rate: Decimal;
  /** The date the rate applies to. */
  readonly date: PlainDate;
  /** Where the rate came from (provider name, or a description for derived rates). */
  readonly source: string;
}

export class InvalidFxRateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidFxRateError";
  }
}

export class FxRateMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FxRateMismatchError";
  }
}

export function fxRate(input: {
  base: CurrencyCode | string;
  quote: CurrencyCode | string;
  rate: DecimalInput;
  date: PlainDate;
  source: string;
}): FxRate {
  const base = toCurrency(input.base);
  const quote = toCurrency(input.quote);
  if (base === quote) throw new InvalidFxRateError(`An FX rate needs two different currencies (got ${base}/${quote})`);
  const rate = toDecimal(input.rate);
  if (!rate.isPositive() || rate.isZero()) throw new InvalidFxRateError(`FX rate must be positive (got ${rate.toFixed()})`);
  if (input.source.trim() === "") throw new InvalidFxRateError("FX rate needs a source");
  return Object.freeze({ base, quote, rate, date: input.date, source: input.source });
}

/** The same rate seen from the other side: USD/AUD 1.5234 becomes AUD/USD 1/1.5234. */
export function invertRate(r: FxRate): FxRate {
  return fxRate({
    base: r.quote,
    quote: r.base,
    rate: new Decimal(1).dividedBy(r.rate),
    date: r.date,
    source: `inverse of ${r.source}`,
  });
}

/** Orients a rate so its base is `from`, inverting if needed. */
function orient(r: FxRate, from: CurrencyCode): FxRate {
  if (r.base === from) return r;
  if (r.quote === from) return invertRate(r);
  throw new FxRateMismatchError(`Rate ${r.base}/${r.quote} does not involve ${from}`);
}

/**
 * Builds a rate between two currencies through a shared one, e.g. AUD/USD and
 * USD/JPY give AUD/JPY. Both rates must be for the same date.
 */
export function crossRate(from: CurrencyCode | string, to: CurrencyCode | string, first: FxRate, second: FxRate): FxRate {
  const fromCode = toCurrency(from);
  const toCode = toCurrency(to);
  if (first.date !== second.date) {
    throw new FxRateMismatchError(`Cross rate needs rates for the same date (got ${first.date} and ${second.date})`);
  }
  const leg1 = orient(first, fromCode);
  const leg2 = orient(second, leg1.quote);
  if (leg2.quote !== toCode) {
    throw new FxRateMismatchError(`Rates ${first.base}/${first.quote} and ${second.base}/${second.quote} do not connect ${fromCode} to ${toCode}`);
  }
  return fxRate({
    base: fromCode,
    quote: toCode,
    rate: leg1.rate.times(leg2.rate),
    date: first.date,
    source: `cross of ${first.source} and ${second.source}`,
  });
}

/**
 * Converts money into `to` using `rate`, which may be quoted either way round.
 * Same-currency conversion returns the input unchanged. The result keeps full
 * precision; round it with `roundMoney` where a final figure is needed.
 */
export function convert(m: Money, to: CurrencyCode | string, rate?: FxRate): Money {
  const target = toCurrency(to);
  if (m.currency === target) return m;
  if (!rate) throw new FxRateMismatchError(`Converting ${m.currency} to ${target} needs an FX rate`);
  if (rate.base === m.currency && rate.quote === target) return money(m.amount.times(rate.rate), target);
  if (rate.base === target && rate.quote === m.currency) return money(m.amount.dividedBy(rate.rate), target);
  throw new FxRateMismatchError(`Rate ${rate.base}/${rate.quote} cannot convert ${m.currency} to ${target}`);
}
