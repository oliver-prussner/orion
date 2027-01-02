import { addDays, daysBetween, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import { untaggedClaims, type SecFiling, type SecInstanceFact } from "@/core/marketdata";
import { aroundMatch, sentences } from "./quotes";

/**
 * What a US company's shares and debts really are (D-171): the figures its
 * newest report tags, by share class, warrant and loan, and what it has filed
 * since that may change them. Lines are given as filed, each with its day.
 * Nothing is added up where one line can contain another. Pure.
 */

export interface CapitalLine {
  readonly what: string;
  /** The share class, warrant, plan or loan it is about; null for the whole company. */
  readonly of: string | null;
  readonly value: Decimal;
  readonly unit: string | null;
  /** The day it is true for, or the last day of the period. */
  readonly on: PlainDate;
  /** The first day of the period, for a figure over one. */
  readonly from?: PlainDate;
}

export const CAPITAL_GROUPS = ["warrants", "options", "unvestedShares", "conversionTerms", "preferredShares", "leftOutOfDilutedCount", "cash", "loans", "loanTerms", "leases", "soldReceivables", "otherClaims"] as const;
export type CapitalGroup = (typeof CAPITAL_GROUPS)[number];

/** "ClassOfWarrantOrRightOutstanding" as words. */
export function tagWords(name: string): string {
  const words = name
    .replace(/Member$/, "")
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/([a-z])(\d)/g, "$1 $2");
  return words.charAt(0).toUpperCase() + words.slice(1).replace(/\b[A-Z][a-z]+\b/g, (w) => w.toLowerCase());
}

/** Plain words for the tags whose own words run long. */
const LABELS: readonly (readonly [RegExp, string])[] = [
  [/PaymentAwardOptionsOutstandingNumber$/, "Options outstanding"],
  [/PaymentAwardOptionsOutstandingWeightedAverageExercisePrice$/, "Options outstanding: average exercise price"],
  [/PaymentAwardOptionsExercisableNumber$/, "Options exercisable now"],
  [/PaymentAwardOptionsExercisableWeightedAverageExercisePrice$/, "Options exercisable now: average exercise price"],
  [/EquityInstrumentsOtherThanOptionsNonvestedNumber$/, "Unvested shares"],
  [/^AntidilutiveSecuritiesExcluded/, "Left out of the diluted count"],
  [/^ClassOfWarrantOrRightOutstanding$/, "Warrants outstanding"],
  [/^ClassOfWarrantOrRightExercisePriceOfWarrantsOrRights1?$/, "Warrant exercise price"],
  [/^ClassOfWarrantOrRightNumberOfSecuritiesCalledByWarrantsOrRights$/, "Shares the warrants buy"],
  [/^DebtInstrumentConvertibleConversionPrice1$/, "Conversion price"],
  [/^DebtInstrumentConvertibleConversionRatio1$/, "Shares for each US$1,000 of notes"],
  [/^CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents$/, "Cash with restricted cash"],
  [/^CashAndCashEquivalentsAtCarryingValue$/, "Cash and cash equivalents"],
];
const labelOf = (concept: string) => LABELS.find(([tag]) => tag.test(concept))?.[1] ?? tagWords(concept);

const SHARES = "shares";
/** Foreign companies report in their own currency, which every line then names. */
const PRICE = /^[A-Z]{3}\/shares$/;
const MONEY = /^[A-Z]{3}$/;
const isUnit = (f: SecInstanceFact, ...units: (string | RegExp)[]) => f.unit !== null && units.some((u) => (typeof u === "string" ? u === f.unit : u.test(f.unit!)));

