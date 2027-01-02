import { addDays, daysBetween, type Decimal, type PlainDate } from "@/core/finance";
import { fetchSecFilings, fetchSecInstance, fetchSecTrailing, ProviderError, type SecTrailing, type SecYear } from "@/core/marketdata";
import { capitalFigures, coverCount, laterFilings, sharesBeyondCover, SHOWN, type CapitalLine, type CoverCount, type LaterFiling } from "./capital-check";
import { readEachUsCompany, type SecCompanies, type SecReading, type SecReadingOptions } from "./sec-reading";

/** One line a US company for a first screen of many (D-178): share count, cash, debts, twelve months and five years of profit, each with its filing date. Read from SEC when asked, never stored. */

const PAST_DAYS = 480;
const OLD_REPORT_DAYS = 140;
/** A foreign company's figures are at SEC once a year. */
const OLD_YEAR_DAYS = 490;
const FOREIGN = /^(20|40)-F/;
const MOST_LOANS = 8;
const REPORT = /^(10-Q|10-K|10-KT|20-F|40-F)$/;
const YEARS = 5;
const MOST_LATER = 6;
/** A count that moved this much in a year is more often a split than shares sold or bought back. */
const SPLIT_TIMES = "1.5";
/** More interest than this share of the debt means some debt is probably not in the figure. */
const MOST_INTEREST = "0.15";

export interface FactSheet {
  readonly security: string;
  readonly newest: { readonly form: string; readonly filedOn: PlainDate; readonly url: string; readonly balanceDay: PlainDate };
  readonly old: boolean;
  /** SEC's figures do not hold the newest report yet, so they are of the one before. */
  readonly figuresBehind: boolean;
  readonly cover: CoverCount | null;
  readonly facts: SecTrailing;
  /** The loans as the report itself names them, read only when the debt above is in doubt. They can hold each other. */
  readonly loans: readonly CapitalLine[];
  readonly later: readonly LaterFiling[];
}
export type FactSheetResult = FactSheet | { readonly security: string; readonly problem: string };

export async function loadFactSheets(companies: SecCompanies, securities: readonly string[], today: PlainDate, options: SecReadingOptions): Promise<FactSheetResult[]> {
  return readEachUsCompany(companies, securities, options, (security, cik, reading) => read(security, cik, reading, today));
}

async function read(security: string, cik: string, { sec, paced, optional }: SecReading, today: PlainDate): Promise<FactSheetResult> {
  const filings = (await paced(() => fetchSecFilings(sec, cik, addDays(today, -PAST_DAYS)))).data;
  const report = filings.find((f) => REPORT.test(f.form) && f.reportDate !== null);
  if (!report) return { security, problem: "No annual or quarterly report in the last 16 months." };
  let facts: SecTrailing | null;
  try {
    facts = await paced(() => fetchSecTrailing(sec, cik));
  } catch (error) {
    if (!(error instanceof ProviderError) || error.kind !== "not_found") throw error;
    return { security, problem: "SEC has no figures for this company yet, as for one that has just listed. Use check_share_count_and_debt." };
  }
  if (!facts) return { security, problem: "SEC has no balance sheet of this company in figures. Use check_share_count_and_debt." };
  const known = facts.cover?.accession === report.accessionNumber ? facts.cover : null;
  // The company facts leave out counts given by share class, so those are read from the report itself.
  const doubt = debtDoubt(facts);
  const instance = known && !doubt ? null : await optional(() => fetchSecInstance(sec, report.url));
  const cover = known ? { on: known.on, total: known.shares, classes: [] } : instance ? coverCount(instance) : null;
  const figuresBehind = facts.balanceDay < addDays(report.reportDate!, -8);
  return {
    security,
    newest: { form: report.form, filedOn: report.filingDate, url: report.url, balanceDay: report.reportDate! },
    old: addDays(report.reportDate!, FOREIGN.test(report.form) ? OLD_YEAR_DAYS : OLD_REPORT_DAYS) < today,
    figuresBehind,
    cover,
    facts,
    loans: doubt && instance ? capitalFigures(instance, report.reportDate!).groups.loans : [],
    later: laterFilings(filings, report.reportDate!, report.accessionNumber).filter((f) => !f.about.includes(SHOWN) && !/^6-K/.test(f.filing.form)),
  };
}

export interface DebtFigure {
  readonly debt: Decimal;
  /** Only one of the parts due within a year and later was found. */
  readonly partly: boolean;
}

