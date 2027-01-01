import { addDays, type Decimal, type PlainDate } from "@/core/finance";
import { fetchSecFilings, fetchSecInstance, fetchSecTrailing, ProviderError, type SecTrailing, type SecYear } from "@/core/marketdata";
import { coverCount, laterFilings, sharesBeyondCover, SHOWN, type CoverCount, type LaterFiling } from "./capital-check";
import { readEachUsCompany, type SecCompanies, type SecReading, type SecReadingOptions } from "./sec-reading";

/** One line a US company for a first screen of many (D-178): share count, cash, debts, twelve months and five years of profit, each with its filing date. Read from SEC when asked, never stored. */

const PAST_DAYS = 480;
const OLD_REPORT_DAYS = 140;
const REPORT = /^(10-Q|10-K|10-KT|20-F|40-F)$/;
const YEARS = 5;
const MOST_LATER = 6;
/** More interest than this share of the debt means some debt is probably not in the figure. */
/** A count that moved this much in a year is more often a split than shares sold or bought back. */
const SPLIT_TIMES = "1.5";
const MOST_INTEREST = "0.15";

export interface FactSheet {
  readonly security: string;
  readonly newest: { readonly form: string; readonly filedOn: PlainDate; readonly url: string; readonly balanceDay: PlainDate };
  readonly old: boolean;
  /** SEC's figures do not hold the newest report yet, so they are of the one before. */
  readonly figuresBehind: boolean;
  readonly cover: CoverCount | null;
  readonly facts: SecTrailing;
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
  if (!facts) return { security, problem: "It does not report in US dollars under US rules. Use check_share_count_and_debt." };
  const known = facts.cover?.accession === report.accessionNumber ? facts.cover : null;
  // The company facts leave out counts given by share class, so those are read from the report itself.
  const instance = known ? null : await optional(() => fetchSecInstance(sec, report.url));
  const cover = known ? { on: known.on, total: known.shares, classes: [] } : instance ? coverCount(instance) : null;
  return {
    security,
    newest: { form: report.form, filedOn: report.filingDate, url: report.url, balanceDay: report.reportDate! },
    old: addDays(report.reportDate!, OLD_REPORT_DAYS) < today,
    figuresBehind: facts.balanceDay < addDays(report.reportDate!, -8),
    cover,
    facts,
    later: laterFilings(filings, report.reportDate!, report.accessionNumber).filter((f) => !f.about.includes(SHOWN) && !/^6-K/.test(f.filing.form)),
  };
}

export interface DebtFigure {
  readonly debt: Decimal;
  /** Only one of the parts due within a year and later was found. */
  readonly partly: boolean;
}

/** Loans of every length, without finance leases unless the company gives them together. */
export function debtOf(lines: SecYear["lines"]): DebtFigure | null {
  const [soon, later] = [lines.get("current_debt")?.value, lines.get("long_term_debt")?.value];
  if (!soon && !later) return null;
  return { debt: soon && later ? soon.plus(later) : (soon ?? later)!, partly: !soon || !later };
}

const millions = (v: Decimal | null | undefined, places = 1) => (v ? v.dividedBy(1_000_000).toFixed(places) : null);
const sum = (...values: (Decimal | undefined)[]) => values.reduce<Decimal | undefined>((a, v) => (a && v ? a.plus(v) : (a ?? v)), undefined);

/** The sheet as Claude reads it, in US$ millions. Null is not found, never zero. */
export function factSheetView(sheet: FactSheet) {
  const { facts, cover, newest } = sheet;
  const at = (code: string) => facts.lines.get(code)?.value;
  const debt = debtOf(facts.lines);
  const year = debt || !facts.years[0] || !debtOf(facts.years[0].lines) ? null : facts.years[0];
  const cash = at("operating_cash_flow");
  const spent = sum(at("capital_expenditure"), at("other_capital_expenditure"));
  const interest = at("interest_expense")?.abs();
  const beyond = sheet.figuresBehind ? null : sharesBeyondCover(cover, facts.averageBasic);
  const before = cover && cover.classes.length === 0 ? facts.coverYearBefore : null;
  const times = before && cover!.total.dividedBy(before.shares);
  const isForeign = /^(20|40)-F/.test(newest.form);
  const profit = (lines: SecYear["lines"]) => {
    const operating = lines.get("operating_income")?.value;
    return operating ? { operatingProfit: millions(operating) } : { operatingProfit: null, profitBeforeTax: millions(lines.get("pretax_income")?.value) };
  };
  return {
    security: sheet.security,
    newestReport: `${newest.form} to ${newest.balanceDay}, filed ${newest.filedOn}${sheet.old ? " (old)" : ""}, ${newest.url}`,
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
      ...(debt?.partly ? { debtPartlyFound: true } : {}),
      ...(year ? { debtAtYearEnd: `${millions(debtOf(year.lines)!.debt)} on ${year.end}` } : {}),
      ...(facts.debtHoldsLeases ? { debtHoldsFinanceLeases: true } : {}),
      ...(facts.from && interest && interest.greaterThan((debt?.debt.times(MOST_INTEREST)) ?? 0) ? { debtMayBeMissing: true } : {}),
      financeLeases: millions(at("finance_leases")),
      operatingLeases: millions(facts.operatingLeases),
      outsideOwnersAndPreferred: millions(at("other_equity_claims")),
    },
    lastTwelveMonths: facts.from
      ? {
          from: facts.from,
          to: facts.balanceDay,
          filed: facts.report.filedOn,
          sales: millions(at("revenue")),
          ...profit(facts.lines),
          depreciation: millions(at("depreciation_amortization")),
          ...(at("impairment") ? { writeDowns: millions(at("impairment")) } : {}),
          interest: millions(interest),
          cashFromOperations: millions(cash),
          capitalSpending: millions(spent),
          freeCashFlow: cash && spent ? millions(cash.minus(spent)) : null,
          sharePay: millions(facts.sharePay),
          ...(facts.restated ? { restated: true } : {}),
        }
      : null,
    years: facts.years.slice(0, YEARS).map((y) => ({ to: y.end, filed: y.filedOn, sales: millions(y.lines.get("revenue")?.value), ...profit(y.lines), ...(y.lines.has("impairment") ? { writeDowns: millions(y.lines.get("impairment")!.value) } : {}) })),
    filedSince: sheet.later.slice(0, MOST_LATER).map(({ filing, about }) => `${filing.filingDate} ${filing.form}: ${about.join(", ")}`),
    ...(sheet.later.length > MOST_LATER ? { moreFiledSince: sheet.later.length - MOST_LATER } : {}),
  };
}