const LOAN = /^(LongTermDebt|LongTermDebtCurrent|LongTermDebtNoncurrent|LongTermDebtAndCapitalLeaseObligations\w*|DebtCurrent|DebtNoncurrent|DebtLongtermAndShorttermCombinedAmount|DebtInstrumentCarryingAmount|ShortTermBorrowings|OtherShortTermBorrowings|CommercialPaper|(Convertible|Senior|Secured|Unsecured|Subordinated|JuniorSubordinated|Other)?(LongTerm)?(Notes|Loans|Debt)(Payable)?(Current|Noncurrent)?|ConvertibleLongTermNotesPayable|NotesAndLoansPayable\w*|(LongTerm)?LinesOfCredit(Current|Noncurrent)?|LongTermLineOfCredit|LineOfCredit|(Notes|Loans)Payable(RelatedParties|ToBank)\w*)$/;
/** Loans under a company's own tag, as "SeniorNotesNet" or "LongTermDebtGrossCurrentMaturities". */
const OWN_LOAN = /(Secured|Senior|Unsecured|Subordinated|Convertible|LongTerm|ShortTerm|Term|Bank|Revolving)\w*(Debt|Notes?|Loans?|Borrowings?)|^(Debt|Borrowings|NotesPayable|LoansPayable)/;
const NOT_OWN_LOAN = /(issuance|cost|discount|premium|interest|rate|percent|price|ratio|fairvalue|face|receivable|proceeds|repay|payments?|covenant|capacity|minimum|maximum|threshold|extinguish|redemption|redeem|repurchase|investment|securities|maturit(y|ies)(due|in|after)|yearone|yeartwo|yearthree|yearfour|yearfive|held|allowance|lease|customer|consumer|originat|portfolio|asset|guarante|commitment|convertedto)/i;
/** What is still owing on a loan at one moment. */
const isLoanAmount = (f: SecInstanceFact) => f.from === null && isUnit(f, MONEY) && (LOAN.test(f.concept) || (f.own && OWN_LOAN.test(f.concept) && !NOT_OWN_LOAN.test(f.concept)));
/** Money set aside for lawsuits, or still owed for a company bought. */
const OWED = /^(LossContingencyAccrual(AtCarryingValue|CarryingValueCurrent|CarryingValueNoncurrent)?|EstimatedLitigationLiability(Current|Noncurrent)?|LitigationReserve(Current|Noncurrent)?|BusinessCombinationContingentConsiderationLiability(Current|Noncurrent)?)$/;

/** The same under international accounting rules, which most foreign companies follow. */
const IFRS: readonly (readonly [RegExp, CapitalGroup])[] = [
  [/^(CashAndCashEquivalents|OtherCurrentFinancialAssets)$/, "cash"],
  [/^(Borrowings|LongtermBorrowings|ShorttermBorrowings|(Current|Noncurrent)PortionOfLongtermBorrowings|CurrentBorrowingsAndCurrentPortionOfNoncurrentBorrowings|(Current|Noncurrent)?BondsIssued|BondsIssued|(Current|Noncurrent)?LoansReceived)$/, "loans"],
  [/^(LeaseLiabilities|CurrentLeaseLiabilities|NoncurrentLeaseLiabilities)$/, "leases"],
  [/^NoncontrollingInterests$/, "otherClaims"],
];
/** Customers' bills sold to a bank: money already counted in operating cash flow that has to be earned again. */
const SOLD_RECEIVABLES = /^TransferOfFinancialAssetsAccountedForAsSalesAmountDerecognized$|(receivables?|invoices?)\w*(sold|factored|derecogni[sz]ed)|(sold|factored|derecogni[sz]ed)\w*(receivables?|invoices?)|(factoring|receivables?(purchase|securiti[sz]ation|sales?))\w*(facility|program|agreement|maximum|capacity|outstanding)/i;
const NOT_SOLD_AMOUNT = /(expense|income|gain|loss|cost|fee|discount|proceeds|charge)/i;
const FUNDING_CLAIM = /royalt|futurerevenue|revenueinterest|sellersfinanc|contingentconsideration|deferred(purchase|acquisition)?consideration|holdback/i;