/** Loans of every length, without finance leases unless the company gives them together. */
export function debtOf(lines: SecYear["lines"], shortLoans: Decimal | null = null): DebtFigure | null {
  const [current, later] = [lines.get("current_debt")?.value, lines.get("long_term_debt")?.value];
  const soon = current ?? shortLoans;
  if (!soon && !later) return null;
  return { debt: soon && later ? soon.plus(later) : (soon ?? later)!, partly: !current || !later };
}

/** Why the debt figure may not be all there is; null when nothing points to that. */
function debtDoubt(facts: SecTrailing): "notFound" | "partly" | "interest" | "international" | null {
  // A bank lends what it borrows, so its debt says little.
  if (facts.deposits) return null;
  const debt = debtOf(facts.lines, facts.shortLoans);
  if (!debt) return "notFound";
  const interest = facts.from && facts.interestIs !== "allFinanceCosts" ? facts.lines.get("interest_expense")?.value.abs() : undefined;
  if (interest?.greaterThan(debt.debt.times(MOST_INTEREST))) return "interest";
  if (debt.partly) return "partly";
  // Bonds often stand beside the bank loans there, under a tag of their own.
  return facts.international ? "international" : null;
}

/** Whether debt is probably missing from the figures: it pays more interest than the debt found explains, or interest on none. */
export function debtMayBeMissing(facts: SecTrailing): boolean {
  const doubt = debtDoubt(facts);
  const pays = facts.from !== null && facts.interestIs !== "allFinanceCosts" && facts.lines.get("interest_expense")?.value.abs().greaterThan(0);
  return doubt === "interest" || (doubt === "notFound" && Boolean(pays));
}

/** What buying and building cost over the period, and the cash left after it; null when a part is not given. */
export function freeCashOf(lines: SecYear["lines"]): Decimal | null {
  const cash = lines.get("operating_cash_flow")?.value;
  const spent = sum(lines.get("capital_expenditure")?.value, lines.get("other_capital_expenditure")?.value);
  return cash && spent ? cash.minus(spent) : null;
}

const INTEREST_IS = { paid: "paid in cash, not the expense", net: "after interest earned", allFinanceCosts: "all finance costs, which can hold losses on currencies and on its own notes" } as const;
const millions = (v: Decimal | null | undefined, places = 1) => (v ? v.dividedBy(1_000_000).toFixed(places) : null);
const sum = (...values: (Decimal | undefined)[]) => values.reduce<Decimal | undefined>((a, v) => (a && v ? a.plus(v) : (a ?? v)), undefined);

/** Without such a write-down the profit would be above sales: it was of a business since sold, and is not in this profit. */
function writeDowns(lines: SecYear["lines"], all: readonly Decimal[]): { writeDowns?: string | null; writeDownsOutsideProfit?: string | null } {
  const [written, sales] = [lines.get("impairment")?.value, lines.get("revenue")?.value];
  const profit = (lines.get("operating_income") ?? lines.get("pretax_income"))?.value;
  if (!written) return {};
  const fits = (v: Decimal) => !sales || !profit?.plus(v).greaterThan(sales);
  if (fits(written)) return { writeDowns: millions(written) };
  const within = all.find(fits);
  return { ...(within ? { writeDowns: millions(within) } : {}), writeDownsOutsideProfit: millions(written) };
}

