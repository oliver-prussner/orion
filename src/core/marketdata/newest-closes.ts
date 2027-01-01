import { toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import type { FundList } from "./adapters/ishares-holdings";

/** Above this share of the price, two sources for one day do not differ by rounding alone. */
const DISAGREE_ABOVE = toDecimal("0.02");
/** Rounding to the cent moves a price by at most this much. */
const HALF_A_CENT = toDecimal("0.005");

export interface KnownClose {
  readonly name: string;
  readonly date: PlainDate;
  readonly close: Decimal;
  readonly provider: string;
  /** Said in place of "Orion's stored prices". */
  readonly source?: string;
}

/** The newest price of each ASX company from Orion's store and the fund lists; for one day the stored close wins, as it is not rounded (D-175). */
export function newestCloses(tickers: readonly string[], stored: ReadonlyMap<string, KnownClose>, lists: readonly FundList[]) {
  const notFound: string[] = [];
  const closes = tickers.flatMap((ticker) => {
    const own = stored.get(ticker);
    const list = lists.filter((l) => l.prices.has(ticker)).sort((a, b) => b.on.localeCompare(a.on))[0];
    const listed = list?.prices.get(ticker);
    if (list && listed && (!own || list.on > own.date)) {
      return [{ security: `ASX:${ticker}`, name: own?.name ?? listed.name, close: listed.price.toString(), currency: "AUD", on: list.on, source: `iShares ${list.covers} fund (${list.fund}), list of shares held: ${list.page}`, rounded: true }];
    }
    if (!own) {
      notFound.push(ticker);
      return [];
    }
    const gap = listed && list!.on === own.date ? own.close.minus(listed.price).abs() : null;
    const disagree = gap !== null && gap.gt(HALF_A_CENT) && gap.div(own.close).gt(DISAGREE_ABOVE);
    return [{ security: `ASX:${ticker}`, name: own.name, close: own.close.toString(), currency: "AUD", on: own.date, source: own.source ?? `Orion's stored prices (${own.provider})`, rounded: false, ...(disagree ? { disagree: `iShares' ${list!.fund} list has ${listed!.price.toString()} for the same day` } : {}) }];
  });
  return { closes, notFound };
}
