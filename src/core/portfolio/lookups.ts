import type { StoredFxRate } from "@/core/db/repositories/fx-rates";
import type { StoredClose } from "@/core/db/repositories/prices";
import { daysBetween, fxRate, invertRate, plainDate, toDecimal, type CurrencyCode, type FxLookup, type PlainDate, type PriceLookup } from "@/core/finance";

/** A PriceLookup over each security's latest stored close (used when it is on or before the date asked for). */
export function priceLookupFromCloses(closes: ReadonlyMap<string, StoredClose>): PriceLookup {
  return (securityId, date) => {
    const row = closes.get(securityId);
    return row && row.date <= date ? { close: row.close, currency: row.currency, date: row.date } : null;
  };
}

/**
 * An FxLookup over stored rates (1 base = rate quote). A pair stored the other
 * way round is inverted. Only the rates passed in are used, so the caller
 * decides how old a rate may be.
 */
export function fxLookupFromRates(rates: readonly StoredFxRate[]): FxLookup {
  return (from: CurrencyCode, to: CurrencyCode) => {
    if (from === to) return toDecimal(1);
    const direct = rates.find((r) => r.base === from && r.quote === to);
    if (direct) return toDecimal(direct.rate);
    const inverse = rates.find((r) => r.base === to && r.quote === from);
    if (!inverse) return null;
    return invertRate(fxRate({ base: inverse.base, quote: inverse.quote, rate: inverse.rate, date: plainDate(inverse.date), source: inverse.provider })).rate;
  };
}

/** Index of the last entry dated on or before `date` in a date-sorted list, or -1. */
function lastOnOrBefore<T extends { date: string }>(rows: readonly T[], date: string): number {
  let low = 0;
  let high = rows.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (rows[mid]!.date <= date) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found;
}

/**
 * A PriceLookup over a series of closes (oldest first per security): the last
 * close on or before the date, if it is no more than `maxAgeDays` older.
 */
export function priceLookupFromSeries(closes: readonly StoredClose[], maxAgeDays: number): PriceLookup {
  const bySecurity = new Map<string, StoredClose[]>();
  for (const c of closes) {
    const list = bySecurity.get(c.securityId) ?? [];
    list.push(c);
    bySecurity.set(c.securityId, list);
  }
  for (const list of bySecurity.values()) list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return (securityId, date) => {
    const list = bySecurity.get(securityId);
    if (!list) return null;
    const i = lastOnOrBefore(list, date);
    if (i < 0) return null;
    const row = list[i]!;
    if (daysBetween(row.date, date) > maxAgeDays) return null;
    return { close: row.close, currency: row.currency, date: row.date };
  };
}

/**
 * An FxLookup over a series of rates quoted from one base (1 base = rate quote),
 * as fxRatesRepository.ratesBetween returns them. Converts to and from the base
 * and across two quotes through the base. Rates older than `maxAgeDays` are not used.
 */
export function fxLookupFromSeries(base: CurrencyCode, rates: readonly { quote: CurrencyCode; date: PlainDate; rate: string }[], maxAgeDays: number): FxLookup {
  const byQuote = new Map<string, { date: PlainDate; rate: string }[]>();
  for (const r of rates) {
    const list = byQuote.get(r.quote) ?? [];
    list.push(r);
    byQuote.set(r.quote, list);
  }
  for (const list of byQuote.values()) list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const rateOf = (quote: CurrencyCode, date: PlainDate) => {
    if (quote === base) return toDecimal(1);
    const list = byQuote.get(quote);
    if (!list) return null;
    const i = lastOnOrBefore(list, date);
    if (i < 0 || daysBetween(list[i]!.date, date) > maxAgeDays) return null;
    return toDecimal(list[i]!.rate);
  };
  return (from, to, date) => {
    if (from === to) return toDecimal(1);
    const fromRate = rateOf(from, date);
    const toRate = rateOf(to, date);
    if (!fromRate || !toRate || fromRate.isZero()) return null;
    // 1 from = (1 / fromRate) base = toRate / fromRate to.
    return toRate.dividedBy(fromRate);
  };
}
