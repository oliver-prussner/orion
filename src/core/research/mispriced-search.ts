import { addDays, compareDates, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import { epochDay, type EpochDay } from "@/core/marketdata";
import { mispricedFigures, type MispricedFigures } from "./mispriced";
import { buyAt, splitsSince } from "./mispriced-backtest";
import { BACKTEST_MIN_PRICE, changeBetween, lastOnOrBefore, type PriceSeries } from "./signal-backtest";
import { universeCompanyFigures, type UniverseCompanyFigures, type UniverseFigure } from "./universe";

/**
 * One company's figures against its share price on a day, from what was public
 * then. The backtest and the live search both come through here, so what goes
 * live is what was tested. Pure.
 */

/** Accounts whose year ended at least this long before the day were public by then. */
export const REPORT_DAYS = 90;
/** Prices this old still count, for the day itself and for a year earlier. */
const PRICE_DAYS = 20;
/** SEC publishes its price files two to four weeks late, so the newest price a live search has can be this old. */
export const LIVE_PRICE_DAYS = 45;

export interface PricedCompany {
  readonly known: UniverseCompanyFigures;
  readonly figures: MispricedFigures;
  /** Position in the series of the price used. */
  readonly at: number;
}

export type NotPriced = "accounts" | "price" | "figures";

export interface PriceCompanyInput {
  readonly cik: string;
  /** Everything stored for the company; later accounts are ignored. */
  readonly figures: readonly UniverseFigure[];
  readonly series: PriceSeries | null;
  readonly on: PlainDate;
  /** The calendar year whose accounts are used. */
  readonly year: number;
  readonly publicFloat: Decimal | null;
  /** The backtest buys at the first price on or after the day; the live search only has prices up to it. */
  readonly price: "next" | "last";
}

function lastPrice(s: PriceSeries, day: EpochDay): number | null {
  const i = lastOnOrBefore(s.days, day);
  return i >= 0 && day - s.days[i]! <= LIVE_PRICE_DAYS && s.prices[i]! >= BACKTEST_MIN_PRICE ? i : null;
}

export function priceCompany({ cik, figures, series, on, year, publicFloat, price }: PriceCompanyInput): PricedCompany | NotPriced {
  const cutoff = addDays(on, -REPORT_DAYS);
  const known = universeCompanyFigures(cik, figures.filter((f) => compareDates(f.periodEnd, cutoff) <= 0), [year - 1, year]);
  const latest = known.periods.at(-1);
  if (latest?.fiscalPeriod !== `CY${year}`) return "accounts";
  const day = epochDay(on);
  const at = series ? (price === "next" ? buyAt(series, day) : lastPrice(series, day)) : null;
  if (!series || at === null) return "price";
  const yearAgo = series.days[at]! - 365;
  const before = lastOnOrBefore(series.days, yearAgo);
  const own = mispricedFigures({
    periods: known.periods,
    price: toDecimal(series.prices[at]!).dividedBy(10_000).times(splitsSince(series, epochDay(latest.periodEnd), at)),
    priceChange: before >= 0 && yearAgo - series.days[before]! <= PRICE_DAYS ? changeBetween(series, before, at) : null,
    publicFloat,
  });
  return own ? { known, figures: own, at } : "figures";
}