/** Which group a figure belongs to; null for one that says nothing about shares or debts. */
export function capitalGroup(f: SecInstanceFact): CapitalGroup | null {
  const c = f.concept;
  if (/^AntidilutiveSecuritiesExcluded/.test(c)) return isUnit(f, SHARES) ? "leftOutOfDilutedCount" : null;
  if (/warranty/i.test(c)) return null;
  if (f.from === null || /Price|Ratio|Rate|Percentage/.test(c)) {
    if (/conversion(price|ratio|rate)/i.test(c) && isUnit(f, PRICE, "pure", SHARES)) return "conversionTerms";
    if (/^(DebtInstrumentFaceAmount|DebtInstrumentInterestRate(Stated|Effective)Percentage|DebtInstrumentBasisSpreadOnVariableRate1|LineOfCreditFacilityInterestRateAtPeriodEnd|DebtWeightedAverageInterestRate|LongTermDebtWeightedAverageInterestRateAtPointInTime|LineOfCreditFacility(MaximumBorrowingCapacity|RemainingBorrowingCapacity|CurrentBorrowingCapacity))$/.test(c)) return "loanTerms";
  }
  if (/warrant/i.test(c) && isUnit(f, SHARES, PRICE) && (f.from === null || isUnit(f, PRICE))) return "warrants";
  // Bills sold in a quarter are given for the quarter, bills still out at its end for the day.
  if (isUnit(f, MONEY) && SOLD_RECEIVABLES.test(c) && !NOT_SOLD_AMOUNT.test(c)) return "soldReceivables";
  if (f.from !== null) return null;
  if (/^NumberOfOutstandingShareOptions$/.test(c)) return "options";
  if (/^ShareBasedCompensationArrangementByShareBasedPaymentAwardOptions(OutstandingNumber|OutstandingWeightedAverageExercisePrice|ExercisableNumber|ExercisableWeightedAverageExercisePrice)$/.test(c)) return "options";
  if (/EquityInstrumentsOtherThanOptionsNonvestedNumber$/.test(c)) return "unvestedShares";
  if (/^(PreferredStockSharesOutstanding|TemporaryEquitySharesOutstanding|ConvertiblePreferredStockSharesIssuedUponConversion)$/.test(c)) return "preferredShares";
  if (!isUnit(f, MONEY)) return null;
  if (/^(CashAndCashEquivalentsAtCarryingValue|CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents|Restricted(Cash|CashAndCashEquivalents)\w*|(Other)?ShortTermInvestments|MarketableSecurities(Current|Noncurrent)?|(DebtSecurities)?AvailableForSaleSecurities(DebtSecurities)?(Current|Noncurrent)|LongTermInvestments|CashCashEquivalentsAndShortTermInvestments|HeldToMaturitySecurities(Current|Noncurrent))$/.test(c)) return "cash";
  const ifrs = IFRS.find(([tag]) => tag.test(c));
  if (ifrs) return ifrs[1];
  if (isLoanAmount(f)) return "loans";
  if (/^(Operating|Finance)LeaseLiability(Current|Noncurrent)?$/.test(c)) return "leases";
  if (/^(MinorityInterest|RedeemableNoncontrollingInterestEquityCarryingAmount|TemporaryEquityCarryingAmount\w*|PreferredStockValue\w*|TemporaryEquityLiquidationPreference|PreferredStockLiquidationPreferenceValue)$/.test(c)) return "otherClaims";
  if (OWED.test(c)) return "otherClaims";
  return f.own && FUNDING_CLAIM.test(c) && !/(expense|income|gain|loss|proceeds|revenueinterestrate)/i.test(c) ? "otherClaims" : null;
}

const nameOf = (members: readonly string[]) => (members.length === 0 ? null : members.map(tagWords).join(", "));

/** A share price few companies have; most often the company gave its data file thousands where it meant dollars. */
const ODD_CONVERSION_PRICE = 5_000;
const isOddPrice = (f: SecInstanceFact) => /conversionprice/i.test(f.concept) && isUnit(f, PRICE) && f.value.greaterThan(ODD_CONVERSION_PRICE);

const asLine = (f: SecInstanceFact): CapitalLine => ({ what: `${labelOf(f.concept)}${isOddPrice(f) ? " (as the company tagged it, probably 1,000 times too high: check the report's text)" : ""}`, of: nameOf(f.members), value: f.value, unit: f.unit, on: f.to, ...(f.from ? { from: f.from } : {}) });

/** The same figure in millions, as the notes give what the balance sheet has in thousands. */
const isRounded = (a: Decimal, b: Decimal) => a.minus(b).abs().lessThanOrEqualTo(b.abs().times("0.005"));

/** One of each: a report states the same figure in several places, some of them rounded. The one with the most digits stays. */
function distinct(lines: readonly CapitalLine[]): CapitalLine[] {
  const digits = (v: Decimal) => v.toString().replace(/\.|0+$/g, "").length;
  const out: CapitalLine[] = [];
  for (const line of lines) {
    const at = out.findIndex((l) => l.what === line.what && l.of === line.of && l.unit === line.unit && l.on === line.on && isRounded(line.value, l.value));
    if (at === -1) out.push(line);
    else if (digits(line.value) > digits(out[at]!.value)) out[at] = line;
  }
  return out;
}

/** Of figures over a period, only the newest quarter's: the year to date repeats them. */
function newestPeriod(facts: readonly SecInstanceFact[]): SecInstanceFact[] {
  const latest = new Map<string, PlainDate>();
  const key = (f: SecInstanceFact) => `${f.concept}|${f.members.join()}`;
  for (const f of facts) if (f.from && f.from > (latest.get(key(f)) ?? "")) latest.set(key(f), f.from);
  return facts.filter((f) => f.from === null || f.from === latest.get(key(f)));
}

