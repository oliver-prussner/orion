import type { StoredFxRate } from "@/core/db/repositories/fx-rates";
import type { StoredClose } from "@/core/db/repositories/prices";
import { fxRate, invertRate, plainDate, toDecimal, type CurrencyCode, type FxLookup, type PriceLookup } from "@/core/finance";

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
