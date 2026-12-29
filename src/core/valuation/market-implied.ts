import { cagr, computeRatios, daysBetween, reverseDcfSolver, toDecimal, ValuationError, type Decimal, type PlainDate, type ReportedPeriod } from "@/core/finance";
import { scenarioSet, type ValuationInputs } from "./inputs";

/**
 * Market-implied expectations: what today's price assumes about revenue growth
 * and EBIT margin (reverse DCF on the base case, every other input as entered),
 * set against ollie's base case and the company's own reported history. Pure;
 * the sentences are plain English for the valuation page and the opportunity
 * score's expectation-gap factor.
 */

/** Longest history used for revenue growth, and the fewest years that count. */
export const HISTORY_MAX_YEARS = 10;
export const HISTORY_MIN_YEARS = 3;
/** Years averaged for the historical EBIT margin. */
export const MARGIN_YEARS = 5;

export interface CompanyHistory {
  /** Compound yearly revenue growth over the stored annual periods. */
  readonly revenueGrowth: { readonly value: Decimal; readonly years: number; readonly span: string } | null;
  /** Average EBIT (operating) margin over the latest annual periods. */
  readonly ebitMargin: { readonly value: Decimal; readonly years: number; readonly span: string } | null;
}

export type Implied = { readonly implied: Decimal; readonly base: Decimal; readonly monotonic: boolean } | { readonly error: string; /** The price is higher (or lower) than the value at every growth or margin tried. */ readonly priceBeyond?: "above" | "below" | null };

export interface MarketImplied {
  readonly price: Decimal;
  readonly priceDate: PlainDate;
  /** Forecast years the reverse DCF holds the assumption for. */
  readonly years: number;
  readonly growth: Implied;
  readonly margin: Implied;
  readonly history: CompanyHistory;
  /** Plain-English lines, growth first. */
  readonly sentences: readonly string[];
  /** The line about growth alone, for the opportunity score's evidence. */
  readonly growthSentence: string;
}

/** The growth half alone, all the opportunity score reads. */
export type ImpliedGrowth = Pick<MarketImplied, "priceDate" | "growth" | "growthSentence">;

const pct = (d: Decimal) => `${d.times(100).toFixed(1)}%`;
const yearsWord = (n: number) => `${n} year${n === 1 ? "" : "s"}`;

/** Revenue growth and EBIT margin from stored annual periods (any order). */
export function companyHistory(periods: readonly ReportedPeriod[]): CompanyHistory {
  const annual = periods.filter((p) => p.periodLength === "annual").sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  let revenueGrowth: CompanyHistory["revenueGrowth"] = null;
  const withRevenue = annual.filter((p) => p.lines.revenue?.greaterThan(0));
  const last = withRevenue.at(-1);
  if (last) {
    const window = withRevenue.filter((p) => daysBetween(p.periodEnd, last.periodEnd) <= HISTORY_MAX_YEARS * 366);
    const first = window[0]!;
    const years = Math.round(daysBetween(first.periodEnd, last.periodEnd) / 365);
    if (years >= HISTORY_MIN_YEARS) {
      revenueGrowth = { value: cagr(first.lines.revenue!, last.lines.revenue!, toDecimal(years)), years, span: `${first.fiscalPeriod} to ${last.fiscalPeriod}` };
    }
  }
  const margins = computeRatios(annual)
    .filter((r) => r.metric === "operating_margin" && r.value !== null)
    .slice(-MARGIN_YEARS);
  const ebitMargin =
    margins.length >= HISTORY_MIN_YEARS
      ? {
          value: margins.reduce((s, r) => s.plus(r.value!), toDecimal(0)).dividedBy(margins.length),
          years: margins.length,
          span: `${margins[0]!.fiscalPeriod} to ${margins.at(-1)!.fiscalPeriod}`,
        }
      : null;
  return { revenueGrowth, ebitMargin };
}

function solve(solver: ReturnType<typeof reverseDcfSolver>, price: Decimal): Implied {
  try {
    const r = solver(price);
    return { implied: r.implied, base: r.entered, monotonic: r.monotonic };
  } catch (error) {
    if (!(error instanceof ValuationError)) throw error;
    return { error: error.message, priceBeyond: error.priceBeyond };
  }
}

/** What revenue growth a price assumes, for as many prices of one valuation as are asked. */
export function impliedGrowthReader(inputs: ValuationInputs, history: CompanyHistory): (price: Decimal, priceDate: PlainDate) => ImpliedGrowth {
  const { base } = scenarioSet(inputs);
  const solver = reverseDcfSolver(base, "revenue_growth");
  return (price, priceDate) => {
    const growth = solve(solver, price);
    const at = `At ${inputs.currency} ${price.decimalPlaces() < 2 ? price.toFixed(2) : price.toString()} (${priceDate})`;
    if ("error" in growth) return { priceDate, growth, growthSentence: `${at} no revenue growth fits the price: ${growth.error}` };
    const past = history.revenueGrowth
      ? `; the company grew revenue ${pct(history.revenueGrowth.value)} a year over the last ${yearsWord(history.revenueGrowth.years)} (${history.revenueGrowth.span})`
      : "; no stored history to compare with";
    const growthSentence = `${at} the price assumes ${pct(growth.implied)} revenue growth a year for ${yearsWord(base.years.length)}, against ${pct(growth.base)} in your base case${past}.`;
    return { priceDate, growth, growthSentence };
  };
}

export function marketImpliedExpectations(inputs: ValuationInputs, price: Decimal, priceDate: PlainDate, history: CompanyHistory): MarketImplied {
  const { base } = scenarioSet(inputs);
  const years = base.years.length;
  const { growth, growthSentence } = impliedGrowthReader(inputs, history)(price, priceDate);
  const margin = solve(reverseDcfSolver(base, "ebit_margin"), price);

  let marginSentence: string;
  if ("error" in margin) marginSentence = `No EBIT margin fits the price with your growth: ${margin.error}`;
  else {
    const past = history.ebitMargin ? `; it averaged ${pct(history.ebitMargin.value)} over ${yearsWord(history.ebitMargin.years)} (${history.ebitMargin.span})` : "";
    marginSentence = `Holding your growth, the price assumes an EBIT margin of ${pct(margin.implied)} against ${pct(margin.base)} in your base case${past}.`;
  }
  return { price, priceDate, years, growth, margin, history, sentences: [growthSentence, marginSentence], growthSentence };
}

/**
 * The price a valuation is judged at now: the latest stored close when it is
 * newer than the valuation's own price and in the same currency, else the
 * valuation's price (the rule `expectedReturnsNow` uses too). An `assumed` price
 * ("what if it fell to X") is used whatever the dates say.
 */
export function priceNow(
  valuation: { readonly currency: string; readonly asOf: PlainDate; readonly price: { readonly price: string; readonly priceDate: string | null } | null },
  latestClose: { readonly date: PlainDate; readonly close: Decimal; readonly currency: string; readonly assumed?: boolean } | null,
): { readonly price: Decimal; readonly date: PlainDate; readonly fromClose: boolean } | null {
  const own = valuation.price;
  if (!own) return null;
  if (latestClose && latestClose.currency === valuation.currency && (latestClose.assumed || !own.priceDate || latestClose.date > own.priceDate)) {
    return { price: latestClose.close, date: latestClose.date, fromClose: true };
  }
  return { price: toDecimal(own.price), date: (own.priceDate as PlainDate | null) ?? valuation.asOf, fromClose: false };
}