const isLater = (f: SecInstanceFact) => f.members.includes("SubsequentEventMember");
/** How a figure is measured, or another way of cutting the same total. */
const NOISE = /^(FairValue|EstimateOfFairValue|CarryingReportedAmount|MeasurementInput|Minimum|Maximum|Parent(Company)?Member|TrdArr)/;

/** What a loan was when made. A bank line with nothing drawn on it can still be drawn, so its terms are not among these. */
const FIRST_TERMS = /^(DebtInstrumentFaceAmount|DebtInstrumentInterestRate(Stated|Effective)Percentage)$/;

/** The names of loans the report gives with nothing left owing: its tables go on naming a repaid note for the year before's sake. */
function repaidLoans(facts: readonly SecInstanceFact[], balanceDay: PlainDate): ReadonlySet<string> {
  const key = (f: SecInstanceFact) => f.members.toSorted().join();
  const amounts = facts.filter((f) => f.to === balanceDay && f.members.length > 0 && isLoanAmount(f));
  const owing = amounts.filter((f) => !f.value.isZero());
  const stillOwing = new Set(owing.map(key));
  const live = new Set(owing.flatMap((f) => f.members));
  return new Set(amounts.filter((f) => !stillOwing.has(key(f))).flatMap((f) => f.members.filter((m) => !live.has(m))));
}

export interface CapitalFigures {
  /** Names of loans with nothing left owing, whose terms an older report still gives. */
  readonly repaid: ReadonlySet<string>;
  readonly groups: Readonly<Record<CapitalGroup, readonly CapitalLine[]>>;
  /** What the report says happened after its balance day. */
  readonly afterBalanceDay: readonly CapitalLine[];
}

const MOST_LINES = 14;

/** The lines of one report at its balance day. Zero figures say a thing is gone and are left out. */
export function capitalFigures(facts: readonly SecInstanceFact[], balanceDay: PlainDate, repaid: ReadonlySet<string> = repaidLoans(facts, balanceDay)): CapitalFigures {
  const groups = Object.fromEntries(CAPITAL_GROUPS.map((g) => [g, [] as SecInstanceFact[]])) as Record<CapitalGroup, SecInstanceFact[]>;
  for (const f of facts) {
    if (f.to !== balanceDay || f.value.isZero() || isLater(f) || f.members.some((m) => NOISE.test(m))) continue;
    const group = capitalGroup(f);
    if ((FIRST_TERMS.test(f.concept) || group === "conversionTerms") && f.members.some((m) => repaid.has(m))) continue;
    if (group) groups[group].push(f);
  }
  // Redeemable preferred shares under the company's own tag fall in no group; the balance sheet's own sum shows them (D-198).
  const whole = (concept: string) => facts.find((f) => f.concept === concept && f.to === balanceDay && f.from === null && f.members.length === 0 && isUnit(f, MONEY));
  const assets = whole("Assets");
  const isBetween = /^(MinorityInterest|RedeemableNoncontrollingInterestEquityCarryingAmount|TemporaryEquityCarryingAmount\w*)$/;
  const seen = distinct(groups.otherClaims.filter((f) => isBetween.test(f.concept) && f.members.length === 0).map(asLine));
  // Two tags for one thing would count twice here, which at worst leaves the line out.
  const between = untaggedClaims(assets?.value, whole("Liabilities")?.value, (whole("StockholdersEquity") ?? whole("StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"))?.value, seen.reduce((a, l) => a.plus(l.value), toDecimal(0)));
  const workedOut: CapitalLine[] = between && assets ? [{ ...asLine(assets), what: "Everything between liabilities and shareholders' equity, such as redeemable preferred shares (worked out from the balance sheet's totals; holds any tagged part below)", value: between }] : [];
  const shown = (list: readonly SecInstanceFact[], first: readonly CapitalLine[] = []) =>
    [...first, ...distinct(newestPeriod(list).map(asLine))]
      .sort((a, b) => Number(a.of !== null) - Number(b.of !== null))
      .slice(0, MOST_LINES);
  return {
    repaid,
    groups: Object.fromEntries(CAPITAL_GROUPS.map((g) => [g, shown(groups[g], g === "otherClaims" ? workedOut : [])])) as unknown as CapitalFigures["groups"],
    afterBalanceDay: distinct(facts.filter((f) => isLater(f) && isUnit(f, SHARES, PRICE, MONEY, "pure") && !f.value.isZero()).map(asLine)).slice(0, MOST_LINES),
  };
}

export interface CoverCount {
  readonly on: PlainDate;
  readonly total: Decimal;
  /** By share class, when there are several. */
  readonly classes: readonly { readonly name: string; readonly shares: Decimal }[];
}