/** The sheet as Claude reads it, in millions of the company's currency. Null is not found, never zero. */
export function factSheetView(sheet: FactSheet) {
  const { facts, cover, newest } = sheet;
  const at = (code: string) => facts.lines.get(code)?.value;
  const found = facts.deposits ? null : debtOf(facts.lines, facts.shortLoans);
  const doubt = debtDoubt(facts);
  // One part that cannot explain the interest is not the debt: a number there would be taken for all of it.
  const onlyPart = doubt === "interest" && found?.partly ? found.debt : null;
  const debt = onlyPart ? null : found;
  const year = facts.deposits || debt || !facts.years[0] || !debtOf(facts.years[0].lines) ? null : facts.years[0];
  const cash = at("operating_cash_flow");
  const spent = sum(at("capital_expenditure"), at("other_capital_expenditure"));
  const free = millions(freeCashOf(facts.lines));
  const interest = at("interest_expense")?.abs();
  const beyond = sheet.figuresBehind ? null : sharesBeyondCover(cover, facts.averageBasic);
  // A company that gives its count by class has only old counts there, from before it did.
  const before = cover && cover.classes.length === 0 && facts.coverYearBefore && Math.abs(daysBetween(facts.coverYearBefore.on, cover.on) - 365) <= 45 ? facts.coverYearBefore : null;
  const times = before && cover!.total.dividedBy(before.shares);
  const isForeign = FOREIGN.test(newest.form);
  const profit = (lines: SecYear["lines"]) => {
    const operating = lines.get("operating_income")?.value;
    return operating ? { operatingProfit: millions(operating) } : { operatingProfit: null, profitBeforeTax: millions(lines.get("pretax_income")?.value) };
  };
  return {
    security: sheet.security,
    newestReport: `${newest.form} to ${newest.balanceDay}, filed ${newest.filedOn}${sheet.old ? " (old)" : ""}, ${newest.url}`,
    ...(facts.currency === "USD" ? {} : { currency: facts.currency }),
    ...(facts.international ? { internationalRules: true } : {}),
    ...(sheet.figuresBehind ? { figuresBehind: `SEC's figures still end at ${facts.balanceDay}; only the share count is from the newest report.` } : {}),
    shares: cover
      ? {
          millions: millions(cover.total, 3),
          on: cover.on,
          ...(cover.classes.length > 0 ? { byClass: cover.classes.map((c) => `${c.name}: ${millions(c.shares, 3)}`) } : {}),
          ...(before ? { yearBefore: `${millions(before.shares, 3)} on ${before.on}` } : {}),
          ...(times && (times.greaterThan(SPLIT_TIMES) || times.times(SPLIT_TIMES).lessThan(1)) ? { maybeSplit: true } : {}),
          ...(beyond ? { averageAboveCover: millions(beyond, 3) } : {}),
          ...(isForeign ? { ordinaryShares: true } : {}),
        }
      : null,
    balance: {
      on: facts.balanceDay,
      filed: facts.report.filedOn,
      cash: millions(at("cash")),
      shortTermInvestments: millions(at("short_term_investments")),
      debt: millions(debt?.debt),
      ...(onlyPart ? { partOfDebtFound: millions(onlyPart) } : {}),
      ...(facts.deposits ? { bank: true, deposits: millions(facts.deposits) } : {}),
      ...(debt?.partly ? { debtPartlyFound: true } : {}),
      ...(year ? { debtAtYearEnd: `${millions(debtOf(year.lines)!.debt)} on ${year.end}` } : {}),
      ...(facts.debtHoldsLeases ? { debtHoldsFinanceLeases: true } : {}),
      ...(debtMayBeMissing(facts) ? { debtMayBeMissing: true } : {}),
      ...(sheet.loans.length > 0 ? { loansInTheReport: sheet.loans.slice(0, MOST_LOANS).map((l) => `${l.what}${l.of ? ` (${l.of})` : ""}: ${millions(l.value)}${l.unit === facts.currency ? "" : ` ${l.unit}`}`) } : {}),
      ...(facts.international ? {} : { financeLeases: millions(at("finance_leases")) }),
      ...(facts.international ? { leases: millions(facts.operatingLeases) } : { operatingLeases: millions(facts.operatingLeases) }),
      outsideOwnersAndPreferred: millions(facts.otherClaims),
    },
    lastTwelveMonths: facts.from
      ? {
          from: facts.from,
          to: facts.balanceDay,
          filed: facts.report.filedOn,
          sales: millions(at("revenue")),
          ...profit(facts.lines),
          depreciation: millions(at("depreciation_amortization")),
          ...writeDowns(facts.lines, []),
          interest: millions(interest),
          ...(facts.interestIs ? { interestIs: INTEREST_IS[facts.interestIs] } : {}),
          cashFromOperations: millions(cash),
          capitalSpending: millions(spent),
          ...(facts.propertyTrust ? { propertyBought: millions(facts.propertyTrust.bought), freeCashFlowBeforePropertyBought: free } : { freeCashFlow: facts.deposits ? null : free }),
          sharePay: millions(facts.sharePay),
          ...(facts.restated ? { restated: true } : {}),
        }
      : null,
    years: facts.years.slice(0, YEARS).map((y) => ({ to: y.end, filed: y.filedOn, sales: millions(y.lines.get("revenue")?.value), ...profit(y.lines), ...writeDowns(y.lines, y.writeDowns) })),
    filedSince: sheet.later.slice(0, MOST_LATER).map(({ filing, about }) => `${filing.filingDate} ${filing.form}: ${about.join(", ")}`),
    ...(sheet.later.length > MOST_LATER ? { moreFiledSince: sheet.later.length - MOST_LATER } : {}),
  };
}
