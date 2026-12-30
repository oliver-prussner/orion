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
/** Loans under any tag, for the newest quarter: a company files its credit line, or all its loans, under one of these. The largest is used. */
const QUARTER_LOANS = ["LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations", "LongTermDebt", "LongTermLineOfCredit", "LineOfCredit"] as const;
const CASH_TAGS = ["CashAndCashEquivalentsAtCarryingValue"] as const;
const CASH_FLOW_TAGS = {
  operating_cash_flow: ["NetCashProvidedByUsedInOperatingActivities"],
  capital_expenditure: ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"],
} as const;

export interface CheapListRequest {
  readonly metric: string;
  readonly concept: string;
  readonly unit: "USD" | "shares";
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

const DILUTED = "WeightedAverageNumberOfDilutedSharesOutstanding";

/** SEC frames the list needs that the company search does not read. */
export function cheapListRequests(today: PlainDate): CheapListRequest[] {
  const year = latestCompleteYear(today);
  const want = (metric: string, concepts: readonly string[], periods: readonly string[]): CheapListRequest[] => periods.flatMap((period) => concepts.map((concept) => ({ metric, concept, unit: "USD", period })));
  const balance = [`CY${year}Q4I`];
  const newest = [`${quarterPeriods(today)[1]}I`];
  return [
    ...want("share_pay", EXTRA.share_pay, [year - 2, year - 1, year].map((y) => `CY${y}`)),
    ...want("cash_with_restricted", EXTRA.cash_with_restricted, balance),
    ...want("short_investments", EXTRA.short_investments, balance),
    ...want("debt_due", EXTRA.debt_due, balance),
    ...want("operating_leases", EXTRA.operating_leases, balance),
    ...want("operating_cash_flow", CASH_FLOW_TAGS.operating_cash_flow, [`CY${year - 2}`]),
    ...want("capital_expenditure", CASH_FLOW_TAGS.capital_expenditure, [`CY${year - 2}`]),
    ...want("revenue", SEC_REVENUE_TAGS, quarterPeriods(today)),
    // What is left of the cash, what is owed and how many shares there are now (D-159).
    ...want("cash", CASH_TAGS, newest),
    ...want("cash_with_restricted", EXTRA.cash_with_restricted, newest),
    ...want("short_investments", EXTRA.short_investments, newest),
    ...want("long_term_debt", QUARTER_LOANS, newest),
    ...want("debt_due", EXTRA.debt_due, newest),
    { metric: "diluted_shares", concept: DILUTED, unit: "shares", period: quarterPeriods(today)[1] },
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
  /** The day of the cash and loans: the newest quarter, or the year end when that is all Orion has. */
  readonly balanceOn: PlainDate;
  /** The part of the business the listed shares own, when others hold more than a twentieth, such as founders with a second kind of share. Profit and spare cash count only this part. */
  readonly ownersShare: Decimal | null;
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
/** A quarter's share count this many times the year's, or the reverse, is a count filed in thousands, not a split. */
const MOST_SPLIT = 50;
const ALL_THEIRS = "0.95";
export const SMALLEST_MARKET_VALUE = "30000000";

const times = (value: Decimal, yearly: Decimal | null) => (yearly?.greaterThan(0) ? value.dividedBy(yearly) : null);
const change = (from: Decimal | undefined, to: Decimal | undefined) => (from?.greaterThan(0) && to ? to.dividedBy(from).minus(1) : null);

/** The figures `mayBeCheap` needs, of `headlinePeriods`. */
export const HEADLINE_METRICS = ["net_income", "operating_cash_flow", "diluted_shares"] as const;
export const headlinePeriods = (today: PlainDate) => [`CY${latestCompleteYear(today)}`, quarterPeriods(today)[1]];

/**
 * Companies worth reading every figure of: a profit and cash from operations,
 * and one of them large enough against the price before anything is taken off.
 * Never leaves out one that `cheapList` would keep.
 */
export function mayBeCheap(priced: readonly PricedCompany[], headline: readonly UniverseFigure[], today: PlainDate, most: Decimal): { checked: number; companies: PricedCompany[] } {
  const period = `CY${latestCompleteYear(today)}`;
  const byCik = new Map<string, UniverseFigure[]>();
  for (const f of headline) {
    if (f.period !== period && f.metric !== "diluted_shares") continue;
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
    const yearly = latest?.lines.diluted_shares;
    const quarterly = at("diluted_shares", DILUTED, quarterNow);
    // The newest count knows of a share split, buybacks and new shares since the year end.
    const newer = quarterly && latest && quarterly.periodEnd > latest.periodEnd && yearly?.greaterThan(0) && quarterly.value.lessThan(yearly.times(MOST_SPLIT)) && quarterly.value.times(MOST_SPLIT).greaterThan(yearly);
    const shares = newer ? quarterly.value : yearly;
    if (!exchange || !latest || !shares?.greaterThan(0) || !latest.lines.net_income) continue;
    const marketValue = shares.times(p.close);
    if (marketValue.lessThan(SMALLEST_MARKET_VALUE)) continue;

    const { net_income: income, operating_income: operating } = latest.lines;
    // Founders or partners can own part of the business beside the listed shares: then only the listed part counts.
    const whole = at("net_income", "ProfitLoss", `CY${year}`)?.value;
    const parentEquity = at("shareholders_equity", "StockholdersEquity", `CY${year}Q4I`)?.value;
    const allEquity = at("shareholders_equity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", `CY${year}Q4I`)?.value;
    const splitProfit = income.greaterThan(0) && whole?.greaterThan(income);
    const part = splitProfit ? income.dividedBy(whole!) : parentEquity?.greaterThan(0) && allEquity?.greaterThan(parentEquity) ? parentEquity.dividedBy(allEquity) : toDecimal(1);
    const listedPart = part.lessThan(ALL_THEIRS) ? part : toDecimal(1);
    const profit = splitProfit ? income : income.times(listedPart);
    const taxed = operating?.times(toDecimal(1).minus(TAX)).times(listedPart);
    const timesProfit = times(marketValue, taxed?.lessThan(profit) ? taxed : profit);
    const sharePayIn = (y: number) => at("share_pay", EXTRA.share_pay[0], `CY${y}`)?.value ?? null;
    const spare = (y: number) => {
      const lines = of(y)?.lines;
      return (lines && freeCashFlow(lines)?.minus(sharePayIn(y) ?? 0).times(listedPart)) ?? null;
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
    // Cash can be spent and loans taken after the year end, so the newest quarter counts when it states its cash (D-159).
    const recent = (metric: string, tags: readonly string[]) =>
      tags
        .map((tag) => at(metric, tag, `${quarterNow}I`))
        .filter((f) => f !== undefined && f.periodEnd > latest.periodEnd)
        .reduce<UniverseFigure | null>((a, b) => (a?.value.greaterThan(b!.value) ? a : b!), null);
    const plainCashNow = recent("cash", CASH_TAGS);
    const cashNow = plainCashNow ?? recent("cash_with_restricted", EXTRA.cash_with_restricted);
    const held = cashNow?.value ?? latest.lines.cash ?? largest("cash_with_restricted");
    if (!held) {
      noBalance++;
      continue;
    }
    const cash = held.plus((cashNow ? recent("short_investments", EXTRA.short_investments)?.value : largest("short_investments")) ?? 0);
    // A loan the quarter does not mention is taken to be still owed.
    const loansNow = cashNow && recent("long_term_debt", QUARTER_LOANS);
    const dueSoon = (cashNow && recent("debt_due", EXTRA.debt_due)?.value) ?? largest("debt_due");
    // The tag LongTermDebt holds the part due within a year already.
    const longTerm = loansNow?.value ?? latest.lines.long_term_debt;
    const wholeDebt = longTerm && at("long_term_debt", "LongTermDebt", loansNow ? `${quarterNow}I` : `CY${year}Q4I`)?.value.equals(longTerm);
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
        balanceOn: cashNow?.periodEnd ?? latest.periodEnd,
        ownersShare: listedPart.lessThan(1) ? listedPart : null,
        marketValue,
        timesProfit,
        timesCash,
        timesCashThreeYears,
        sharePay: sharePayIn(year),
        cash,
        cashWithRestricted: cashNow ? !plainCashNow : !latest.lines.cash,
        loans,
        operatingLeases: largest("operating_leases"),
        salesGrowth: change(prior?.lines.revenue, latest.lines.revenue),
        quarterSalesGrowth: quarterTag ? change(at("revenue", quarterTag, quarterBefore)?.value, at("revenue", quarterTag, quarterNow)?.value) : null,
        sharesChange: change(prior?.lines.diluted_shares, yearly),
        financialOrProperty: FINANCIAL.test(p.name) || Boolean(assets?.greaterThan(0) && owed?.greaterThan(assets.times(BANK_LIKE_LIABILITIES))),
        maybeForeign: FOREIGN.test(p.name),
      },
    });
  }
  return { companies: companies.sort((a, b) => a.rank.comparedTo(b.rank)).map((c) => c.company), noBalance, doubtfulShareCount };
}