const DEPOSITARY = /deposit[ao]ry|\bADSs?\b|\bADRs?\b/i;

/** The share count on a report's cover, which is weeks newer than its balance sheet. */
export function coverCount(facts: readonly SecInstanceFact[]): CoverCount | null {
  const all = facts.filter((f) => f.concept === "EntityCommonStockSharesOutstanding" && isUnit(f, SHARES) && f.value.greaterThan(0));
  const on = all.reduce<PlainDate | null>((a, f) => (a === null || f.to > a ? f.to : a), null);
  if (!on) return null;
  const newest = all.filter((f) => f.to === on);
  const whole = newest.find((f) => f.members.length === 0);
  if (whole) return { on, total: whole.value, classes: [] };
  const named = [...new Map(newest.map((f) => [f.members.join(), { name: nameOf(f.members)!, shares: f.value }])).values()];
  // Shares held as American depositary shares are already in the count of ordinary shares.
  const ordinary = named.filter((c) => !DEPOSITARY.test(c.name));
  const classes = ordinary.some((c) => /ordinary|common/i.test(c.name)) ? ordinary : named;
  return { on, total: classes.reduce((a, c) => a.plus(c.shares), toDecimal(0)), classes: classes.length > 1 ? classes : [] };
}

/** The average count behind earnings a share, in the newest quarter. */
export function averageBasicCount(facts: readonly SecInstanceFact[], balanceDay: PlainDate): Decimal | null {
  const of = facts.filter((f) => /^(WeightedAverageNumberOfSharesOutstandingBasic|WeightedAverageNumberOfShareOutstandingBasicAndDiluted|WeightedAverageShares)$/.test(f.concept) && f.to === balanceDay && f.from && f.members.length === 0);
  return newestPeriod(of)[0]?.value ?? null;
}

/** Above the cover by this much, the average counts shares the cover does not. */
const COUNTED_BEYOND_COVER = "1.02";

/** Shares counted in the quarter's average and not on the cover: nearly always warrants already paid for, or shares bought back since. */
export function sharesBeyondCover(cover: CoverCount | null, average: Decimal | null): Decimal | null {
  // With several classes the average can be of one of them, or count partners' units the other way.
  if (!cover || cover.classes.length > 0 || !average || average.lessThan(cover.total.times(COUNTED_BEYOND_COVER))) return null;
  return average.minus(cover.total);
}

export const CASH_FLOW_ITEMS = {
  operatingCashFlow: ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations", "CashFlowsFromUsedInOperatingActivities"],
  equipment: ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets", "PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities"],
  software: ["PaymentsToDevelopSoftware", "PaymentsForSoftware", "PaymentsToAcquireSoftware", "PurchaseOfIntangibleAssetsClassifiedAsInvestingActivities"],
  sharePay: ["ShareBasedCompensation", "AdjustmentsForSharebasedPayments"],
  cashIntoReceivables: ["IncreaseDecreaseInAccountsReceivable", "IncreaseDecreaseInReceivables", "IncreaseDecreaseInAccountsAndOtherReceivables"],
  cashIntoInventories: ["IncreaseDecreaseInInventories"],
  cashFromPayables: ["IncreaseDecreaseInAccountsPayable", "IncreaseDecreaseInAccountsPayableAndAccruedLiabilities", "IncreaseDecreaseInAccountsPayableTrade"],
  buybacks: ["PaymentsForRepurchaseOfCommonStock", "PaymentsToAcquireOrRedeemEntitysShares"],
  sharesSold: ["ProceedsFromIssuanceOfCommonStock", "ProceedsFromIssuingShares"],
  dividends: ["PaymentsOfDividends", "PaymentsOfDividendsCommonStock", "PaymentsOfOrdinaryDividends", "DividendsPaidClassifiedAsFinancingActivities", "DividendsPaidToEquityHoldersOfParentClassifiedAsFinancingActivities"],
  paidToOutsideOwners: ["PaymentsOfDividendsMinorityInterest", "PaymentsToMinorityShareholders", "DividendsPaidToNoncontrollingInterestsClassifiedAsFinancingActivities"],
  leasePrincipal: ["FinanceLeasePrincipalPayments", "RepaymentsOfLongTermCapitalLeaseObligations", "PaymentsOfLeaseLiabilitiesClassifiedAsFinancingActivities"],
} as const;
export type CashFlowItem = keyof typeof CASH_FLOW_ITEMS;

