import { dateParts, freeCashFlow, SEC_REVENUE_TAGS, toDecimal, totalRevenueTag, type Decimal, type PlainDate } from "@/core/finance";
import { BALANCE_TOLERANCE_DAYS, latestCompleteYear, orionExchange, orionTicker, universeCompanyFigures, type UniverseFigure } from "./universe";

/**
 * US companies priced low against last year's profit or spare cash, with more
 * cash than loans (D-157): a reading list for Claude's first looks, over every
 * company listed on NASDAQ or NYSE that Orion has figures for. Not a search
 * that opens ideas (D-082 tested those and found none that picks winners), and
 * never a reason to buy. Pure.
 */

/** Figures read only for this list, beside those of the company search. */
const EXTRA = {
  share_pay: ["ShareBasedCompensation"],
  /** For companies that state no cash under the usual tag. Counts cash they may not spend, such as customers' money. */
  cash_with_restricted: ["CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"],
  /** Bonds, bills and term deposits held for up to a year. A company files one of these; the largest is used. */
  short_investments: ["ShortTermInvestments", "MarketableSecuritiesCurrent", "AvailableForSaleSecuritiesDebtSecuritiesCurrent"],
  /** Loans to repay within a year. The largest is used. */
  debt_due: ["DebtCurrent", "LongTermDebtCurrent", "ShortTermBorrowings"],
  operating_leases: ["OperatingLeaseLiability"],
} as const;
const CASH_FLOW_TAGS = {
  operating_cash_flow: ["NetCashProvidedByUsedInOperatingActivities"],
  capital_expenditure: ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"],
} as const;

export interface CheapListRequest {
  readonly metric: string;
  readonly concept: string;
  readonly unit: "USD";
  readonly period: string;
}

/** The newest quarter most companies have reported: they have about 50 days. The last quarter of a year is only in the annual report, so it is not used. */
export function newestQuarter(today: PlainDate): { year: number; quarter: 1 | 2 | 3 } {
  const { year } = dateParts(today);
  const day = today.slice(5);
  if (day >= "11-20") return { year, quarter: 3 };
  if (day >= "08-20") return { year, quarter: 2 };
  if (day >= "05-20") return { year, quarter: 1 };
  return { year: year - 1, quarter: 3 };
}

const quarterPeriods = (today: PlainDate) => {
  const { year, quarter } = newestQuarter(today);
  return [`CY${year - 1}Q${quarter}`, `CY${year}Q${quarter}`] as const;
};

/** SEC frames the list needs that the company search does not read. */
export function cheapListRequests(today: PlainDate): CheapListRequest[] {
  const year = latestCompleteYear(today);
  const want = (metric: string, concepts: readonly string[], periods: readonly string[]): CheapListRequest[] => periods.flatMap((period) => concepts.map((concept) => ({ metric, concept, unit: "USD", period })));
  const balance = [`CY${year}Q4I`];
  return [
    ...want("share_pay", EXTRA.share_pay, [year - 2, year - 1, year].map((y) => `CY${y}`)),
    ...want("cash_with_restricted", EXTRA.cash_with_restricted, balance),
    ...want("short_investments", EXTRA.short_investments, balance),
    ...want("debt_due", EXTRA.debt_due, balance),
    ...want("operating_leases", EXTRA.operating_leases, balance),
    ...want("operating_cash_flow", CASH_FLOW_TAGS.operating_cash_flow, [`CY${year - 2}`]),
    ...want("capital_expenditure", CASH_FLOW_TAGS.capital_expenditure, [`CY${year - 2}`]),
    ...want("revenue", SEC_REVENUE_TAGS, quarterPeriods(today)),
  ];
}

export interface PricedCompany {
  readonly cik: string;
  readonly name: string;
  readonly ticker: string;
  /** SEC's exchange name. */
  readonly exchange: string;
  readonly close: Decimal;
  readonly closeOn: PlainDate;
}

export interface CheapCompany {
  readonly security: string;
  readonly name: string;
  readonly close: Decimal;
  readonly closeOn: PlainDate;
  readonly yearEnd: PlainDate;
  readonly marketValue: Decimal;
  /** Price against the year's profit: net income, or operating profit less 21% tax when that is lower, so a one-off gain does not make it look cheap. Null for a loss. */
  readonly timesProfit: Decimal | null;
  /** Price against operating cash less equipment less share pay. Null when that is zero or less, or not known. */
  readonly timesCash: Decimal | null;
  /** The same on the average of three years; null when a year is missing. */
  readonly timesCashThreeYears: Decimal | null;
  /** Null when the company states none under the usual tag: spare cash is then before share pay. */
  readonly sharePay: Decimal | null;
  readonly cash: Decimal;
  /** The cash figure also counts money it may not spend. */
  readonly cashWithRestricted: boolean;
  /** Loans and finance leases. */
  readonly loans: Decimal;
  readonly operatingLeases: Decimal | null;
  readonly salesGrowth: Decimal | null;
  readonly quarterSalesGrowth: Decimal | null;
  readonly sharesChange: Decimal | null;
  /** Read from the name and balance sheet: cash against loans says little for these. */
  readonly financialOrProperty: boolean;
  /** Read from the name: one share traded in the US may stand for several ordinary shares. */
  readonly maybeForeign: boolean;
}

