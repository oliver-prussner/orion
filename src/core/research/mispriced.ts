import { freeCashFlow, looksLikeSplit, type Decimal, type ReportedPeriod } from "@/core/finance";

/**
 * Rules for a second discovery search, tested and not used (D-082): smaller US
 * companies whose price looks too low for
 * what they could become. None picked winners reliably, so none opens an idea.
 * The pre-screen (D-048) never sees a price, so it
 * finds good businesses, not mispriced ones. These rules add one: the market
 * value from the share price and the reported share count. Each rule is a
 * candidate, tested on past share returns (mispriced-backtest.ts). Pure.
 */

/** Company size searched, by market value in US dollars. Below it shares barely trade; above it few are overlooked. */
export const MISPRICED_SIZE = { from: "50000000", to: "5000000000" } as const;
/** A market value this many times below or above the public float says the share count is in the wrong unit. */
const FLOAT_LOW = "0.25";
const FLOAT_HIGH = "25";

export interface MispricedFigures {
  readonly marketValue: Decimal;
  /** Market value plus long-term debt less cash; null when that is zero or less. */
  readonly enterpriseValue: Decimal | null;
  /** Operating profit over enterprise value. */
  readonly profitYield: Decimal | null;
  /** Free cash flow over market value. */
  readonly cashYield: Decimal | null;
  /** Revenue over enterprise value. */
  readonly salesYield: Decimal | null;
  readonly growth: Decimal | null;
  readonly margin: Decimal | null;
  readonly priorMargin: Decimal | null;
  readonly marginChange: Decimal | null;
  readonly freeCashFlow: Decimal | null;
  readonly priorFreeCashFlow: Decimal | null;
  /** Change in the diluted share count over the year. */
  readonly dilution: Decimal | null;
  /** Cash covers long-term debt; null when cash is not given. No stated long-term debt counts as none. */
  readonly netCash: boolean | null;
  /** Share price change over the past year, splits taken out. */
  readonly priceChange: Decimal | null;
}

export interface MispricedInput {
  /** Yearly figures, oldest first; the last two are used. */
  readonly periods: readonly ReportedPeriod[];
  /** Price per share, with splits since the year end taken out so it matches the reported share count. */
  readonly price: Decimal;
  readonly priceChange: Decimal | null;
  /** Value of the shares held by the public, from the annual report, to catch share counts in the wrong unit. */
  readonly publicFloat: Decimal | null;
}

const over = (a: Decimal | null | undefined, b: Decimal | null | undefined) => (a && b && b.greaterThan(0) ? a.dividedBy(b) : null);
const change = (from: Decimal | null | undefined, to: Decimal | null | undefined) => over(to, from)?.minus(1) ?? null;
const freeCash = (p: ReportedPeriod | undefined) => (p ? freeCashFlow(p.lines) : null);

/** Null when the company has no revenue or share count, is outside the size searched, or its share count can't be right. */
export function mispricedFigures({ periods, price, priceChange, publicFloat }: MispricedInput): MispricedFigures | null {
  const latest = periods.at(-1);
  const prior = periods.at(-2);
  const { revenue, diluted_shares: shares, operating_income: profit, cash, long_term_debt: debt } = latest?.lines ?? {};
  if (!latest || !revenue?.greaterThan(0) || !shares?.greaterThan(0) || !price.greaterThan(0)) return null;
  const marketValue = shares.times(price);
  if (marketValue.lessThan(MISPRICED_SIZE.from) || marketValue.greaterThan(MISPRICED_SIZE.to)) return null;
  if (publicFloat?.greaterThan(0) && (marketValue.lessThan(publicFloat.times(FLOAT_LOW)) || marketValue.greaterThan(publicFloat.times(FLOAT_HIGH)))) return null;
  // Profit above revenue: the revenue stored is only part of the business, or a one-off (D-076).
  if ([profit, latest.lines.net_income, latest.lines.operating_cash_flow].some((x) => x?.greaterThan(revenue))) return null;
  const ev = cash ? marketValue.plus(debt ?? 0).minus(cash) : null;
  const enterpriseValue = ev?.greaterThan(0) ? ev : null;
  const margin = over(profit, revenue);
  const priorMargin = over(prior?.lines.operating_income, prior?.lines.revenue);
  return {
    marketValue,
    enterpriseValue,
    profitYield: over(profit, enterpriseValue),
    cashYield: over(freeCash(latest), marketValue),
    salesYield: over(revenue, enterpriseValue),
    growth: change(prior?.lines.revenue, revenue),
    margin,
    priorMargin,
    marginChange: margin && priorMargin ? margin.minus(priorMargin) : null,
    freeCashFlow: freeCash(latest),
    priorFreeCashFlow: freeCash(prior),
    // A split or a consolidation says nothing about new shares sold (D-130).
    dilution: prior && looksLikeSplit(prior, latest) ? null : change(prior?.lines.diluted_shares, shares),
    netCash: cash ? cash.greaterThanOrEqualTo(debt ?? 0) : null,
    priceChange,
  };
}