export interface TrailingYear {
  readonly unit: string;
  readonly from: PlainDate;
  readonly to: PlainDate;
  readonly items: Readonly<Partial<Record<CashFlowItem, Decimal>>>;
  /** Operating cash flow less equipment and software; null when the cash flow or the spending is not found. */
  readonly freeCashFlow: Decimal | null;
}

const ABOUT_A_YEAR = [350, 380] as const;
const isYear = (f: SecInstanceFact) => f.from !== null && daysBetween(f.from, f.to) >= ABOUT_A_YEAR[0] && daysBetween(f.from, f.to) <= ABOUT_A_YEAR[1];

/**
 * Cash flow over the last twelve months: the last full year, plus this year so
 * far, less the same months of last year. `annual` is the last annual report,
 * the same one when `newest` is it. Null when the pieces do not fit together.
 */
export function trailingYear(newest: readonly SecInstanceFact[], annual: readonly SecInstanceFact[], balanceDay: PlainDate): TrailingYear | null {
  // A foreign company may repeat a few figures in dollars: the currency of its cash flow is the one it reports in.
  const flows: readonly string[] = CASH_FLOW_ITEMS.operatingCashFlow;
  const counts = new Map<string, number>();
  for (const f of annual) if (flows.includes(f.concept) && isUnit(f, MONEY)) counts.set(f.unit!, (counts.get(f.unit!) ?? 0) + 1);
  const unit = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "USD";
  const whole = (facts: readonly SecInstanceFact[]) => facts.filter((f) => f.from !== null && f.members.length === 0 && f.unit === unit);
  const [now, year] = [whole(newest), whole(annual)];
  const items: Partial<Record<CashFlowItem, Decimal>> = {};
  let from: PlainDate | null = null;
  for (const [item, tags] of Object.entries(CASH_FLOW_ITEMS) as [CashFlowItem, readonly string[]][]) {
    for (const tag of tags) {
      const own = now.filter((f) => f.concept === tag);
      const full = own.find((f) => f.to === balanceDay && isYear(f));
      if (full) {
        items[item] = full.value;
        from = full.from;
        break;
      }
      const last = year.filter((f) => f.concept === tag && isYear(f)).sort((a, b) => (a.to < b.to ? 1 : -1))[0];
      if (!last) continue;
      // This year so far starts the day after the last full year ends.
      const soFar = own.find((f) => f.to === balanceDay && Math.abs(daysBetween(last.to, f.from!)) <= 8);
      const before = soFar && own.find((f) => Math.abs(daysBetween(f.from!, last.from!)) <= 8 && Math.abs(daysBetween(f.to, addDays(balanceDay, -365))) <= 8);
      if (!soFar || !before) continue;
      items[item] = last.value.plus(soFar.value).minus(before.value);
      from = addDays(before.to, 1);
      break;
    }
  }
  if (!from) return null;
  const cash = items.operatingCashFlow;
  return { unit, from, to: balanceDay, items, freeCashFlow: cash && (items.equipment || items.software) ? cash.minus(items.equipment ?? 0).minus(items.software ?? 0) : null };
}

/** 8-K items that can change what a share is worth or how many there are, in plain words. */
export const EVENT_ITEMS: Readonly<Record<string, string>> = {
  "1.01": "signed a material agreement",
  "1.02": "ended a material agreement",
  "1.03": "bankruptcy",
  "1.05": "cybersecurity incident",
  "2.01": "completed a purchase or sale",
  "2.03": "took on debt",
  "2.04": "a debt can be called early",
  "2.06": "wrote off assets",
  "3.01": "delisting notice",
  "3.02": "issued shares privately",
  "3.03": "changed holders' rights",
  "4.02": "earlier accounts cannot be relied on",
  "5.01": "change of control",
  "5.03": "changed its charter or bylaws, as for a share split",
  "8.01": "other news",
};
const OFFER_FORMS: readonly (readonly [RegExp, string])[] = [
  [/^424B/, "prospectus: shares or notes for sale"],
  [/^S-[13]/, "registered shares or notes for sale"],
  [/^F-[13]/, "registered shares or notes for sale"],
  [/^SC TO-I/, "offer to buy back its own shares"],
  [/^SC TO-T/, "someone's offer for its shares"],
  [/^SC 14D9/, "answer to an offer for its shares"],
  [/^(DEFM14A|PREM14A)/, "vote on a merger or sale"],
  [/^(10-K|10-Q)\/A/, "corrected report"],
  [/^NT 10/, "report will be late"],
  [/^15-/, "ends its SEC reporting"],
  [/^6-K/, "foreign company's news"],
];