const FINANCIAL = /\b(banc\w*|bank\w*|financial|finance|insur\w*|assurance|reinsurance|reit|realty|properties|property|real estate|trust|capital|mortgage|lending|credit|acquisition)\b/i;
/** Assets nine tenths owed to others: a bank or an insurer, whatever its name. */
const BANK_LIKE_LIABILITIES = "0.85";
const FOREIGN = /\b(ltd|limited|plc|n\.?v|s\.?a|s\.?p\.?a|ag|se|a\/s|asa|ab|s\.?a\.?b|adr)\b\.?/i;
const TAX = "0.21";
/** Cheaper than this, or worth a tenth of its own equity, the share count is far likelier wrong (in thousands, or before a split) than the price. */
const LEAST_TIMES = "1.5";
const LEAST_TO_EQUITY = "0.1";
export const SMALLEST_MARKET_VALUE = "30000000";

const times = (value: Decimal, yearly: Decimal | null) => (yearly?.greaterThan(0) ? value.dividedBy(yearly) : null);
const change = (from: Decimal | undefined, to: Decimal | undefined) => (from?.greaterThan(0) && to ? to.dividedBy(from).minus(1) : null);

/** The figures `mayBeCheap` needs, of the newest full year. */
export const HEADLINE_METRICS = ["net_income", "operating_cash_flow", "diluted_shares"] as const;

/**
 * Companies worth reading every figure of: a profit and cash from operations,
 * and one of them large enough against the price before anything is taken off.
 * Never leaves out one that `cheapList` would keep.
 */
export function mayBeCheap(priced: readonly PricedCompany[], headline: readonly UniverseFigure[], today: PlainDate, most: Decimal): { checked: number; companies: PricedCompany[] } {
  const period = `CY${latestCompleteYear(today)}`;
  const byCik = new Map<string, UniverseFigure[]>();
  for (const f of headline) {
    if (f.period !== period) continue;
    const own = byCik.get(f.cik);
    if (own) own.push(f);
    else byCik.set(f.cik, [f]);
  }
  let checked = 0;
  const companies = priced.filter((p) => {
    const values = (metric: (typeof HEADLINE_METRICS)[number]) => (byCik.get(p.cik) ?? []).filter((f) => f.metric === metric).map((f) => f.value);
    const best = (all: Decimal[]) => all.reduce((a, b) => (b.greaterThan(a) ? b : a), toDecimal(0));
    const shares = values("diluted_shares").filter((v) => v.greaterThan(0));
    const income = values("net_income");
    if (!orionExchange(p.exchange) || shares.length === 0 || income.length === 0) return false;
    checked++;
    const [profit, cash] = [best(income), best(values("operating_cash_flow"))];
    if (profit.isZero() || cash.isZero()) return false;
    const fewest = shares.reduce((a, b) => (b.lessThan(a) ? b : a));
    return fewest.times(p.close).lessThanOrEqualTo(most.times(profit.greaterThan(cash) ? profit : cash));
  });
  return { checked, companies };
}

export interface CheapList {
  readonly companies: readonly CheapCompany[];
  /** Cheap enough, but without a balance sheet to compare cash with loans. */
  readonly noBalance: number;
  readonly doubtfulShareCount: number;
}

