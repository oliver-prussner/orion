import { z } from "zod";
import { daysBetween, FOREIGN_SHARE_LABEL, plainDate, SEC_REVENUE_TAGS, toDecimal, totalRevenueTag, type Decimal, type StandardLineCode } from "@/core/finance";
import { ProviderError } from "../errors";
import { fetchProviderText, type HttpOptions } from "../http";
import { fetchRawFirst, type RawResponseStore } from "../raw-store";
import type {
  FinancialStatement,
  FundamentalsProvider,
  ProviderResult,
  ProviderSymbol,
  RawResponse,
  StatementLineItem,
  StatementType,
} from "../types";
import { validateStatements } from "../validation";
import { saysNoBorrowings, type DebtFact } from "./sec-no-debt";

/**
 * US annual financial statements from SEC EDGAR XBRL "company facts". Free, no
 * key, public domain. The provider symbol is the company's CIK (e.g. "21344").
 *
 * Companies tag the same line with different US-GAAP concepts, and some stop
 * using a concept (Apple's last `Revenues` fact is from 2018). Each line below
 * lists the concepts to try in order; for every fiscal year the first concept
 * with a value wins, and among duplicate facts the most recent filing wins.
 * Only full fiscal years from 10-K filings in US dollars are read.
 */
export const SEC_PROVIDER_ID = "sec-edgar";
/** Raw-store key of a company facts response: this prefix plus the 10-digit CIK. */
export const SEC_COMPANY_FACTS_KEY_PREFIX = "companyfacts/";
/** A CIK as SEC writes it in URLs: ten digits. */
export const paddedCik = (cik: string) => cik.padStart(10, "0");

interface LineDefinition {
  /** Orion standard line code (core/finance STANDARD_LINES). */
  readonly code: StandardLineCode;
  readonly label: string;
  readonly statement: StatementType;
  /**
   * Tried in order; for each fiscal year the first with a value wins. An array
   * alternative adds its concepts' values and needs its first concept present.
   */
  readonly concepts: readonly (string | readonly string[])[];
  /** XBRL unit of the facts: US dollars, or a share count. */
  readonly unit?: "USD" | "shares";
}

/**
 * When SEC_LINES last changed. Companies read before this are read once more
 * (sync-statements), so years already stored gain the new lines without
 * waiting for the next annual report. Move it forward with every change.
 */
export const SEC_LINES_CHANGED_AT = new Date("2027-01-02T15:16:00Z");