export interface LaterFiling {
  readonly filing: SecFiling;
  readonly about: readonly string[];
}

/** Said to investors only: a deal can be announced this way, but so are talks and slides. */
const SHOWN_ITEM = "7.01";
export const SHOWN = "told investors";
/** A headline about buying, selling, borrowing or shares. */
const DEAL_NEWS = /\b(acqui(re|res|red|ring|sition)|merger?|divest\w*|to (sell|buy|purchase)|(agree\w*|completes?|completed|closes?|closing|announces?)\b.{0,40}\b(sale|purchase) of|offering|private placement|senior notes|convertible|credit (facility|agreement)|refinanc\w*|term loan|repurchase|buy-?back|tender offer|special dividend|spin-?off|joint venture|redemption|redeem)\b/i;
export const isDealNews = (words: string): boolean => DEAL_NEWS.test(words);
/** States an amount of money or shares. */
export const hasAmount = (quote: string): boolean => AMOUNT.test(quote);

/** What a company filed after its balance day that may change its shares or debts, newest first. */
export function laterFilings(filings: readonly SecFiling[], balanceDay: PlainDate, report: string): LaterFiling[] {
  return filings.flatMap((filing) => {
    if (filing.filingDate <= balanceDay || filing.accessionNumber === report) return [];
    const about = /^8-K/.test(filing.form) ? eventsOf(filing.items) : OFFER_FORMS.filter(([form]) => form.test(filing.form)).map(([, words]) => words);
    return about.length > 0 ? [{ filing, about }] : [];
  });
}

function eventsOf(items: readonly string[]): string[] {
  const events = items.flatMap((i) => EVENT_ITEMS[i] ?? []);
  // Results have a tool of their own, so slides shown with them are not news of a deal.
  return events.length === 0 && items.includes(SHOWN_ITEM) && !items.includes("2.02") ? [SHOWN] : events;
}

export interface Quote {
  readonly about: string;
  readonly quote: string;
}

