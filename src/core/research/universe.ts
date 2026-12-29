import { computeRatios, daysBetween, plainDate, SEC_REVENUE_TAGS, toDecimal, totalRevenueTag, type Decimal, type PlainDate, type RatioValue, type ReportedPeriod, type StandardLineCode } from "@/core/finance";

/**
 * The discovery universe (issue #203, recommendations step 1). SEC's free
 * frames API gives one XBRL figure for every US filer per period; Orion reads
 * the concepts below for two calendar years and runs its own ratio library
 * over them, so a screen can scan every US filer, not only the companies Orion
 * already tracks. Pure; the sync job fetches and the repository stores.
 *
 * Frames align each filer to the nearest calendar period. A company whose
 * financial year ends in June reports its year to June under one calendar
 * year, and its balance sheet at 31 December (from a quarterly report) under
 * the year-end instant. Balances more than BALANCE_TOLERANCE_DAYS from the end
 * of the year they are paired with are left out, so ratios never mix a balance
 * and a year that do not belong together.
 */

export interface UniverseConcept {
  readonly metric: StandardLineCode;
  /** Tried in order for each company; revenue goes by totalRevenueTag. A tag held for both of the two newest years comes before one that is not. */
  readonly concepts: readonly string[];
  /** A balance at the year end (frame period CY2025Q4I) rather than a total for the year (CY2025). */
  readonly instant: boolean;
  /** Frame unit; US dollars unless said. */
  readonly unit?: "USD" | "shares";
}

/**
 * The tags after the first are what the "Backtest" part `revenue` found to reach many more of the companies with
 * US$100m or more of sales in 2025 (D-080). Tags that hold only a part of a line, such as one kind of note, are left out.
 */
