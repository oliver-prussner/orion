import { z } from "zod";
import { addDays, daysBetween, plainDate, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import { ProviderError } from "../errors";
import { fetchProviderText } from "../http";
import type { StatementLineItem } from "../types";
import { IMPAIRMENT_TAGS, INTEREST_PAID_LABEL, paddedCik, parseSecCompanyFacts, SEC_LINES, SEC_PROVIDER_ID, untaggedClaims, type SecEdgarProviderOptions } from "./sec-edgar";

/**
 * A US company's last twelve months and newest balance sheet from SEC's company
 * facts (D-178). The twelve months are put together tag by tag (last full year,
 * plus this year so far, less the same months a year before) and then read by
 * the same rules as a full year (`parseSecCompanyFacts`), so one line means the
 * same in both. Nothing is stored.
 */

const fact = z.object({ start: z.string().optional(), end: z.string(), val: z.number(), accn: z.string(), fy: z.number().nullish(), fp: z.string().nullish(), form: z.string(), filed: z.string() });
type Fact = z.infer<typeof fact>;
type Flow = Fact & { start: string };
const tags = z.record(z.string(), z.object({ units: z.record(z.string(), z.array(fact)) }));
const shape = z.object({ cik: z.union([z.number(), z.string()]), entityName: z.string(), facts: z.object({ "us-gaap": tags.optional(), "ifrs-full": tags.optional(), dei: tags.optional() }) });

type Tags = z.infer<typeof tags>;

/**
 * International tags by the US tag that means the same, the best first. A
 * foreign company's accounts are read as if they were in US tags, in its own
 * currency. Leases are all of one kind there.
 */
const AS_US_TAG: Readonly<Record<string, readonly string[]>> = {
  Revenues: ["Revenue", "RevenueFromContractsWithCustomers"],
  OperatingIncomeLoss: ["ProfitLossFromOperatingActivities"],
  IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest: ["ProfitLossBeforeTax"],
  ProfitLoss: ["ProfitLoss"],
  InterestExpense: ["InterestExpense", "FinanceCosts"],
  Assets: ["Assets"],
  AssetsCurrent: ["CurrentAssets"],
  Liabilities: ["Liabilities"],
  LiabilitiesCurrent: ["CurrentLiabilities"],
  StockholdersEquity: ["EquityAttributableToOwnersOfParent"],
  MinorityInterest: ["NoncontrollingInterests"],
  CashAndCashEquivalentsAtCarryingValue: ["CashAndCashEquivalents"],
  DebtCurrent: ["CurrentBorrowingsAndCurrentPortionOfNoncurrentBorrowings", "ShorttermBorrowings"],
  LongTermDebtNoncurrent: ["LongtermBorrowings", "NoncurrentPortionOfNoncurrentBorrowings"],
  LongTermDebt: ["Borrowings"],
  OperatingLeaseLiabilityCurrent: ["CurrentLeaseLiabilities"],
  OperatingLeaseLiabilityNoncurrent: ["NoncurrentLeaseLiabilities"],
  OperatingLeaseLiability: ["LeaseLiabilities"],
  NetCashProvidedByUsedInOperatingActivities: ["CashFlowsFromUsedInOperatingActivities"],
  PaymentsToAcquirePropertyPlantAndEquipment: ["PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities"],
  PaymentsToAcquireIntangibleAssets: ["PurchaseOfIntangibleAssetsClassifiedAsInvestingActivities"],
  DepreciationDepletionAndAmortization: ["AdjustmentsForDepreciationAndAmortisationExpense", "DepreciationAndAmortisationExpense"],
  Depreciation: ["AdjustmentsForDepreciationExpense", "DepreciationExpense"],
  AmortizationOfIntangibleAssets: ["AdjustmentsForAmortisationExpense", "AmortisationExpense"],
  ShortTermInvestments: ["CurrentInvestments"],
  ShareBasedCompensation: ["AdjustmentsForSharebasedPayments"],
};

/** The currency most of the total assets are given in; some repeat a year in dollars for their readers. */
function currencyOf(assets: Tags[string] | undefined): string | null {
  const units = Object.entries(assets?.units ?? {}).filter(([unit, facts]) => /^[A-Z]{3}$/.test(unit) && facts.length > 0);
  const newest = (facts: readonly Fact[]) => facts.reduce((a, f) => (f.end > a ? f.end : a), "");
  return units.sort(([, a], [, b]) => newest(b).localeCompare(newest(a)) || b.length - a.length)[0]?.[0] ?? null;
}

/** The figures in one currency under US tags, written as dollars for the shared parser. */
function inUsTags(us: Tags | undefined, foreign: Tags | undefined): { currency: string; international: boolean; gaap: Tags } | null {
  const [own, abroad] = [currencyOf(us?.Assets), currencyOf(foreign?.Assets)];
  if (own) return { currency: own, international: false, gaap: own === "USD" ? us! : Object.fromEntries(Object.entries(us!).map(([tag, { units }]) => [tag, { units: { ...units, USD: units[own] ?? [] } }])) };
  if (!abroad) return null;
  const gaap: Tags = {};
  for (const [tag, same] of Object.entries(AS_US_TAG)) {
    const facts = same.map((t) => foreign?.[t]?.units[abroad] ?? []).filter((list) => list.length > 0);
    // Each period from the best tag that has it: a company can change its tag from one year to the next.
    const seen = new Set<string>();
    const kept = facts.flatMap((list) => {
      const fresh = list.filter((f) => !seen.has(`${f.start}|${f.end}`));
      for (const f of fresh) seen.add(`${f.start}|${f.end}`);
      return fresh;
    });
    if (kept.length > 0) gaap[tag] = { units: { USD: kept } };
  }
  return { currency: abroad, international: true, gaap };
}

/** Lines whose tag some companies change between the year's report and the next quarter's. */
const CHANGING_LINES: ReadonlySet<string> = new Set(["revenue", "pretax_income", "interest_expense", "depreciation_amortization", "capital_expenditure"]);
/** Interest less the interest earned, read only when nothing else is given. Negative when more is paid. */
const NET_INTEREST_TAGS = ["InterestIncomeExpenseNonoperatingNet", "InterestIncomeExpenseNet", "InterestRevenueExpenseNet"] as const;
const WRITE_DOWN_TAGS: ReadonlySet<string> = new Set(IMPAIRMENT_TAGS);
const SHORT_LOAN_TAGS = ["ShortTermBorrowings", "CommercialPaper", "OtherShortTermBorrowings"] as const;
/** What a property trust paid for buildings, by the one tag it uses; building new ones is a line of its own. */
const PROPERTY_BOUGHT_TAGS = ["PaymentsToAcquireCommercialRealEstate", "PaymentsToAcquireRealEstateHeldForInvestment", "PaymentsToAcquireResidentialRealEstate", "PaymentsToAcquireRealEstate", "PaymentsToAcquireRealEstateAndRealEstateJointVentures"] as const;
/** From this share of all assets, customers' deposits make a bank, and rented buildings a property trust. */
const MOSTLY = "0.4";
const PRETAX_TAGS = SEC_LINES.find((l) => l.code === "pretax_income")!.concepts.flat();

const REPORT = /^(10-Q|10-K|10-KT|20-F|40-F)$/;
const ANNUAL = /^(10-K|10-KT|20-F|40-F)$/;
/** Periods that follow each other can be a few days apart in a year of whole weeks. */
const WEEK = 8;

export interface SecDatedShares {
  readonly on: PlainDate;
  readonly shares: Decimal;
  /** The report it was on the cover of. */
  readonly accession: string;
}

export interface SecYear {
  readonly end: PlainDate;
  readonly filedOn: PlainDate | null;
  readonly lines: ReadonlyMap<string, StatementLineItem>;
  /** Every amount tagged as a write-down for the year, the largest first. One can hold another, so they are not added. */
  readonly writeDowns: readonly Decimal[];
}

export interface SecTrailing {
  /** Customers' deposits, when the company is a bank; its sales are then interest earned less interest paid, plus fees. */
  readonly deposits: Decimal | null;
  /** Buildings bought and built over the twelve months, when it is a property trust; null inside when not given. */
  readonly propertyTrust: { readonly bought: Decimal | null } | null;
  readonly currency: string;
  /** Under international rules: all leases are of one kind, and stand in operatingLeases. */
  readonly international: boolean;
  readonly balanceDay: PlainDate;
  readonly report: { readonly accession: string; readonly form: string; readonly filedOn: PlainDate };
  /** The first day of the twelve months; null when there is no full year to start from. */
  readonly from: PlainDate | null;
  /** Lines over the twelve months, and balances at their end, by Orion line code. */
  readonly lines: ReadonlyMap<string, StatementLineItem>;
  /** Long-term debt is given with finance leases in it. */
  readonly debtHoldsLeases: boolean;
  /** Loans due within a year when the part of long-term debt due then is not given, so it can be short of that. */
  readonly shortLoans: Decimal | null;
  /** What the interest line holds when the company gives no interest expense; finance costs can hold losses on currencies and on its own notes. */
  readonly interestIs: "paid" | "net" | "allFinanceCosts" | null;
  /** What outside owners and preferred holders have, at book value. */
  readonly otherClaims: Decimal | null;
  readonly operatingLeases: Decimal | null;
  readonly sharePay: Decimal | null;
  /** The newest count on a cover that is for the whole company; companies with several share classes mostly have none. */
  readonly cover: SecDatedShares | null;
  /** The count about a year before `cover`, not corrected for share splits. */
  readonly coverYearBefore: SecDatedShares | null;
  /** Shares behind earnings a share in the newest quarter. */
  readonly averageBasic: Decimal | null;
  /** Full years, newest first. */
  readonly years: readonly SecYear[];
  /** Last year's months have since been restated, as after selling a business, so the twelve months mix two bases. */
  readonly restated: boolean;
}

const newestFiled = <T extends Fact>(a: T, b: T): T => (b.filed > a.filed ? b : a);
const days = (f: Flow) => daysBetween(plainDate(f.start), plainDate(f.end));
const isYear = (f: Flow) => days(f) >= 350 && days(f) <= 380;
const near = (a: string, b: string) => Math.abs(daysBetween(plainDate(a), plainDate(b))) <= WEEK;
const number = (f: Fact) => toDecimal(String(f.val));

/**
 * Some companies put profit before tax under the tag for operating profit: the
 * same amount, in any of their reports, though there is interest between them.
 */
function asPretax(lines: Map<string, StatementLineItem>, reported: readonly Decimal[]): void {
  const operating = lines.get("operating_income");
  const pretax = lines.get("pretax_income");
  const interest = lines.get("interest_expense")?.value.abs();
  if (!operating || !pretax || !interest?.greaterThan(operating.value.abs().times("0.05")) || ![pretax.value, ...reported].some((v) => v.equals(operating.value))) return;
  lines.set("pretax_income", { ...pretax, value: operating.value });
  lines.delete("operating_income");
}

/** A bank's sales are what it keeps of its interest, plus fees. Its tag for sales often holds the fees only, or all interest before what it pays. */
function bankSales(lines: Map<string, StatementLineItem>, of: (tag: string) => Decimal | undefined): void {
  const [interest, fees] = [of("InterestIncomeExpenseNet"), of("NoninterestIncome")];
  const value = of("RevenuesNetOfInterestExpense") ?? (interest && fees ? interest.plus(fees) : undefined);
  lines.delete("revenue");
  if (value) lines.set("revenue", { label: "Net interest income and fees", code: "revenue", value });
}

/** Both tags were used for one period with one amount, and never with different ones. */
function sameLine(a: readonly Flow[], b: readonly Flow[]): boolean {
  const shared = a.flatMap((f) => b.filter((g) => g.start === f.start && g.end === f.end).map((g) => number(f).minus(number(g)).abs().lessThanOrEqualTo(number(f).abs().times("0.01"))));
  return shared.length > 0 && shared.every(Boolean);
}

/** Null when the company has no balance sheet there. */
export function parseSecTrailing(body: string): SecTrailing | null {
  let parsed: z.infer<typeof shape>;
  try {
    parsed = shape.parse(JSON.parse(body));
  } catch (error) {
    throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", "company facts did not match the expected shape", { cause: error });
  }
  const read = inUsTags(parsed.facts["us-gaap"], parsed.facts["ifrs-full"]);
  if (!read) return null;
  const { currency, international, gaap } = read;
  const usd = (tag: string) => (gaap[tag]?.units.USD ?? []).filter((f) => REPORT.test(f.form));
  const assets = usd("Assets");
  const balanceDay = assets.reduce<string | null>((a, f) => (a === null || f.end > a ? f.end : a), null);
  if (!balanceDay) return null;
  const report = assets.filter((f) => f.end === balanceDay).reduce((a, b) => (b.filed < a.filed ? b : a));

  const flows = (tag: string) => usd(tag).filter((f): f is Flow => f.start !== undefined);
  const yearEnd = Object.keys(gaap)
    .flatMap((tag) => flows(tag).filter((f) => ANNUAL.test(f.form) && f.end <= balanceDay && isYear(f)))
    .reduce<string | null>((a, f) => (a === null || f.end > a ? f.end : a), null);

  let from: string | null = null;
  const restatedTags: string[] = [];
  /** The tag over the twelve months; undefined when a piece is missing. */
  const overTheYear = (tag: string, own = flows(tag)): { start: string; value: Decimal } | undefined => {
    const full = own.filter((f) => f.end === yearEnd && isYear(f) && ANNUAL.test(f.form));
    if (full.length === 0) return undefined;
    const last = full.reduce(newestFiled);
    if (yearEnd === balanceDay) return { start: last.start, value: number(last) };
    const soFar = own.filter((f) => f.end === balanceDay && near(f.start, last.end));
    const before = own.filter((f) => near(f.start, last.start) && near(f.end, addDays(plainDate(balanceDay), -365)));
    if (soFar.length === 0 || before.length === 0) return undefined;
    // The year's report was written on the same basis as the quarterly report a year ago, not as its later restatement.
    const first = before.reduce((a, b) => (b.filed < a.filed ? b : a));
    if (!number(first).minus(number(before.reduce(newestFiled))).abs().lessThanOrEqualTo(number(first).abs().times("0.01"))) restatedTags.push(tag);
    return { start: addDays(plainDate(first.end), 1), value: number(last).plus(number(soFar.reduce(newestFiled))).minus(number(first)) };
  };

  const asYear: Record<string, { units: { USD: unknown[] } }> = {};
  // A company that sold a business can change its cash flow tag between the year's report and the next quarter.
  const [cash, continuing] = ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"] as const;
  const eitherCash = yearEnd && !overTheYear(cash) && !overTheYear(continuing) ? overTheYear(cash, [...flows(cash), ...flows(continuing)]) : undefined;
  const pieced = new Map<string, { start: string; value: Decimal }>();
  if (eitherCash) pieced.set(cash, eitherCash);
  for (const line of yearEnd && yearEnd !== balanceDay ? SEC_LINES.filter((l) => CHANGING_LINES.has(l.code)) : []) {
    const tags = line.concepts.filter((c): c is string => typeof c === "string" && gaap[c] !== undefined);
    if (tags.some((tag) => overTheYear(tag))) continue;
    for (const [a, b] of tags.flatMap((a) => tags.filter((b) => b !== a).map((b) => [a, b] as const))) {
      if (!sameLine(flows(a), flows(b))) continue;
      const over = overTheYear(a, [...flows(a), ...flows(b)]);
      if (!over) continue;
      pieced.set(a, over);
      break;
    }
  }
  /** A write-down is tagged only in the periods that had one, so a missing piece is none. */
  const writtenDown = (tag: string): { start: string; value: Decimal } | undefined => {
    const all = flows(tag);
    const last = yearEnd === null || yearEnd === balanceDay ? undefined : Object.keys(gaap).flatMap(flows).find((f) => f.end === yearEnd && isYear(f) && ANNUAL.test(f.form));
    if (!last) return undefined;
    const of = (list: Flow[], pick: (a: Flow, b: Flow) => Flow) => (list.length > 0 ? number(list.reduce(pick)) : toDecimal(0));
    const soFar = all.filter((f) => f.end === balanceDay && near(f.start, last.end));
    const full = all.filter((f) => f.end === yearEnd && isYear(f) && ANNUAL.test(f.form));
    const before = all.filter((f) => near(f.start, last.start) && near(f.end, addDays(plainDate(balanceDay), -365)));
    const value = of(soFar, newestFiled).plus(of(full, newestFiled)).minus(of(before, (a, b) => (b.filed < a.filed ? b : a)));
    return value.greaterThan(0) ? { start: addDays(plainDate(balanceDay), -364), value } : undefined;
  };
  // Write-downs last: they stand for a whole year only once another line gave one.
  for (const tag of Object.keys(gaap).sort((a, b) => Number(WRITE_DOWN_TAGS.has(a)) - Number(WRITE_DOWN_TAGS.has(b)))) {
    const at = usd(tag).filter((f) => f.start === undefined && f.end === balanceDay);
    const over: { start: string; value: Decimal } | undefined = pieced.get(tag) ?? (yearEnd ? (overTheYear(tag) ?? (from && WRITE_DOWN_TAGS.has(tag) ? writtenDown(tag) : undefined)) : undefined);
    const common = { end: balanceDay, accn: report.accn, fy: Number(balanceDay.slice(0, 4)), fp: "FY", form: "10-K", filed: report.filed };
    const facts = [...(at.length > 0 ? [{ ...common, val: at.reduce(newestFiled).val }] : []), ...(over ? [{ ...common, start: over.start, val: over.value.toNumber() }] : [])];
    if (facts.length > 0) asYear[tag] = { units: { USD: facts } };
    if (over) from ??= over.start;
  }
  // A company can put the sum of its divisions' profits under the tag for profit before tax. Profit after tax and the tax tell.
  const total = (tag: string) => overTheYear(tag)?.value;
  const [after, tax, wholeAssets] = [total("ProfitLoss") ?? total("NetIncomeLoss"), total("IncomeTaxExpenseBenefit"), number(assets.filter((f) => f.end === balanceDay).reduce(newestFiled))];
  if (after && tax) {
    const expected = after.plus(tax).minus(total("IncomeLossFromDiscontinuedOperationsNetOfTax") ?? 0);
    const without = expected.minus(total("IncomeLossFromEquityMethodInvestments") ?? 0);
    for (const tag of PRETAX_TAGS) {
      const given = pieced.get(tag)?.value ?? total(tag);
      if (given && [expected, without].every((v) => given.minus(v).abs().greaterThan(v.abs().times("0.25")) && given.minus(v).abs().greaterThan(wholeAssets.times("0.01")))) delete asYear[tag];
    }
  }
  const lines = new Map<string, StatementLineItem>(parseSecCompanyFacts({ body: JSON.stringify({ cik: parsed.cik, entityName: parsed.entityName, facts: { "us-gaap": asYear } }) }).flatMap((s) => s.lineItems.map((i) => [i.code ?? i.label, i] as const)));

  asPretax(lines, []);
  let interestIs: SecTrailing["interestIs"] = lines.get("interest_expense")?.label === INTEREST_PAID_LABEL ? "paid" : null;
  const netInterest = lines.has("interest_expense") ? undefined : NET_INTEREST_TAGS.map(total).find((v) => v !== undefined);
  if (netInterest?.isNegative()) {
    lines.set("interest_expense", { label: "Interest less interest earned (no interest expense is given)", code: "interest_expense", value: netInterest.abs() });
    interestIs = "net";
  }

  // Silence about loans means none only under US tags, where every kind of loan is looked for.
  if (international) for (const code of ["current_debt", "long_term_debt"]) if (lines.get(code)?.value.isZero()) lines.delete(code);

  const years = new Map<string, Map<string, StatementLineItem>>();
  for (const s of parseSecCompanyFacts(international || currency !== "USD" ? { body: JSON.stringify({ cik: parsed.cik, entityName: parsed.entityName, facts: { "us-gaap": gaap } }) } : { body })) {
    const year = years.get(s.periodEnd) ?? new Map<string, StatementLineItem>();
    years.set(s.periodEnd, year);
    for (const i of s.lineItems) if (i.code) year.set(i.code, i);
  }
  const ofYear = (tag: string, end: string) => flows(tag).filter((f) => f.end === end && isYear(f) && ANNUAL.test(f.form));
  for (const [end, year] of years) asPretax(year, PRETAX_TAGS.flatMap((tag) => ofYear(tag, end).map(number)));
  const writeDownsOf = (end: string) => [...WRITE_DOWN_TAGS].flatMap((tag) => { const all = ofYear(tag, end); return all.length > 0 ? [number(all.reduce(newestFiled))] : []; }).filter((v) => v.greaterThan(0)).sort((a, b) => b.comparedTo(a));
  const newestOf = (tag: string, end: string) => { const all = ofYear(tag, end); return all.length > 0 ? number(all.reduce(newestFiled)) : undefined; };
  const filedOn = (end: string) => {
    const of = ["OperatingIncomeLoss", "NetIncomeLoss", "ProfitLoss"].map((tag) => flows(tag).filter((f) => f.end === end && isYear(f) && ANNUAL.test(f.form))).find((list) => list.length > 0);
    return of ? plainDate(of.reduce(newestFiled).filed) : null;
  };

  const balance = (tag: string) => {
    const at = usd(tag).filter((f) => f.start === undefined && f.end === balanceDay);
    return at.length > 0 ? number(at.reduce(newestFiled)) : undefined;
  };
  const largely = (v: Decimal | undefined) => (v?.greaterThan(wholeAssets.times(MOSTLY)) ? v : null);
  const deposits = largely(balance("Deposits"));
  if (deposits) {
    bankSales(lines, total);
    for (const [end, year] of years) bankSales(year, (tag) => newestOf(tag, end));
    const cash = balance("CashAndDueFromBanks");
    if (cash && !lines.has("cash")) lines.set("cash", { label: "Cash and due from banks", code: "cash", value: cash });
  }
  const bought = [PROPERTY_BOUGHT_TAGS.map(total).find((v) => v !== undefined), total("PaymentsToDevelopRealEstateAssets")].filter((v): v is Decimal => v !== undefined);
  const tagged = [balance("MinorityInterest"), balance("RedeemableNoncontrollingInterestEquityCarryingAmount"), balance("TemporaryEquityCarryingAmountAttributableToParent") ?? balance("TemporaryEquityCarryingAmount")].filter((v): v is Decimal => v !== undefined);
  // A company's own tag for redeemable preferred shares is not in these facts, but the balance sheet's sum shows it (D-198).
  const between = untaggedClaims(wholeAssets, balance("Liabilities"), balance("StockholdersEquity") ?? balance("StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"), tagged.reduce((a, v) => a.plus(v), toDecimal(0)));
  const claims = [...(between ? [between] : tagged), balance("PreferredStockValue") ?? balance("PreferredStockValueOutstanding")].filter((v): v is Decimal => v !== undefined && !v.isZero());
  if (international && lines.has("interest_expense") && !(parsed.facts["ifrs-full"]?.InterestExpense?.units[currency] ?? []).some((f) => f.end === balanceDay)) interestIs = "allFinanceCosts";
  const leaseParts = [balance("OperatingLeaseLiabilityCurrent"), balance("OperatingLeaseLiabilityNoncurrent")];
  const shortLoans = SHORT_LOAN_TAGS.map(balance).filter((v): v is Decimal => v !== undefined);
  const sharePay = ["ShareBasedCompensation", "AllocatedShareBasedCompensationExpense"].map((tag) => asYear[tag] && overTheYear(tag)?.value).find((v) => v !== undefined);
  const covers = (parsed.facts.dei?.EntityCommonStockSharesOutstanding?.units.shares ?? []).filter((f) => REPORT.test(f.form) && f.val > 0);
  const asShares = (f: Fact): SecDatedShares => ({ on: plainDate(f.end), shares: number(f), accession: f.accn });
  const cover = covers.reduce<Fact | null>((a, f) => (a === null || f.end > a.end || (f.end === a.end && f.filed > a.filed) ? f : a), null);
  const yearBefore = cover && covers.filter((f) => Math.abs(daysBetween(plainDate(f.end), plainDate(cover.end)) - 365) <= 30).reduce<Fact | null>((a, f) => (a === null || f.end > a.end ? f : a), null);
  const averages = ["WeightedAverageNumberOfSharesOutstandingBasic", "WeightedAverageNumberOfShareOutstandingBasicAndDiluted"].flatMap((tag) => (gaap[tag]?.units.shares ?? []).filter((f): f is Flow => REPORT.test(f.form) && f.start !== undefined && f.end === balanceDay));

  return {
    currency,
    international,
    deposits,
    propertyTrust: largely(balance("RealEstateInvestmentPropertyNet")) ? { bought: bought.length > 0 ? bought.reduce((a, v) => a.plus(v)) : null } : null,
    otherClaims: claims.length > 0 ? claims.reduce((a, v) => a.plus(v)) : null,
    balanceDay: plainDate(balanceDay),
    report: { accession: report.accn, form: report.form, filedOn: plainDate(report.filed) },
    from: from ? plainDate(from) : null,
    lines,
    debtHoldsLeases: balance("LongTermDebtNoncurrent") === undefined && balance("LongTermDebtAndCapitalLeaseObligations") !== undefined,
    shortLoans: lines.has("current_debt") || shortLoans.length === 0 ? null : shortLoans.reduce((a, v) => a.plus(v)),
    interestIs,
    operatingLeases: leaseParts[1] !== undefined ? leaseParts[1].plus(leaseParts[0] ?? 0) : (balance("OperatingLeaseLiability") ?? null),
    sharePay: sharePay ?? null,
    cover: cover && asShares(cover),
    coverYearBefore: yearBefore && asShares(yearBefore),
    averageBasic: averages.length > 0 ? number(averages.reduce((a, b) => (days(b) < days(a) ? b : a))) : null,
    // A 10-K also gives balances at quarter ends; a year has sales or a profit.
    years: [...years].filter(([, y]) => y.has("revenue") || y.has("operating_income") || y.has("pretax_income")).sort(([a], [b]) => b.localeCompare(a)).map(([end, y]) => ({ end: plainDate(end), filedOn: filedOn(end), lines: y, writeDowns: writeDownsOf(end) })),
    restated: restatedTags.some((tag) => tag === "OperatingIncomeLoss" || /^(Revenue|SalesRevenue)/.test(tag)),
  };
}

/** The files run to megabytes and stay at SEC, so they are not kept. */
export async function fetchSecTrailing(options: Pick<SecEdgarProviderOptions, "userAgent" | "fetchImpl">, cik: string): Promise<SecTrailing | null> {
  const path = `data.sec.gov/api/xbrl/companyfacts/CIK${paddedCik(cik)}.json`;
  const { body } = await fetchProviderText(SEC_PROVIDER_ID, `https://${path}`, `GET ${path}`, { fetchImpl: options.fetchImpl, timeoutMs: 60_000, headers: { "User-Agent": options.userAgent, Accept: "application/json" } });
  return parseSecTrailing(body);
}