const atLeast = (d: Decimal | null, x: string) => d !== null && d.greaterThanOrEqualTo(x);
const atMost = (d: Decimal | null, x: string) => d !== null && d.lessThanOrEqualTo(x);

interface Rule {
  readonly label: string;
  readonly passes: (f: MispricedFigures) => boolean;
  /** Ranked by the average place on these, among the companies that pass; all higher is better. */
  readonly rankBy: readonly ((f: MispricedFigures) => Decimal | null)[];
}

/** Written down before the test was run, so the test chooses between them and is not fitted to its own answers. */
export const MISPRICED_RULES = {
  cheap_profit: {
    label: "Profitable and cheap",
    passes: (f) => atLeast(f.profitYield, "0.0001") && atLeast(f.cashYield, "0.0001"),
    rankBy: [(f) => f.profitYield, (f) => f.cashYield],
  },
  cheap_growth: {
    label: "Growing, profitable and cheap",
    passes: (f) => atLeast(f.profitYield, "0.0001") && atLeast(f.growth, "0.1") && atMost(f.dilution, "0.05"),
    rankBy: [(f) => f.profitYield, (f) => f.growth],
  },
  turnaround: {
    label: "Turning from losses, still cheap on sales",
    passes: (f) => atLeast(f.marginChange, "0.03") && ((atMost(f.priorMargin, "0") && atLeast(f.margin, "0.0001")) || (atMost(f.priorFreeCashFlow, "0") && atLeast(f.freeCashFlow, "0.0001"))),
    rankBy: [(f) => f.salesYield],
  },
  early_growth: {
    label: "Fast early growth, improving, cheap on sales",
    passes: (f) => atLeast(f.growth, "0.25") && atLeast(f.marginChange, "0.0001") && f.netCash === true && atMost(f.dilution, "0.1"),
    rankBy: [(f) => f.growth, (f) => f.salesYield],
  },
  fallen: {
    label: "Fallen 40% or more, still growing and making cash",
    passes: (f) => atMost(f.priceChange, "-0.4") && atLeast(f.cashYield, "0.0001") && atLeast(f.growth, "0"),
    rankBy: [(f) => f.cashYield],
  },
  all_round: {
    label: "Cheap, improving, not diluting and rising",
    passes: () => true,
    rankBy: [(f) => f.profitYield, (f) => f.salesYield, (f) => f.growth, (f) => f.marginChange, (f) => f.dilution?.negated() ?? null, (f) => f.priceChange],
  },
} as const satisfies Record<string, Rule>;

export type MispricedRule = keyof typeof MISPRICED_RULES;

export interface MispricedCompany {
  readonly cik: string;
  readonly figures: MispricedFigures;
}

/** Companies that pass a rule and have every figure it ranks by, best average place first; ties go to the smaller company, then the CIK. */
export function rankMispriced<T extends MispricedCompany>(rule: MispricedRule, companies: readonly T[]): T[] {
  const { passes, rankBy }: Rule = MISPRICED_RULES[rule];
  const pool = companies.flatMap((c) => {
    const values = rankBy.map((r) => r(c.figures));
    return passes(c.figures) && values.every((v): v is Decimal => v !== null) ? [{ c, values: values as Decimal[] }] : [];
  });
  const places = new Map<T, number>(pool.map((p) => [p.c, 0]));
  rankBy.forEach((_, i) => {
    let place = 0;
    [...pool]
      .sort((a, b) => b.values[i]!.comparedTo(a.values[i]!))
      .forEach((p, n, sorted) => {
        // Equal figures share a place.
        if (n > 0 && !p.values[i]!.equals(sorted[n - 1]!.values[i]!)) place = n;
        places.set(p.c, places.get(p.c)! + place);
      });
  });
  return pool.map((p) => p.c).sort((a, b) => places.get(a)! - places.get(b)! || a.figures.marketValue.comparedTo(b.figures.marketValue) || a.cik.localeCompare(b.cik));
}