/** Companies at most `most` times profit or spare cash, both above zero, with cash at least equal to loans; steadiest cheapness first. */
export function cheapList(priced: readonly PricedCompany[], figures: readonly UniverseFigure[], today: PlainDate, most: Decimal): CheapList {
  const year = latestCompleteYear(today);
  const byCik = new Map<string, UniverseFigure[]>();
  const wanted = new Set(priced.map((p) => p.cik));
  for (const f of figures) if (wanted.has(f.cik)) byCik.set(f.cik, [...(byCik.get(f.cik) ?? []), f]);
  const [quarterBefore, quarterNow] = quarterPeriods(today);
  let noBalance = 0;
  let doubtfulShareCount = 0;
  const companies: { company: CheapCompany; rank: Decimal }[] = [];
  for (const p of priced) {
    const own = byCik.get(p.cik) ?? [];
    const at = (metric: string, concept: string, period: string) => own.find((f) => f.metric === metric && f.concept === concept && f.period === period);
    const exchange = orionExchange(p.exchange);
    const periods = universeCompanyFigures(p.cik, own, [year - 2, year - 1, year]).periods;
    const of = (y: number) => periods.find((x) => x.fiscalPeriod === `CY${y}`);
    const [latest, prior] = [of(year), of(year - 1)];
    const shares = latest?.lines.diluted_shares;
    if (!exchange || !latest || !shares?.greaterThan(0) || !latest.lines.net_income) continue;
    const marketValue = shares.times(p.close);
    if (marketValue.lessThan(SMALLEST_MARKET_VALUE)) continue;

    const { net_income: income, operating_income: operating } = latest.lines;
    const taxed = operating?.times(toDecimal(1).minus(TAX));
    const timesProfit = times(marketValue, taxed?.lessThan(income) ? taxed : income);
    const sharePayIn = (y: number) => at("share_pay", EXTRA.share_pay[0], `CY${y}`)?.value ?? null;
    const spare = (y: number) => {
      const lines = of(y)?.lines;
      return (lines && freeCashFlow(lines)?.minus(sharePayIn(y) ?? 0)) ?? null;
    };
    const years = [spare(year - 2), spare(year - 1), spare(year)];
    const timesCash = times(marketValue, years[2]!);
    if (!timesProfit || !timesCash || (timesProfit.greaterThan(most) && timesCash.greaterThan(most))) continue;
    const equity = latest.lines.shareholders_equity;
    if (timesProfit.lessThan(LEAST_TIMES) || timesCash.lessThan(LEAST_TIMES) || (equity && marketValue.lessThan(equity.times(LEAST_TO_EQUITY)))) {
      doubtfulShareCount++;
      continue;
    }

    // Balances must belong to the year end, as in the company search.
    const largest = (metric: "cash_with_restricted" | "short_investments" | "debt_due" | "operating_leases") =>
      EXTRA[metric]
        .map((tag) => at(metric, tag, `CY${year}Q4I`))
        .filter((f) => f && Math.abs(Date.parse(f.periodEnd) - Date.parse(latest.periodEnd)) <= BALANCE_TOLERANCE_DAYS * 86_400_000)
        .map((f) => f!.value)
        .reduce<Decimal | null>((a, b) => (a?.greaterThan(b) ? a : b), null);
    const held = latest.lines.cash ?? largest("cash_with_restricted");
    if (!held) {
      noBalance++;
      continue;
    }
    const cash = held.plus(largest("short_investments") ?? 0);
    const dueSoon = largest("debt_due");
    // The tag LongTermDebt holds the part due within a year already.
    const longTerm = latest.lines.long_term_debt;
    const wholeDebt = longTerm && at("long_term_debt", "LongTermDebt", `CY${year}Q4I`)?.value.equals(longTerm);
    const loans = (longTerm ?? toDecimal(0)).plus(wholeDebt ? 0 : (dueSoon ?? 0)).plus(latest.lines.finance_leases ?? 0);
    if (loans.greaterThan(cash)) continue;

    const average = years.every((y) => y !== null) ? years.reduce<Decimal>((a, b) => a.plus(b!), toDecimal(0)).dividedBy(3) : null;
    const timesCashThreeYears = times(marketValue, average);
    const quarterTag = totalRevenueTag((tag) => (at("revenue", tag, quarterBefore) ? at("revenue", tag, quarterNow)?.value : undefined));
    const { total_assets: assets, total_liabilities: owed } = latest.lines;
    companies.push({
      // Cheap on one good year ranks behind cheap on three; without three years, only the latest is known.
      rank: timesCashThreeYears?.greaterThan(timesCash) || (average && !timesCashThreeYears) ? (timesCashThreeYears ?? toDecimal(1_000_000)) : timesCash,
      company: {
        security: `${exchange}:${orionTicker(p.ticker)}`,
        name: p.name,
        close: p.close,
        closeOn: p.closeOn,
        yearEnd: latest.periodEnd,
        marketValue,
        timesProfit,
        timesCash,
        timesCashThreeYears,
        sharePay: sharePayIn(year),
        cash,
        cashWithRestricted: !latest.lines.cash,
        loans,
        operatingLeases: largest("operating_leases"),
        salesGrowth: change(prior?.lines.revenue, latest.lines.revenue),
        quarterSalesGrowth: quarterTag ? change(at("revenue", quarterTag, quarterBefore)?.value, at("revenue", quarterTag, quarterNow)?.value) : null,
        sharesChange: change(prior?.lines.diluted_shares, shares),
        financialOrProperty: FINANCIAL.test(p.name) || Boolean(assets?.greaterThan(0) && owed?.greaterThan(assets.times(BANK_LIKE_LIABILITIES))),
        maybeForeign: FOREIGN.test(p.name),
      },
    });
  }
  return { companies: companies.sort((a, b) => a.rank.comparedTo(b.rank)).map((c) => c.company), noBalance, doubtfulShareCount };
}