interface Sign {
  readonly about: string;
  readonly sign: RegExp;
  /** Left out: the same words about what might happen, or about something else. */
  readonly not?: RegExp;
}
/** Risk factors say all of this could happen; only what did is wanted. */
const COULD_HAPPEN = /\b(could|may|might|would) (be|become|result|have|also|not)\b|\bhave often been\b|\bif (we|not)\b/i;
/** Money coming in from a business sold, pay, and share counts that hang on a price. */
const PURCHASE_NOT_OWED = /\b(we|company) (may|will|could|are entitled to|is entitled to|expects? to) (also )?receive\b|\breceivable\b|\bearn-?out shares\b|\bpro forma\b|\b(and|which) (was|were) (fully )?paid in\b|\bdeferred (compensation|revenue)\b/i;
const REPORT_SIGNS: readonly Sign[] = [
  { about: "warrants already paid for", sign: /\bpre-?funded warrants?\b.{0,250}\d|\d.{0,250}\bpre-?funded warrants?\b/i },
  { about: "share split or consolidation", sign: /\b(reverse (stock|share) split|share consolidation|\w+-for-\w+ (stock|share) split)\b/i },
  { about: "may not last a year", sign: /\bsubstantial doubt\b/i, not: /\b(no|not raise|alleviated?)\b/i },
  { about: "loan terms broken or waived", sign: /\b(was|were|is|are) not in compliance with\b[^.]{0,120}\b(covenants?|credit|loan|indenture)|\b(obtained|received|granted) (a |an )?(\w+ )?waivers?\b|\blenders? (agreed to )?waived?\b/i, not: COULD_HAPPEN },
  { about: "class action", sign: /\bclass action\b.*\b(filed|named|v\.|captioned|settle\w*)|\b(filed|named|v\.|captioned|settle\w*)\b.*\bclass action\b/i, not: COULD_HAPPEN },
  { about: "shareholder rights plan", sign: /\b(stockholder|shareholder)s?['’]? rights plan\b|\bpreferred (share|stock) purchase right\b|\bpoison pill\b/i, not: COULD_HAPPEN },
  { about: "receivables sold", sign: /\b(receivables? (purchase|securitization|sales?) (agreement|facility|program)|factoring (agreement|arrangement|facility))\b/i },
  // Often in words alone: the tags give what was agreed, not what is left.
  { about: "purchase price still to pay", sign: /(?=.*[$€£]\s?\d[\d.,]*(,\d{3}| (thousand|million|billion))\b)(?=.*\b(remain\w*|unpaid|payable|due|will (also )?pay|installments?|instalments?|to be paid|owed)\b).*\b(deferred (purchase |cash |acquisition )?(consideration|payments?|purchase price)|holdback)\b/i, not: PURCHASE_NOT_OWED },
  { about: "more to pay if a bought business does well", sign: /(?=.*[$€£]\s?\d[\d.,]*(,\d{3}| (thousand|million|billion))\b)(?=.*\b(up to|maximum|as much as|remain\w*|fair value|payable|liabilit(y|ies)|will (also )?pay)\b).*\b(earn-?outs?|contingent consideration)\b/i, not: PURCHASE_NOT_OWED },
];
const QUOTES_A_SIGN = 2;

/** Quotes from a report on what its tagged figures leave out: sentences before table rows. */
export function reportQuotes(lines: readonly string[]): Quote[] {
  return REPORT_SIGNS.flatMap(({ about, sign, not }) => {
    const [prose, rows] = [new Set<string>(), new Set<string>()];
    for (const line of lines) {
      const list = line.includes(" | ") ? rows : prose;
      if (list.size === QUOTES_A_SIGN || line.length < 30) continue;
      const said = sentences(line).find((x) => sign.test(x) && !not?.test(x));
      if (said) list.add(aroundMatch(said, sign.exec(said)!.index));
    }
    return [...prose, ...rows].slice(0, QUOTES_A_SIGN).map((quote) => ({ about, quote }));
  });
}

const DEAL = /\b(sold|sell(ing)?|issu(ed?|ance)|sales?|purchased?|repurchased?|repurchases|offer(ing)?|notes?|loans?|credit|dr[ea]w|borrow(ed|ings?)?|warrants?|split|consolidat\w+|acqui\w+|merger|dividends?|tender\w*|redeem\w*|redemption|convert\w*|conversion|prepa(y|id)\w*|receive[ds]?|pa(y|id))\b/i;
const AMOUNT = /(\$|€|£|¥)\s?\d|\b\d[\d,.]*\s+(million|billion|shares|warrants)\b|\b(\d+|one)-for-\w+/i;
const BOILERPLATE = /\bpar value\b.*\bper share$|forward-looking|qualified in (its|their) entirety|emerging growth|check mark|Commission File|exhibit (no|number)|denominations? (of|thereof)|registration fee/i;
const QUOTES_A_FILING = 3;
/** A prospectus says on its first pages what is sold; the rest is terms. */
const PROSPECTUS_LINES = 150;
const ITEM = /^Item\s*\d+\.\d+/i;
const LAST_ITEM = /^Item\s*9\.01|^SIGNATURES?$/i;

/** What a later filing says: how its first item opens, then the sentences that state amounts of shares or money. */
export function dealQuotes(form: string, lines: readonly string[]): string[] {
  const out = new Set<string>();
  let body = lines.slice(0, PROSPECTUS_LINES);
  if (/^8-K/.test(form)) {
    const start = lines.findIndex((l) => ITEM.test(l));
    if (start !== -1) {
      const end = lines.findIndex((l, i) => i > start && LAST_ITEM.test(l));
      body = lines.slice(start, end === -1 ? undefined : end);
      const opening = body.find((l) => l.length > 80 && !ITEM.test(l) && !/^The (information|disclosure)\b.*\bincorporated\b/i.test(l));
      if (opening) out.add(aroundMatch(opening, 0));
    }
  }
  for (const said of body.filter((l) => !l.includes(" | ")).flatMap(sentences)) {
    if (out.size === QUOTES_A_FILING) break;
    const m = AMOUNT.exec(said);
    if (m && said.length >= 40 && DEAL.test(said) && !BOILERPLATE.test(said) && ![...out].some((q) => q.includes(said))) out.add(aroundMatch(said, m.index));
  }
  return [...out];
}

/** The amounts in a press release about a deal, after its headline. */
export function releaseQuotes(headline: string, lines: readonly string[]): string[] {
  return [headline, ...dealQuotes("EX-99", lines.slice(0, RELEASE_LINES)).filter((q) => !headline.includes(q))].slice(0, QUOTES_A_FILING);
}
/** The rest of a release is about the company and its warnings. */
const RELEASE_LINES = 40;

/** Says a share split or consolidation, so that a price or count from before it is on the old footing. */
export const SPLIT_WORDS = /\b(reverse (stock|share) split|forward (stock|share) split|share consolidation|(one|\d+)-for-(\w+)( \([^)]*\))? (reverse |forward )?(stock|share)? ?split|1:\d+ (reverse )?split)\b/i;