export const UNIVERSE_CONCEPTS: readonly UniverseConcept[] = [
  { metric: "revenue", concepts: SEC_REVENUE_TAGS, instant: false },
  { metric: "operating_income", concepts: ["OperatingIncomeLoss"], instant: false },
  { metric: "net_income", concepts: ["NetIncomeLoss", "ProfitLoss"], instant: false },
  { metric: "operating_cash_flow", concepts: ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"], instant: false },
  { metric: "capital_expenditure", concepts: ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets", "PaymentsForCapitalImprovements", "PaymentsToAcquireOtherPropertyPlantAndEquipment"], instant: false },
  { metric: "cash", concepts: ["CashAndCashEquivalentsAtCarryingValue"], instant: true },
  { metric: "total_assets", concepts: ["Assets"], instant: true },
  { metric: "total_liabilities", concepts: ["Liabilities"], instant: true },
  { metric: "long_term_debt", concepts: ["LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations", "LongTermDebt"], instant: true },
  // Owed like a loan (D-153). The first tag is the whole amount, the second the part due after a year.
  { metric: "finance_leases", concepts: ["FinanceLeaseLiability", "FinanceLeaseLiabilityNoncurrent"], instant: true },
  { metric: "shareholders_equity", concepts: ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"], instant: true },
  // Inflection screen: falling share count (buybacks).
  { metric: "diluted_shares", concepts: ["WeightedAverageNumberOfDilutedSharesOutstanding"], instant: false, unit: "shares" },
];

/**
 * The universe concepts as tags to keep from SEC's quarterly data sets (#241).
 */
export function universeDataSetConcepts(): { metric: StandardLineCode; tag: string; instant: boolean; unit: "USD" | "shares" }[] {
  return UNIVERSE_CONCEPTS.flatMap((c) => c.concepts.map((tag) => ({ metric: c.metric, tag, instant: c.instant, unit: c.unit ?? "USD" })));
}

/** The debt tag that holds finance leases already, so they are not added again. */
const DEBT_WITH_LEASES = "LongTermDebtAndCapitalLeaseObligations";

/** Revenue is also read for the year before the two universe years, so the inflection screen can see growth speeding up. */
const REVENUE_HISTORY = UNIVERSE_CONCEPTS.filter((c) => c.metric === "revenue");

/** Interest a company paid or owed, under any tag. Read only to tell "no borrowings" from "borrowings not found" (D-147). */
export const INTEREST: UniverseConcept = { metric: "interest_expense", concepts: ["InterestExpense", "InterestExpenseNonoperating", "InterestExpenseDebt", "InterestAndDebtExpense", "InterestPaidNet", "InterestPaid"], instant: false };
/** Interest up to this share of total assets is the fee for a facility nobody has drawn on. */
const NO_DEBT_INTEREST_TO_ASSETS = "0.001";

/** True when every interest tag was read for the year. Without that, silence about debt says nothing. */
export function interestRead(figures: Iterable<UniverseFigure>, year: number): boolean {
  const wanted = new Set(INTEREST.concepts);
  for (const f of figures) if (f.metric === INTEREST.metric && f.period === framePeriod(INTEREST, year)) wanted.delete(f.concept);
  return wanted.size === 0;
}

export const BALANCE_TOLERANCE_DAYS = 100;

/** The frame period of a concept for a calendar year: CY2025 or CY2025Q4I. */
export function framePeriod(concept: UniverseConcept, year: number): string {
  return concept.instant ? `CY${year}Q4I` : `CY${year}`;
}

export interface UniverseFrameRequest {
  readonly concept: string;
  readonly metric: StandardLineCode;
  readonly unit: "USD" | "shares";
  readonly period: string;
  readonly year: number;
}

const requestsFor = (concepts: readonly UniverseConcept[], year: number): UniverseFrameRequest[] =>
  concepts.flatMap((c) => c.concepts.map((concept) => ({ concept, metric: c.metric, unit: c.unit ?? "USD", period: framePeriod(c, year), year })));

/** Every frame read for the given years, in a stable order. */
export function universeFrameRequests(years: readonly number[]): UniverseFrameRequest[] {
  return years.flatMap((year) => requestsFor(UNIVERSE_CONCEPTS, year));
}

/** What the monthly sync reads for the latest complete year: every concept for it and the year before, plus revenue a year earlier and interest for the latest year. */
export function universeSyncRequests(latestYear: number): UniverseFrameRequest[] {
  return [...requestsFor(REVENUE_HISTORY, latestYear - 2), ...universeFrameRequests([latestYear - 1, latestYear]), ...requestsFor([INTEREST], latestYear)];
}

/** Frame periods stored by the sync for the latest complete year (for reading them back). */
export function universeStoredPeriods(latestYear: number): string[] {
  return [...new Set(universeSyncRequests(latestYear).map((r) => r.period))];
}

/** The latest calendar year whose frames are reasonably complete: filers have about 90 days after a December year end. */
export function latestCompleteYear(today: PlainDate): number {
  const year = Number(today.slice(0, 4));
  return today.slice(5) >= "04-15" ? year - 1 : year - 2;
}

/** A figure as stored (one company, one concept, one period). */
export interface UniverseFigure {
  readonly cik: string;
  readonly metric: string;
  readonly concept: string;
  readonly period: string;
  readonly periodEnd: PlainDate;
  readonly value: Decimal;
}

export interface UniverseCompanyFigures {
  readonly cik: string;
  /** Two periods (prior and latest year) when available, oldest first, in US dollars. */
  readonly periods: readonly ReportedPeriod[];
  readonly ratios: readonly RatioValue[];
  /** Balances left out because their date is too far from the year they pair with. */
  readonly skippedBalances: readonly string[];
}

/**
 * Builds a company's periods from its figures and runs the ratio library.
 * Each year's end is its revenue (or, failing that, any yearly figure's) end.
 * With `interestKnown` (see interestRead), a company with no debt figure and no
 * interest to speak of in the newest year counts as debt-free (D-147).
 */
export function universeCompanyFigures(cik: string, figures: readonly UniverseFigure[], years: readonly number[], { interestKnown = false } = {}): UniverseCompanyFigures {
  const periods: ReportedPeriod[] = [];
  const skipped: string[] = [];
  const byKey = new Map(figures.map((f) => [`${f.metric} ${f.concept} ${f.period}`, f]));
  const newest = Math.max(...years);
  const choose = (c: UniverseConcept, year: number, tags: readonly string[]): UniverseFigure | undefined => {
    const at = (tag: string) => (tags.includes(tag) ? byKey.get(`${c.metric} ${tag} ${framePeriod(c, year)}`) : undefined);
    const tag = c.metric === "revenue" ? totalRevenueTag((x) => at(x)?.value) : tags.find((x) => at(x));
    return tag ? at(tag) : undefined;
  };
  // When some tag is held for both of the newest years, one tag is used throughout: growth never compares two kinds of revenue.
  const steadyTag = new Map(
    UNIVERSE_CONCEPTS.map((c) => {
      const both = c.concepts.filter((tag) => [newest - 1, newest].every((y) => byKey.has(`${c.metric} ${tag} ${framePeriod(c, y)}`)));
      return [c.metric, choose(c, newest, both)?.concept];
    }),
  );
  for (const year of [...years].sort((a, b) => a - b)) {
    const lines: Partial<Record<StandardLineCode, Decimal>> = {};
    let leasesInDebt = false;
    const yearly = UNIVERSE_CONCEPTS.filter((c) => !c.instant);
    const pick = (c: UniverseConcept) => byKey.get(`${c.metric} ${steadyTag.get(c.metric)} ${framePeriod(c, year)}`) ?? choose(c, year, c.concepts);
    const durations = yearly.map((c) => ({ c, f: pick(c) })).filter((x) => x.f);
    if (durations.length === 0) continue;
    const end = (durations.find((x) => x.c.metric === "revenue") ?? durations[0]!).f!.periodEnd;
    for (const { c, f } of durations) lines[c.metric] = f!.value;
    for (const c of UNIVERSE_CONCEPTS.filter((x) => x.instant)) {
      const f = pick(c);
      if (!f) continue;
      if (Math.abs(daysBetween(plainDate(end), plainDate(f.periodEnd))) > BALANCE_TOLERANCE_DAYS) {
        skipped.push(`${c.metric} at ${f.periodEnd} (year to ${end})`);
        continue;
      }
      if (f.concept === DEBT_WITH_LEASES) leasesInDebt = true;
      lines[c.metric] = f.value;
    }
    if (leasesInDebt) delete lines.finance_leases;
    if (interestKnown && year === newest && !lines.long_term_debt && lines.total_assets?.greaterThan(0)) {
      const most = lines.total_assets.times(NO_DEBT_INTEREST_TO_ASSETS);
      const pays = INTEREST.concepts.some((tag) => byKey.get(`${INTEREST.metric} ${tag} ${framePeriod(INTEREST, year)}`)?.value.abs().greaterThan(most));
      if (!pays) lines.long_term_debt = toDecimal(0);
    }
    periods.push({ fiscalPeriod: `CY${year}`, periodEnd: plainDate(end), periodLength: "annual", currency: "USD", lines });
  }
  return { cik, periods, ratios: periods.length ? computeRatios(periods) : [], skippedBalances: skipped };
}

/** Ratios a whole-market screen can use: those the universe concepts can feed. */
export const MARKET_SCAN_FIELDS = [
  "revenue_growth",
  "operating_margin",
  "net_margin",
  "free_cash_flow",
  "fcf_margin",
  "fcf_conversion",
  "capex_to_revenue",
  "return_on_equity",
  "net_debt",
  "debt_to_equity",
] as const;

/** Orion's exchange code for SEC's exchange name; null for listings Orion does not cover (OTC, CBOE...). */
export function orionExchange(secExchange: string | null): "NASDAQ" | "NYSE" | null {
  if (secExchange === "Nasdaq") return "NASDAQ";
  if (secExchange === "NYSE") return "NYSE";
  return null;
}

/** SEC ticker -> Orion ticker (BRK-B -> BRK.B), the reverse of the SEC adapter's secTicker. */
export const orionTicker = (secTicker: string) => secTicker.toUpperCase().replace(/-/g, ".");

/**
 * True for a preferred share, warrant, unit or right as SEC writes tickers: a
 * dash and its letters (CHMI-PB, ACME-WT), or NASDAQ's fifth letter M, N, O or
 * P. L is left out, because GOOGL is an ordinary share.
 */
export const isSideListing = (secTicker: string) => /-(P[A-Z]?|W[A-Z]?|U|UN|R|RT|RI)$|^[A-Z]{4}[MNOP]$/.test(secTicker.toUpperCase());

/**
 * One listing a company from SEC's list, which has a row per ticker: its first
 * ordinary share on NASDAQ or NYSE, else its first ordinary share anywhere. A
 * company with only preferred shares or the like keeps its name and loses its
 * ticker: its owners' shares cannot be bought, and a preferred share's price
 * against the whole company's profit makes it look far too cheap.
 */
export function mainListings<T extends { cik: string; ticker: string | null; exchange: string | null }>(listings: readonly T[]): T[] {
  const best = new Map<string, { listing: T; rank: number }>();
  for (const l of listings) {
    const rank = !l.ticker || isSideListing(l.ticker) ? 0 : orionExchange(l.exchange) ? 2 : 1;
    const held = best.get(l.cik);
    if (!held || rank > held.rank) best.set(l.cik, { listing: rank === 0 ? { ...l, ticker: null, exchange: null } : l, rank });
  }
  return [...best.values()].map((b) => b.listing);
}