export const SEC_LINES: readonly LineDefinition[] = [
  { statement: "income", code: "revenue", label: "Revenue", concepts: [...SEC_REVENUE_TAGS, "SalesRevenueNet"] },
  { statement: "income", code: "cost_of_revenue", label: "Cost of revenue", concepts: ["CostOfGoodsAndServicesSold", "CostOfRevenue"] },
  { statement: "income", code: "operating_income", label: "Operating income", concepts: ["OperatingIncomeLoss"] },
  // Filled below: several tags, and the depreciation line can already hold it.
  { statement: "income", code: "impairment", label: "Write-downs of assets (impairments)", concepts: [] },
  { statement: "income", code: "interest_expense", label: "Interest expense", concepts: ["InterestExpense", "InterestExpenseNonoperating", "InterestExpenseDebt", "InterestAndDebtExpense", "InterestExpenseOperating"] },
  {
    statement: "income",
    code: "pretax_income",
    label: "Income before income taxes",
    concepts: [
      "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
      "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments",
    ],
  },
  { statement: "income", code: "income_tax", label: "Income taxes", concepts: ["IncomeTaxExpenseBenefit"] },
  { statement: "income", code: "net_income", label: "Net income attributable to shareholders", concepts: ["NetIncomeLoss", "ProfitLoss"] },
  { statement: "income", code: "discontinued_operations", label: "Income from discontinued operations, after tax", concepts: ["IncomeLossFromDiscontinuedOperationsNetOfTaxAttributableToReportingEntity", "IncomeLossFromDiscontinuedOperationsNetOfTax"] },
  { statement: "income", code: "diluted_shares", label: "Diluted weighted average shares", concepts: ["WeightedAverageNumberOfDilutedSharesOutstanding"], unit: "shares" },
  { statement: "balance_sheet", code: "cash", label: "Cash and cash equivalents", concepts: ["CashAndCashEquivalentsAtCarryingValue"] },
  // Filled below: the tag changes from year to year, and sometimes only the next quarterly report gives it.
  { statement: "balance_sheet", code: "short_term_investments", label: "Short-term investments and marketable securities", concepts: [] },
  { statement: "balance_sheet", code: "current_assets", label: "Total current assets", concepts: ["AssetsCurrent"] },
  { statement: "balance_sheet", code: "total_assets", label: "Total assets", concepts: ["Assets"] },
  { statement: "balance_sheet", code: "current_liabilities", label: "Total current liabilities", concepts: ["LiabilitiesCurrent"] },
  {
    statement: "balance_sheet",
    code: "current_debt",
    label: "Current debt (short-term borrowings, commercial paper and current maturities)",
    concepts: [
      "DebtCurrent",
      ["LongTermDebtCurrent", "CommercialPaper", "ShortTermBorrowings", "OtherShortTermBorrowings"],
      ["LongTermDebtAndCapitalLeaseObligationsCurrent", "CommercialPaper", "ShortTermBorrowings", "OtherShortTermBorrowings"],
    ],
  },
  { statement: "balance_sheet", code: "long_term_debt", label: "Long-term debt", concepts: ["LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations"] },
  { statement: "balance_sheet", code: "total_liabilities", label: "Total liabilities", concepts: ["Liabilities"] },
  {
    statement: "balance_sheet",
    code: "shareholders_equity",
    label: "Shareholders' equity",
    concepts: ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
  },
  // Filled below: what is owed on finance leases, unless the debt lines already hold it (D-153).
  { statement: "balance_sheet", code: "finance_leases", label: "Finance leases", concepts: [] },
  // Filled below: the tags for it add up (D-150).
  { statement: "balance_sheet", code: "other_equity_claims", label: "Minority interests and redeemable preferred shares", concepts: [] },
  { statement: "cash_flow", code: "operating_cash_flow", label: "Net cash from operating activities", concepts: ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"] },
  {
    statement: "cash_flow",
    code: "depreciation_amortization",
    label: "Depreciation and amortization",
    concepts: [
      "DepreciationDepletionAndAmortization",
      "DepreciationAndAmortization",
      "DepreciationAmortizationAndAccretionNet",
      // Microsoft tags its cash flow line itself and gives the two parts in the notes.
      ["Depreciation", "AmortizationOfIntangibleAssets"],
    ],
  },
  { statement: "cash_flow", code: "capital_expenditure", label: "Purchases of property, plant and equipment", concepts: ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets", "PaymentsForCapitalImprovements", "PaymentsToAcquireOtherPropertyPlantAndEquipment", "PaymentsToAcquireMachineryAndEquipment", "PaymentsToAcquireOilAndGasPropertyAndEquipment", "PaymentsToExploreAndDevelopOilAndGasProperties"] },
  // Filled below, only beside the property tag: the other capital expenditure tags can already include software.
  { statement: "cash_flow", code: "other_capital_expenditure", label: "Capitalized software and other intangible assets", concepts: [] },
  { statement: "cash_flow", code: "dividends_paid", label: "Dividends paid", concepts: ["PaymentsOfDividends", "PaymentsOfDividendsCommonStock"] },
];

/** Read only to check the share count; a company with a loss often files the second instead of the first (D-149). */
const EARNINGS_PER_SHARE_TAGS = ["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted", "EarningsPerShareBasic"] as const;
/** The company filed the count in thousands or millions, tagged as whole shares (D-149). */
const SHARES_CORRECTED_LABEL = "Diluted shares (filed in thousands or millions, corrected from earnings per share)";

const PROPERTY_TAG = "PaymentsToAcquirePropertyPlantAndEquipment";
/** Tags for the same line, spending on software; the first one a company uses is read. */
const SOFTWARE_TAGS = ["PaymentsToDevelopSoftware", "PaymentsForSoftware", "PaymentsToAcquireSoftware"] as const;

/** Tags for investments a company can sell within a year, the plainest first; the first one it uses for a year is read (D-098). */
const SHORT_TERM_INVESTMENT_TAGS = ["ShortTermInvestments", "MarketableSecuritiesCurrent", "DebtSecuritiesCurrent", "AvailableForSaleSecuritiesDebtSecuritiesCurrent", "AvailableForSaleSecuritiesCurrent"] as const;

/**
 * One in ten larger companies gives no cash line SEC can read, only the cash flow statement's total, which holds
 * restricted cash too (D-133). The restricted cash a company names comes off it.
 */
const CASH_TOTAL_TAG = "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents";
const RESTRICTED_CASH_TAGS = ["RestrictedCashAndCashEquivalentsAtCarryingValue", "RestrictedCashCurrent", "RestrictedCashNoncurrent", "RestrictedCashAndCashEquivalentsNoncurrent", "RestrictedCash", "RestrictedCashAndCashEquivalents"] as const;
const CASH_TOTAL_LABEL = "Cash, from the cash flow statement (may hold some restricted cash)";

/** Interest a company paid during the year, from its cash flow notes; read only when it gives no interest expense (D-103). */
const INTEREST_PAID_TAGS = ["InterestPaidNet", "InterestPaid"] as const;
export const INTEREST_PAID_LABEL = "Interest paid in cash (no interest expense is given)";

const PRETAX_WORKED_OUT_LABEL = "Income before income taxes (worked out by Orion from the parts the company gives)";

const NO_BORROWINGS_LABEL = "None reported (nothing in the accounts points to borrowings)";

/** Tags for write-downs of a company's own assets (D-107). One can be the total of others, so only the largest is read. */
export const IMPAIRMENT_TAGS = [
  "GoodwillAndIntangibleAssetImpairment", "GoodwillImpairmentLoss", "AssetImpairmentCharges", "ImpairmentOfLongLivedAssetsHeldForUse", "ImpairmentOfIntangibleAssetsExcludingGoodwill",
  "ImpairmentOfIntangibleAssetsIndefinitelivedExcludingGoodwill", "ImpairmentOfIntangibleAssetsFinitelived", "OperatingLeaseImpairmentLoss",
] as const;

/** Tags for one kind of long-term borrowing each, read when a company gives no tag for the whole (D-102). */
const LONG_TERM_DEBT_PARTS = [
  "ConvertibleLongTermNotesPayable", "ConvertibleNotesPayableNoncurrent", "ConvertibleDebtNoncurrent", "SeniorLongTermNotes", "LongTermNotesPayable", "LongTermNotesAndLoans", "LongTermLoansPayable",
  "LongTermLoansFromBank", "LongTermLineOfCredit", "SecuredLongTermDebt", "UnsecuredLongTermDebt", "OtherLongTermDebtNoncurrent",
] as const;

/** Every SEC tag read for these lines, for the checks in scripts/backtest. */
export function secLineTags(codes: readonly StandardLineCode[]): string[] {
  return [...new Set([...SEC_LINES.filter((l) => codes.includes(l.code)).flatMap((l) => l.concepts.flat()), ...(codes.includes("long_term_debt") ? ["LongTermDebt", ...LONG_TERM_DEBT_PARTS] : [])])];
}

const fact = z.object({
  start: z.string().optional(),
  end: z.string(),
  val: z.number(),
  accn: z.string(),
  fy: z.number().nullable().optional(),
  fp: z.string().nullable().optional(),
  form: z.string(),
  filed: z.string(),
});
type Fact = z.infer<typeof fact>;

const companyFacts = z.object({
  // SEC writes newer companies' CIK as text with leading zeros.
  cik: z.union([z.number(), z.string().regex(/^\d{1,10}$/)]),
  entityName: z.string(),
  facts: z.object({
    "us-gaap": z.record(z.string(), z.object({ units: z.record(z.string(), z.array(fact)) })).optional(),
  }),
});

/** Annual reports: US companies file 10-K, foreign ones 20-F or, from Canada, 40-F. Only figures in US dollars and US GAAP are read. */
const ANNUAL_FORMS: ReadonlySet<string> = new Set(["10-K", "20-F", "40-F"]);
const ANNUAL_MIN_DAYS = 350;
const ANNUAL_MAX_DAYS = 380;

function isAnnual(f: Fact, balance: boolean): boolean {
  if (!ANNUAL_FORMS.has(f.form) || f.fp !== "FY") return false;
  if (f.start === undefined) return balance; // A balance is on a date; a year's total has a start.
  const days = daysBetween(plainDate(f.start), plainDate(f.end));
  return days >= ANNUAL_MIN_DAYS && days <= ANNUAL_MAX_DAYS;
}

/** The company's fiscal-year label for each period end, taken from the 10-K whose main period it is. */
function fiscalYearLabels(facts: readonly Fact[]): Map<string, string> {
  const primaryEnd = new Map<string, { end: string; fy: number | null }>();
  for (const f of facts) {
    const current = primaryEnd.get(f.accn);
    if (!current || f.end > current.end) primaryEnd.set(f.accn, { end: f.end, fy: f.fy ?? null });
  }
  const labels = new Map<string, string>();
  for (const { end, fy } of primaryEnd.values()) {
    if (fy !== null) labels.set(end, `FY${fy}`);
  }
  return labels;
}

/** Added to the label when the amount comes from the balance sheet's own sum, not from a tag. */
export const WORKED_OUT_CLAIMS = " (worked out: total assets less liabilities and shareholders' equity)";

/**
 * What a balance sheet holds between its liabilities and its shareholders'
 * equity when that is more than the tags say, or null (D-198). A balance sheet
 * always adds up, and some companies put redeemable preferred shares there
 * under a tag of their own, which SEC's company facts leave out. No equity at
 * all means the accounts of a business before it listed: that gap is its owners' own.
 */
export function untaggedClaims(assets: Decimal | undefined, liabilities: Decimal | undefined, equity: Decimal | undefined, tagged: Decimal): Decimal | null {
  if (!assets?.greaterThan(0) || !liabilities || !equity || equity.isZero()) return null;
  const between = assets.minus(liabilities).minus(equity);
  return between.minus(tagged).greaterThan(assets.times("0.01")) ? between : null;
}

/** Every US dollar figure for one year, whichever report gives it: balances at its end and totals over it. */
function* yearFacts(gaap: Record<string, { units: Record<string, Fact[]> }>, end: string): Generator<DebtFact> {
  for (const [tag, { units }] of Object.entries(gaap)) {
    for (const f of units.USD ?? []) {
      if (f.end !== end) continue;
      if (f.start === undefined || daysBetween(plainDate(f.start), plainDate(f.end)) >= ANNUAL_MIN_DAYS) yield { tag, start: f.start, end, val: f.val };
    }
  }
}

export function parseSecCompanyFacts(raw: Pick<RawResponse, "body">): FinancialStatement[] {
  let parsed: z.infer<typeof companyFacts>;
  try {
    parsed = companyFacts.parse(JSON.parse(raw.body));
  } catch (error) {
    throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", `company facts did not match the expected shape: ${error instanceof z.ZodError ? error.issues.slice(0, 2).map((i) => `${i.path.join(".")} ${i.message}`).join("; ") : "not JSON"}`, { cause: error });
  }
  const gaap = parsed.facts["us-gaap"] ?? {};
  const annualFacts = (concept: string, statement: StatementType, unit: "USD" | "shares" = "USD") => (gaap[concept]?.units[unit] ?? []).filter((f) => isAnnual(f, statement === "balance_sheet"));
  const labels = fiscalYearLabels(SEC_LINES.flatMap((line) => line.concepts.flat().flatMap((c) => annualFacts(c, line.statement, line.unit))));

  // statement type -> period end -> { start, items by code }
  const periods = new Map<StatementType, Map<string, { start: string; items: Map<string, StatementLineItem> }>>();
  for (const line of SEC_LINES) {
    for (const alternative of line.concepts) {
      // An alternative is one concept, or several whose values are added (e.g. current maturities + commercial
      // paper). The first concept anchors it: a year counts only when that concept has a value, so a partial
      // sum never hides a later, complete alternative.
      const parts = typeof alternative === "string" ? [alternative] : alternative;
      const sums = new Map<string, { start: string; value: Decimal }>();
      for (const concept of parts) {
        const latestByPeriod = new Map<string, Fact>();
        for (const f of annualFacts(concept, line.statement, line.unit)) {
          const previous = latestByPeriod.get(f.end);
          if (!previous || f.filed > previous.filed) latestByPeriod.set(f.end, f);
        }
        for (const [end, f] of latestByPeriod) {
          const current = sums.get(end);
          const value = toDecimal(String(f.val));
          // Some tag one amount twice: as loans due within a year, and as the part of long-term debt due then.
          if (line.code === "current_debt" && current?.value.equals(value)) continue;
          sums.set(end, { start: current?.start ?? f.start ?? end, value: current ? current.value.plus(value) : value });
        }
      }
      const anchored = [...sums].filter(([end]) => annualFacts(parts[0]!, line.statement, line.unit).some((f) => f.end === end));
      for (const [end, sum] of anchored) {
        const byEnd = periods.get(line.statement) ?? new Map();
        periods.set(line.statement, byEnd);
        const period = byEnd.get(end) ?? { start: sum.start, items: new Map<string, StatementLineItem>() };
        byEnd.set(end, period);
        if (!period.items.has(line.code)) {
          period.items.set(line.code, { label: line.label, code: line.code, value: sum.value });
        }
      }
    }
  }

  const filed = (tag: string, statement: StatementType, end: string) => {
    const facts = annualFacts(tag, statement).filter((f) => f.end === end);
    return facts.length ? toDecimal(String(facts.reduce((a, b) => (b.filed > a.filed ? b : a)).val)) : undefined;
  };
  // A company can file two revenue tags for a year; the total is not always the first (D-078).
  for (const [end, period] of periods.get("income") ?? []) {
    const tag = totalRevenueTag((x) => filed(x, "income", end));
    const item = period.items.get("revenue");
    if (tag && item) period.items.set("revenue", { ...item, value: filed(tag, "income", end)! });
  }
  // Write-downs, added back in EBITDA (D-101, D-107), unless the depreciation line jumped by as much: then it already holds them.
  for (const [end, period] of periods.get("income") ?? []) {
    const largest = IMPAIRMENT_TAGS.map((tag) => filed(tag, "income", end)).filter((v): v is Decimal => v !== undefined && v.greaterThan(0)).reduce<Decimal | null>((a, b) => (a && a.greaterThan(b) ? a : b), null);
    if (!largest) continue;
    const cashFlow = periods.get("cash_flow");
    const depreciation = cashFlow?.get(end)?.items.get("depreciation_amortization")?.value;
    const priorEnd = [...(cashFlow?.keys() ?? [])].find((e) => { const days = daysBetween(plainDate(e), plainDate(end)); return days >= ANNUAL_MIN_DAYS && days <= ANNUAL_MAX_DAYS; });
    const before = priorEnd && cashFlow?.get(priorEnd)?.items.get("depreciation_amortization")?.value;
    if (depreciation && before && largest.greaterThan(before.times("0.3")) && depreciation.greaterThanOrEqualTo(before.plus(largest).times("0.9"))) continue;
    period.items.set("impairment", { label: SEC_LINES.find((l) => l.code === "impairment")!.label, code: "impairment", value: largest });
  }
  // One in twenty gives the profit after tax and the tax, but not the profit before it (D-148).
  for (const [end, period] of periods.get("income") ?? []) {
    const at = (tag: string) => filed(tag, "income", end);
    if (period.items.has("pretax_income")) continue;
    const [home, abroad] = [at("IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic"), at("IncomeLossFromContinuingOperationsBeforeIncomeTaxesForeign")];
    const tax = period.items.get("income_tax")?.value;
    const after = at("IncomeLossFromContinuingOperations") ?? (at("ProfitLoss") ?? at("NetIncomeLoss"))?.minus(at("IncomeLossFromDiscontinuedOperationsNetOfTax") ?? 0);
    const value = home && abroad ? home.plus(abroad) : after && tax ? after.plus(tax) : null;
    if (value) period.items.set("pretax_income", { label: PRETAX_WORKED_OUT_LABEL, code: "pretax_income", value });
  }
  // Most give interest expense only inside a net figure, but nearly all say what interest they paid (D-103).
  for (const [end, period] of periods.get("income") ?? []) {
    if (period.items.has("interest_expense")) continue;
    const paid = INTEREST_PAID_TAGS.map((tag) => filed(tag, "income", end)).find((v) => v !== undefined);
    if (paid && !paid.isNegative()) period.items.set("interest_expense", { label: INTEREST_PAID_LABEL, code: "interest_expense", value: paid });
  }
  // Some give long-term debt only with the part due within a year in it (D-081). That part is current debt, so it comes off.
  for (const [end, period] of periods.get("balance_sheet") ?? []) {
    const total = filed("LongTermDebt", "balance_sheet", end);
    if (!total || period.items.has("long_term_debt")) continue;
    const dueWithinYear = filed("LongTermDebtCurrent", "balance_sheet", end) ?? filed("LongTermDebtAndCapitalLeaseObligationsCurrent", "balance_sheet", end) ?? toDecimal(0);
    if (dueWithinYear.greaterThan(total)) continue;
    period.items.set("long_term_debt", { label: SEC_LINES.find((l) => l.code === "long_term_debt")!.label, code: "long_term_debt", value: total.minus(dueWithinYear) });
  }

  // Others give no whole at all, only the one kind they have, such as convertible notes (D-102). Several kinds are left
  // missing: they often overlap (a note can be both senior and unsecured), so neither their sum nor the largest is safe.
  for (const [end, period] of periods.get("balance_sheet") ?? []) {
    if (period.items.has("long_term_debt") || filed("LongTermDebt", "balance_sheet", end)) continue;
    const parts = LONG_TERM_DEBT_PARTS.map((tag) => filed(tag, "balance_sheet", end)).filter((v): v is Decimal => v !== undefined && v.greaterThan(0));
    if (parts.length !== 1) continue;
    const [liabilities, dueSoon] = [period.items.get("total_liabilities")?.value, period.items.get("current_liabilities")?.value];
    // More than everything due after a year means the tag counts something else.
    if (liabilities && dueSoon && parts[0]!.greaterThan(liabilities.minus(dueSoon))) continue;
    period.items.set("long_term_debt", { label: SEC_LINES.find((l) => l.code === "long_term_debt")!.label, code: "long_term_debt", value: parts[0]! });
  }

  // A company with no borrowings mostly gives no line for them. Banks and insurers, which have no current liabilities, are left out.
  for (const [end, period] of periods.get("balance_sheet") ?? []) {
    const assets = period.items.get("total_assets")?.value;
    if (period.items.has("current_debt") || period.items.has("long_term_debt") || !assets || !period.items.has("current_liabilities") || !periods.get("cash_flow")?.has(end)) continue;
    if (!saysNoBorrowings(yearFacts(gaap, end), assets)) continue;
    for (const code of ["current_debt", "long_term_debt"] as const) period.items.set(code, { label: NO_BORROWINGS_LABEL, code, value: toDecimal(0) });
  }

  // Software a company builds or buys is often its own line (D-095). It counts only when capital expenditure is
  // the plain property line; "productive assets" and the like can already hold it, and it must not count twice.
  for (const [end, period] of periods.get("cash_flow") ?? []) {
    if (!filed(PROPERTY_TAG, "cash_flow", end)) continue;
    const software = SOFTWARE_TAGS.map((tag) => filed(tag, "cash_flow", end)).find((v) => v !== undefined);
    const intangibles = filed("PaymentsToAcquireIntangibleAssets", "cash_flow", end);
    if (!software && !intangibles) continue;
    const code = "other_capital_expenditure";
    period.items.set(code, { label: SEC_LINES.find((l) => l.code === code)!.label, code, value: (software ?? toDecimal(0)).plus(intangibles ?? toDecimal(0)) });
  }

  for (const [end, period] of periods.get("balance_sheet") ?? []) {
    const total = period.items.has("cash") ? undefined : filed(CASH_TOTAL_TAG, "balance_sheet", end);
    const current = period.items.get("current_assets")?.value;
    // Without current assets it is mostly a bank or insurer, whose cash is not spare.
    if (!total || !current) continue;
    const value = RESTRICTED_CASH_TAGS.reduce((n, tag) => n.minus(filed(tag, "balance_sheet", end) ?? 0), total);
    if (value.isNegative() || value.greaterThan(current)) continue;
    period.items.set("cash", { label: CASH_TOTAL_LABEL, code: "cash", value });
  }

  // Money kept in short-term investments counts with cash (D-098). A year's balance under a new tag is sometimes
  // given only as the comparison in the next quarterly report, so that is used when no annual report has it.
  for (const [end, period] of periods.get("balance_sheet") ?? []) {
    const cash = period.items.get("cash")?.value;
    const current = period.items.get("current_assets")?.value;
    if (!cash || !current) continue;
    const later = (tag: string) => {
      const facts = (gaap[tag]?.units.USD ?? []).filter((f) => f.start === undefined && f.end === end);
      return facts.length ? toDecimal(String(facts.reduce((a, b) => (b.filed > a.filed ? b : a)).val)) : undefined;
    };
    const first = (read: (tag: string) => Decimal | undefined) => SHORT_TERM_INVESTMENT_TAGS.map(read).find((v) => v !== undefined);
    const value = first((tag) => filed(tag, "balance_sheet", end)) ?? first(later);
    // More than current assets can hold beside the cash means the tag counts something else.
    if (!value || value.isNegative() || cash.plus(value).greaterThan(current)) continue;
    const code = "short_term_investments";
    period.items.set(code, { label: SEC_LINES.find((l) => l.code === code)!.label, code, value });
  }

  // Finance leases are owed like a loan (D-153). Debt lines read from a tag that holds leases already count them.
  for (const [end, period] of periods.get("balance_sheet") ?? []) {
    const at = (tag: string) => filed(tag, "balance_sheet", end);
    const holdsLeases = (code: string, tag: string) => { const [stored, withLeases] = [period.items.get(code)?.value, at(tag)]; return stored !== undefined && withLeases !== undefined && stored.greaterThanOrEqualTo(withLeases) && !withLeases.isZero(); };
    const later = holdsLeases("long_term_debt", "LongTermDebtAndCapitalLeaseObligations");
    const soon = holdsLeases("current_debt", "LongTermDebtAndCapitalLeaseObligationsCurrent");
    const [dueSoon, dueLater, total] = [at("FinanceLeaseLiabilityCurrent"), at("FinanceLeaseLiabilityNoncurrent"), at("FinanceLeaseLiability")];
    const zero = toDecimal(0);
    const owed = dueLater !== undefined || (dueSoon !== undefined && total === undefined) ? (soon ? zero : dueSoon ?? zero).plus(later ? zero : dueLater ?? zero) : later || soon ? undefined : total;
    if (owed?.greaterThan(0)) period.items.set("finance_leases", { label: SEC_LINES.find((l) => l.code === "finance_leases")!.label, code: "finance_leases", value: owed });
  }

  // What outside owners and preferred holders have, between liabilities and the parent's equity (D-150).
  for (const [end, period] of periods.get("balance_sheet") ?? []) {
    const at = (tag: string) => filed(tag, "balance_sheet", end);
    const minority = filed("StockholdersEquity", "balance_sheet", end) ? at("MinorityInterest") : undefined;
    const held = [minority, at("RedeemableNoncontrollingInterestEquityCarryingAmount"), at("TemporaryEquityCarryingAmountAttributableToParent") ?? at("TemporaryEquityCarryingAmount")].filter((v): v is Decimal => v !== undefined && !v.isZero());
    const label = SEC_LINES.find((l) => l.code === "other_equity_claims")!.label;
    const tagged = held.reduce((a, b) => a.plus(b), toDecimal(0));
    const between = untaggedClaims(at("Assets"), at("Liabilities"), at("StockholdersEquity") ?? at("StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"), tagged);
    if (between) period.items.set("other_equity_claims", { label: `${label}${WORKED_OUT_CLAIMS}`, code: "other_equity_claims", value: between });
    else if (held.length) period.items.set("other_equity_claims", { label, code: "other_equity_claims", value: tagged });
  }

  // Some reports give the share count in thousands but tag it as whole shares (D-149). Profit over earnings per share shows it.
  for (const [end, period] of periods.get("income") ?? []) {
    const shares = period.items.get("diluted_shares");
    const profit = period.items.get("net_income")?.value;
    const eps = (EARNINGS_PER_SHARE_TAGS.map((tag) => (gaap[tag]?.units["USD/shares"] ?? []).filter((f) => f.end === end && isAnnual(f, false))).find((facts) => facts.length > 0) ?? []).reduce<Fact | undefined>((a, b) => (a && a.filed >= b.filed ? a : b), undefined);
    if (!shares || !profit || !eps?.val || !shares.value.greaterThan(0)) continue;
    const times = profit.dividedBy(String(eps.val)).dividedBy(shares.value);
    // Rounded earnings per share and preferred dividends move this a little, never by hundreds of times.
    const scale = [1_000, 1_000_000].find((x) => times.greaterThan(x / 2) && times.lessThan(x * 2));
    if (scale) period.items.set("diluted_shares", { ...shares, label: SHARES_CORRECTED_LABEL, value: shares.value.times(scale) });
  }

  // A foreign company's count is of ordinary shares, which its US-listed share may not equal (foreign-shares.ts).
  for (const [end, period] of periods.get("income") ?? []) {
    const shares = period.items.get("diluted_shares");
    const facts = SEC_LINES.filter((l) => l.code === "diluted_shares").flatMap((l) => l.concepts.flat().flatMap((c) => annualFacts(c, "income", "shares"))).filter((f) => f.end === end);
    if (shares && facts.some((f) => f.form === "20-F")) period.items.set("diluted_shares", { ...shares, label: FOREIGN_SHARE_LABEL });
  }

  const statements: FinancialStatement[] = [];
  for (const [type, byEnd] of periods) {
    for (const [end, period] of byEnd) {
      statements.push({
        type,
        fiscalPeriod: labels.get(end) ?? `FY${end.slice(0, 4)}`,
        periodStart: plainDate(period.start),
        periodEnd: plainDate(end),
        periodLength: "annual",
        accountingStandard: "us_gaap",
        currency: "USD",
        unit: toDecimal(1),
        lineItems: SEC_LINES.filter((line) => period.items.has(line.code)).map((line) => period.items.get(line.code)!),
      });
    }
  }
  const order: StatementType[] = ["income", "balance_sheet", "cash_flow"];
  statements.sort((a, b) => a.periodEnd.localeCompare(b.periodEnd) || order.indexOf(a.type) - order.indexOf(b.type));
  return validateStatements(SEC_PROVIDER_ID, statements);
}

/** Income lines read for single quarters (D-109). */
const QUARTER_CODES: ReadonlySet<StandardLineCode> = new Set(["revenue", "operating_income", "net_income"]);
/** Quarters older than this before the newest one are not stored: enough for growth on a year earlier in each of the last two years. */
const QUARTER_HISTORY_DAYS = 1140;
const QUARTER_MIN_DAYS = 80;
const QUARTER_MAX_DAYS = 100;

/**
 * Income statements of single quarters, as US companies give them in their
 * quarterly reports (D-109). A fourth quarter is stored only when the company
 * states it; core/finance works out the rest from the year. A quarter is
 * labelled from the report it was the main period of.
 */
export function parseSecQuarters(raw: Pick<RawResponse, "body">): FinancialStatement[] {
  const parsed = companyFacts.safeParse(JSON.parse(raw.body));
  if (!parsed.success) throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", "company facts did not match the expected shape");
  const gaap = parsed.data.facts["us-gaap"] ?? {};
  const facts = (tag: string) =>
    (gaap[tag]?.units.USD ?? []).filter((f): f is Fact & { start: string } => {
      if ((f.form !== "10-Q" && f.form !== "10-K") || f.start === undefined) return false;
      const days = daysBetween(plainDate(f.start), plainDate(f.end)) + 1;
      return days >= QUARTER_MIN_DAYS && days <= QUARTER_MAX_DAYS;
    });
  const newest = (tag: string, end: string) => facts(tag).filter((f) => f.end === end).reduce<(Fact & { start: string }) | undefined>((a, b) => (a && a.filed >= b.filed ? a : b), undefined);
  const lines = SEC_LINES.filter((l) => QUARTER_CODES.has(l.code)).map((l) => ({ ...l, tags: l.concepts.filter((c): c is string => typeof c === "string") }));
  const all = lines.flatMap((l) => l.tags.flatMap(facts));
  const ends = [...new Set(all.map((f) => f.end))].sort();
  const last = ends.at(-1);
  if (!last) return [];

  // The main quarter of a report is the latest one in it; earlier ones are comparisons and carry the report's own label.
  const main = new Map<string, Fact>();
  for (const f of all) {
    const seen = main.get(f.accn);
    if (!seen || f.end > seen.end) main.set(f.accn, f);
  }
  const labels = new Map<string, string>();
  for (const f of main.values()) if (f.form === "10-Q" && f.fy && f.fp && /^Q[1-3]$/.test(f.fp)) labels.set(f.end, `${f.fp} FY${f.fy}`);

  const out: FinancialStatement[] = [];
  for (const end of ends.filter((e) => daysBetween(plainDate(e), plainDate(last)) <= QUARTER_HISTORY_DAYS)) {
    const lineItems: StatementLineItem[] = [];
    let start: string | undefined;
    for (const l of lines) {
      const tag = (l.code === "revenue" ? totalRevenueTag((t) => { const f = newest(t, end); return f && toDecimal(String(f.val)); }) : undefined) ?? l.tags.find((t) => newest(t, end));
      const f = tag ? newest(tag, end) : undefined;
      if (!f) continue;
      start ??= f.start;
      lineItems.push({ label: l.label, code: l.code, value: toDecimal(String(f.val)) });
    }
    if (!start) continue;
    out.push({
      type: "income",
      fiscalPeriod: labels.get(end) ?? `Quarter to ${end}`,
      periodStart: plainDate(start),
      periodEnd: plainDate(end),
      periodLength: "quarter",
      accountingStandard: "us_gaap",
      currency: "USD",
      unit: toDecimal(1),
      lineItems,
    });
  }
  return validateStatements(SEC_PROVIDER_ID, out);
}

const CompanyTickers = z.record(z.string(), z.object({ cik_str: z.number().int().positive(), ticker: z.string().min(1) }));

/**
 * SEC's ticker list (www.sec.gov/files/company_tickers.json) as ticker -> CIK.
 * SEC writes share classes with a dash (BRK-B); keys are upper case.
 */
export function parseSecCompanyTickers(raw: Pick<RawResponse, "body">): Map<string, string> {
  let json: unknown;
  try {
    json = JSON.parse(raw.body);
  } catch {
    throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", "company tickers response is not JSON");
  }
  const parsed = CompanyTickers.safeParse(json);
  if (!parsed.success) throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", `unexpected company tickers shape: ${parsed.error.issues[0]?.message}`);
  const map = new Map<string, string>();
  // The list is ordered by company size; keep the first CIK for a ticker.
  for (const entry of Object.values(parsed.data)) {
    const ticker = entry.ticker.toUpperCase();
    if (!map.has(ticker)) map.set(ticker, String(entry.cik_str));
  }
  return map;
}

/** Orion ticker -> SEC ticker (BRK.B -> BRK-B). */
export const secTicker = (ticker: string) => ticker.toUpperCase().replace(/\./g, "-");

export interface SecEdgarProviderOptions extends HttpOptions {
  readonly store: RawResponseStore;
  /**
   * SEC asks automated clients to identify themselves in the User-Agent
   * (https://www.sec.gov/os/accessing-edgar-data). Set from configuration.
   */
  readonly userAgent: string;
  /** Reuse a stored response younger than this. Default 1 day. */
  readonly maxAgeMs?: number;
  readonly now?: () => Date;
}

export class SecEdgarProvider implements FundamentalsProvider {
  readonly id = SEC_PROVIDER_ID;

  constructor(private readonly options: SecEdgarProviderOptions) {}

  async getFinancialStatements(symbol: ProviderSymbol): Promise<ProviderResult<FinancialStatement[]>> {
    if (symbol.provider !== SEC_PROVIDER_ID || !/^\d{1,10}$/.test(symbol.symbol)) {
      throw new ProviderError(SEC_PROVIDER_ID, "unsupported", `expected a numeric SEC CIK, got ${symbol.provider}:${symbol.symbol}`);
    }
    const cik = paddedCik(symbol.symbol);
    const request = `GET data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`;
    return fetchRawFirst({
      provider: SEC_PROVIDER_ID,
      licence: "public",
      requestKey: `${SEC_COMPANY_FACTS_KEY_PREFIX}${cik}`,
      request,
      maxAgeMs: this.options.maxAgeMs ?? 24 * 60 * 60 * 1000,
      store: this.options.store,
      now: this.options.now,
      fetchRaw: () =>
        fetchProviderText(SEC_PROVIDER_ID, `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`, request, {
          ...this.options,
          headers: { "User-Agent": this.options.userAgent, Accept: "application/json", ...this.options.headers },
        }),
      parse: (raw) => [...parseSecCompanyFacts(raw), ...parseSecQuarters(raw)],
    });
  }

  /** Ticker -> CIK for every company SEC lists. Reused for a week: the list changes slowly. */
  async getCikByTicker(): Promise<ProviderResult<Map<string, string>>> {
    const url = "https://www.sec.gov/files/company_tickers.json";
    const request = "GET www.sec.gov/files/company_tickers.json";
    return fetchRawFirst({
      provider: SEC_PROVIDER_ID,
      licence: "public",
      requestKey: "company_tickers",
      request,
      maxAgeMs: 7 * 24 * 60 * 60 * 1000,
      store: this.options.store,
      now: this.options.now,
      fetchRaw: () =>
        fetchProviderText(SEC_PROVIDER_ID, url, request, {
          ...this.options,
          headers: { "User-Agent": this.options.userAgent, Accept: "application/json", ...this.options.headers },
        }),
      parse: parseSecCompanyTickers,
    });
  }
}


/**
 * One XBRL figure for every US filer for one period: SEC's "frames" API
 * (https://www.sec.gov/edgar/sec-api-documentation). A duration period is
 * written CY2025 (calendar year, about 365 days); an instant is CY2025Q4I
 * (the balance at the end of the year). Each filer's fact is the one that best
 * fits the calendar period, so fiscal years that end in, say, June are aligned
 * to the nearest calendar year by SEC. Free and public domain.
 */
export interface SecFrameRow {
  /** CIK without leading zeros. */
  readonly cik: string;
  readonly entityName: string;
  /** Accession number of the filing the fact comes from. */
  readonly accession: string;
  /** Last day of the period the fact covers. */
  readonly end: string;
  readonly value: Decimal;
}

export interface SecFrame {
  readonly concept: string;
  readonly unit: string;
  readonly period: string;
  readonly rows: readonly SecFrameRow[];
}

const FRAME_PERIOD = /^CY\d{4}(Q[1-4])?I?$/;
const FrameSchema = z.object({
  tag: z.string(),
  ccp: z.string(),
  uom: z.string(),
  data: z.array(
    z.object({
      accn: z.string(),
      cik: z.number().int().positive(),
      entityName: z.string(),
      end: z.iso.date(),
      val: z.union([z.number(), z.string()]),
    }),
  ),
});

/** Parses a frames response. Values keep the exact digits SEC sent (JSON reviver context.source). */
export function parseSecFrame(raw: Pick<RawResponse, "body">): SecFrame {
  let json: unknown;
  try {
    json = JSON.parse(raw.body, (key, value, context?: { source?: string }) => (key === "val" && typeof value === "number" && context?.source ? context.source : value));
  } catch {
    throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", "frames response is not JSON");
  }
  const parsed = FrameSchema.safeParse(json);
  if (!parsed.success) throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", `unexpected frames shape: ${parsed.error.issues[0]?.message}`);
  const { tag, ccp, uom, data } = parsed.data;
  return {
    concept: tag,
    unit: uom,
    period: ccp,
    rows: data.map((d) => ({ cik: String(d.cik), entityName: d.entityName.trim(), accession: d.accn, end: d.end, value: toDecimal(String(d.val)) })),
  };
}

/** Raw-store key of a frames response. */
export const secFrameKey = (concept: string, unit: string, period: string) => `frames/us-gaap/${concept}/${unit}/${period}`;

/** Fetches one frame; reused for a week, since filers add facts slowly. */
export async function fetchSecFrame(options: SecEdgarProviderOptions, concept: string, unit: "USD" | "shares", period: string): Promise<ProviderResult<SecFrame>> {
  if (!/^[A-Za-z]+$/.test(concept) || !FRAME_PERIOD.test(period)) {
    throw new ProviderError(SEC_PROVIDER_ID, "unsupported", `not a frames request: ${concept} ${period}`);
  }
  const path = `${concept}/${unit}/${period}`;
  const request = `GET data.sec.gov/api/xbrl/frames/us-gaap/${path}.json`;
  return fetchRawFirst({
    provider: SEC_PROVIDER_ID,
    licence: "public",
    requestKey: secFrameKey(concept, unit, period),
    request,
    maxAgeMs: 7 * 24 * 60 * 60 * 1000,
    store: options.store,
    now: options.now,
    fetchRaw: () =>
      fetchProviderText(SEC_PROVIDER_ID, `https://data.sec.gov/api/xbrl/frames/us-gaap/${path}.json`, request, {
        ...options,
        headers: { "User-Agent": options.userAgent, Accept: "application/json", ...options.headers },
      }),
    parse: parseSecFrame,
  });
}

export interface SecListing {
  readonly cik: string;
  readonly name: string;
  readonly ticker: string;
  /** SEC's exchange name, e.g. "Nasdaq", "NYSE", "OTC"; null when SEC gives none. */
  readonly exchange: string | null;
}

const TickersExchange = z.object({
  fields: z.tuple([z.literal("cik"), z.literal("name"), z.literal("ticker"), z.literal("exchange")]),
  data: z.array(z.tuple([z.number().int().positive(), z.string(), z.string(), z.string().nullable()])),
});

/** Parses SEC's company_tickers_exchange.json: every listed filer with its ticker and exchange. */
export function parseSecTickersExchange(raw: Pick<RawResponse, "body">): SecListing[] {
  let json: unknown;
  try {
    json = JSON.parse(raw.body);
  } catch {
    throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", "company tickers and exchanges response is not JSON");
  }
  const parsed = TickersExchange.safeParse(json);
  if (!parsed.success) throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", `unexpected company tickers and exchanges shape: ${parsed.error.issues[0]?.message}`);
  return parsed.data.data.map(([cik, name, ticker, exchange]) => ({ cik: String(cik), name: name.trim(), ticker: ticker.toUpperCase(), exchange }));
}

/** Every listed filer with ticker and exchange; reused for a week. */
export async function fetchSecListings(options: SecEdgarProviderOptions): Promise<ProviderResult<SecListing[]>> {
  const url = "https://www.sec.gov/files/company_tickers_exchange.json";
  const request = "GET www.sec.gov/files/company_tickers_exchange.json";
  return fetchRawFirst({
    provider: SEC_PROVIDER_ID,
    licence: "public",
    requestKey: "company_tickers_exchange",
    request,
    maxAgeMs: 7 * 24 * 60 * 60 * 1000,
    store: options.store,
    now: options.now,
    fetchRaw: () =>
      fetchProviderText(SEC_PROVIDER_ID, url, request, {
        ...options,
        headers: { "User-Agent": options.userAgent, Accept: "application/json", ...options.headers },
      }),
    parse: parseSecTickersExchange,
  });
}
