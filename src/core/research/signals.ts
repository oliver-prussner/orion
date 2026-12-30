import { addDays, compareDates, daysBetween, exactPriceText, priceText, toDecimal, type DecimalInput, type PlainDate, type QuarterTrend, type QuarterTurn } from "@/core/finance";
import { tradedLikeNews, type DayTraded } from "@/core/marketdata/quality";
import type { EvidenceCategory } from "@/core/sources/evidence";
import type { IdeaCardAnswers } from "./idea-card";

/**
 * Signals v1 (intelligence design Phase 1, issue #203): rules that open an idea
 * when something worth a look happens. Each detector is a pure function over
 * figures read from sources (ASX notices, 4C/5B reports, ASIC short positions,
 * stored prices and valuations); it returns a signal with a plain summary, the
 * date the information first became available and the opportunity-card answers
 * the data supports. Everything else on the card stays "unknown".
 *
 * Thresholds are the ones ollie approved in the design (2026-12-19). Change them
 * here and in the design note together.
 */

export const SIGNAL_THRESHOLDS = {
  /** Director buying: 2+ directors buying on market within this many days. */
  directorClusterDays: 30,
  directorClusterCount: 2,
  /** Or one on-market director buy of at least this many Australian dollars. */
  directorLargeBuyAud: "100000",
  /** Director selling: one seller of at least this many Australian dollars, or 2+ sellers with at least the second figure together (or a value not stated). */
  directorLargeSaleAud: "1000000",
  directorClusterSaleAud: "100000",
  /** A contract worth at least this share of last financial year's revenue. */
  contractShareOfRevenue: "0.10",
  /** Quarters running in which receipts beat both the prior quarter and the same quarter a year earlier. */
  receiptsQuartersRunning: 2,
  /** Substantial holding: crossing this percentage, or adding at least the second figure. */
  substantialHoldingPercent: "5",
  substantialAddPercent: "1",
  /** Short interest: from a peak above this level within the look-back, a fall of at least a third. */
  shortPeakPercent: "5",
  shortFallShare: "0.3333333333",
  shortLookbackDays: 90,
  /** Warning: short interest at or above the peak level after rising by half within this many days. */
  shortRiseShare: "0.5",
  shortRiseDays: 30,
  /** US insiders buying on market (Form 4): 2+ directors or officers within this many days, or one buy of at least this many US dollars. */
  insiderClusterDays: 30,
  insiderClusterCount: 2,
  insiderLargeBuyUsd: "100000",
  /** Filings with an accounting red flag older than this are not turned into signals. */
  redFlagDays: 14,
  /** Unless Orion itself only got the filing in that time, as when a company is new to it: then up to this many days old (D-124). */
  redFlagCatchUpDays: 45,
  /** Price below the bear case counts only for companies with at least this quality score, once scores exist. */
  bearCaseMinQuality: 65,
  /** Results or guidance: a one-day move of at least this share on at least this many times the usual trading, on the day of the notice or the next trading day. */
  resultsMove: "0.08",
  resultsTurnover: 2,
} as const;

export const SIGNAL_KINDS = [
  "director_buying",
  "large_contract",
  "receipts_accelerating",
  "guidance_raised",
  "guidance_beaten",
  "substantial_holder",
  "short_interest_falling",
  "short_interest_rising",
  "price_below_bear_case",
  "discovery_prescreen",
  "discovery_inflection",
  "trial_stopped",
  "serious_recall",
  "mining_lease_granted",
  "mining_lease_ended",
  "insider_buying",
  "late_report",
  "auditor_change",
  "figures_unreliable",
  "wording_changed",
  "cautious_tone",
  "class_action",
  "director_selling",
  "results_reaction",
  "quarter_turned_up",
  "quarter_turned_down",
] as const;
export type SignalKind = (typeof SIGNAL_KINDS)[number];

export const SIGNAL_LABELS: Record<SignalKind, string> = {
  director_buying: "Director buying",
  large_contract: "Large contract",
  receipts_accelerating: "Receipts accelerating",
  guidance_raised: "Guidance raised",
  guidance_beaten: "Guidance beaten",
  substantial_holder: "New or larger substantial holder",
  short_interest_falling: "Short interest falling",
  short_interest_rising: "Short interest rising",
  price_below_bear_case: "Price below the value if it goes badly",
  discovery_prescreen: "Discovery pre-screen",
  discovery_inflection: "Business turning up",
  trial_stopped: "Clinical trial stopped early",
  serious_recall: "Serious product recall (FDA Class I)",
  mining_lease_granted: "Mining lease granted (WA)",
  mining_lease_ended: "Mining lease surrendered or lost (WA)",
  insider_buying: "US insiders buying",
  late_report: "Late financial report",
  auditor_change: "Auditor change",
  figures_unreliable: "Past figures no longer reliable",
  wording_changed: "Report wording changed a lot",
  cautious_tone: "Report tone more cautious",
  class_action: "Class action announced (ASX)",
  director_selling: "Directors selling (ASX)",
  results_reaction: "Strong reaction to results or guidance",
  quarter_turned_up: "Latest quarter turning up",
  quarter_turned_down: "Latest quarter turning down",
};

export interface Signal {
  readonly kind: SignalKind;
  /** Warnings flag risk on something already held or watched; they never open a buy idea on their own. */
  readonly direction: "opportunity" | "warning";
  readonly summary: string;
  readonly firstAvailableOn: PlainDate;
  readonly card: Partial<IdeaCardAnswers>;
}

function answer(text: string, category: EvidenceCategory) {
  return { status: "answered" as const, text, category };
}

function firstAvailable(on: PlainDate, what: string, category: EvidenceCategory) {
  return answer(`${on}: ${what}.`, category);
}

const pct = (value: DecimalInput) => `${toDecimal(value).toDecimalPlaces(1).toString()}%`;
const money = (value: DecimalInput, currency: string) => `${currency} ${toDecimal(value).toDecimalPlaces(0).toNumber().toLocaleString("en-AU")}`;

// --- Director buying -------------------------------------------------------

export interface DirectorTrade {
  readonly director: string;
  /** Date the change of interest notice (Appendix 3Y) was released, which is when the market could know. */
  readonly disclosedOn: PlainDate;
  readonly onMarket: boolean;
  readonly side: "buy" | "sell";
  /** Consideration in Australian dollars. */
  readonly valueAud: DecimalInput;
}

/** A cluster of on-market director buys in the 30 days to `asOf`, or one large buy. */
export function directorBuyingSignal(trades: readonly DirectorTrade[], asOf: PlainDate): Signal | null {
  const t = SIGNAL_THRESHOLDS;
  const from = addDays(asOf, -t.directorClusterDays);
  const buys = trades
    .filter((x) => x.onMarket && x.side === "buy" && compareDates(x.disclosedOn, from) > 0 && compareDates(x.disclosedOn, asOf) <= 0)
    .sort((a, b) => compareDates(a.disclosedOn, b.disclosedOn));
  if (buys.length === 0) return null;
  const directors = [...new Set(buys.map((b) => b.director))];
  const total = buys.reduce((s, b) => s.plus(toDecimal(b.valueAud)), toDecimal(0));
  const large = buys.filter((b) => toDecimal(b.valueAud).gte(t.directorLargeBuyAud));
  if (directors.length < t.directorClusterCount && large.length === 0) return null;

  // First available: the notice that completed the condition.
  let completedOn: PlainDate;
  if (directors.length >= t.directorClusterCount) {
    const seen = new Set<string>();
    completedOn = buys.find((b) => (seen.add(b.director), seen.size >= t.directorClusterCount))!.disclosedOn;
    if (large.length > 0 && compareDates(large[0]!.disclosedOn, completedOn) < 0) completedOn = large[0]!.disclosedOn;
  } else {
    completedOn = large[0]!.disclosedOn;
  }
  const what =
    directors.length >= t.directorClusterCount
      ? `${directors.length} directors bought shares on market within ${t.directorClusterDays} days (${money(total, "A$")} in total)`
      : `A director bought ${money(large[0]!.valueAud, "A$")} of shares on market`;
  return {
    kind: "director_buying",
    direction: "opportunity",
    summary: what,
    firstAvailableOn: completedOn,
    card: {
      what_happened: answer(`${what}.`, "company_reported"),
      evidence: answer(`Change of director's interest notices (Appendix 3Y): ${buys.map((b) => `${b.director} ${b.disclosedOn} ${money(b.valueAud, "A$")}`).join("; ")}.`, "company_reported"),
      first_available: firstAvailable(completedOn, "the notice that completed the signal", "company_reported"),
    },
  };
}

// --- Director selling ------------------------------------------------------

export interface DirectorSale {
  readonly director: string;
  /** Date the change of interest notice (Appendix 3Y) was released. */
  readonly disclosedOn: PlainDate;
  /** Null when the notice does not state the value plainly. */
  readonly valueAud: DecimalInput | null;
}

/** Directors selling on market in the 30 days to `asOf`: one who sold a lot, or several. */
export function directorSellingSignal(trades: readonly DirectorSale[], asOf: PlainDate): Signal | null {
  const t = SIGNAL_THRESHOLDS;
  const from = addDays(asOf, -t.directorClusterDays);
  const sales = trades
    .filter((x) => compareDates(x.disclosedOn, from) > 0 && compareDates(x.disclosedOn, asOf) <= 0)
    .sort((a, b) => compareDates(a.disclosedOn, b.disclosedOn));
  // The first notice after which the sales so far meet the rule is when the market could know.
  const total = (list: readonly DirectorSale[]) => list.reduce((sum, x) => sum.plus(toDecimal(x.valueAud ?? 0)), toDecimal(0));
  const meets = (list: readonly DirectorSale[]) => {
    const sellers = [...new Set(list.map((x) => x.director))];
    if (sellers.some((s) => total(list.filter((x) => x.director === s)).gte(t.directorLargeSaleAud))) return true;
    return sellers.length >= t.directorClusterCount && (total(list).gte(t.directorClusterSaleAud) || list.some((x) => x.valueAud === null));
  };
  const completing = sales.find((_, i) => meets(sales.slice(0, i + 1)));
  if (!completing) return null;
  const sellers = new Set(sales.map((x) => x.director)).size;
  const unstated = sales.some((x) => x.valueAud === null);
  const sum = total(sales);
  const worth = sum.isZero() ? "value not stated plainly" : `${unstated ? "at least " : ""}${money(sum, "A$")}${sellers > 1 ? " in total" : ""}`;
  const what = `${sellers === 1 ? "A director" : `${sellers} directors`} sold shares on market within ${t.directorClusterDays} days (${worth})`;
  return {
    kind: "director_selling",
    direction: "warning",
    summary: what,
    firstAvailableOn: completing.disclosedOn,
    card: {
      what_happened: answer(`${what}.`, "company_reported"),
      evidence: answer(
        `Change of director's interest notices (Appendix 3Y): ${sales.map((x) => `${x.director} ${x.disclosedOn} ${x.valueAud === null ? "value not stated plainly" : money(x.valueAud, "A$")}`).join("; ")}.`,
        "company_reported",
      ),
      first_available: firstAvailable(completing.disclosedOn, "the notice that completed the signal", "company_reported"),
    },
  };
}

// --- US insider buying -------------------------------------------------------

export interface InsiderPurchase {
  readonly owner: string;
  /** What the insider is to the company, e.g. "Chief Financial Officer" or "director". */
  readonly role: string;
  /** Date the Form 4 was filed, which is when the market could know. */
  readonly filedOn: PlainDate;
  readonly valueUsd: DecimalInput;
}

/** Directors or officers of a US company bought on market: several within 30 days, or one large buy. */
export function insiderBuyingSignal(purchases: readonly InsiderPurchase[], asOf: PlainDate): Signal | null {
  const t = SIGNAL_THRESHOLDS;
  const from = addDays(asOf, -t.insiderClusterDays);
  const buys = purchases
    .filter((x) => toDecimal(x.valueUsd).gt(0) && compareDates(x.filedOn, from) > 0 && compareDates(x.filedOn, asOf) <= 0)
    .sort((a, b) => compareDates(a.filedOn, b.filedOn));
  // First available: the filing that completed the condition.
  const owners = new Set<string>();
  const completing = buys.find((b) => (owners.add(b.owner), owners.size >= t.insiderClusterCount || toDecimal(b.valueUsd).gte(t.insiderLargeBuyUsd)));
  if (!completing) return null;
  const count = new Set(buys.map((b) => b.owner)).size;
  const total = buys.reduce((s, b) => s.plus(toDecimal(b.valueUsd)), toDecimal(0));
  const what =
    count >= t.insiderClusterCount
      ? `${count} directors or officers bought shares on market within ${t.insiderClusterDays} days (${money(total, "US$")} in total)`
      : `${completing.owner} (${completing.role}) bought ${money(completing.valueUsd, "US$")} of shares on market`;
  return {
    kind: "insider_buying",
    direction: "opportunity",
    summary: what,
    firstAvailableOn: completing.filedOn,
    card: {
      what_happened: answer(`${what}.`, "company_reported"),
      evidence: answer(`SEC Form 4 filings: ${buys.map((b) => `${b.owner} (${b.role}) ${b.filedOn} ${money(b.valueUsd, "US$")}`).join("; ")}.`, "company_reported"),
      first_available: firstAvailable(completing.filedOn, "the Form 4 that completed the signal", "company_reported"),
    },
  };
}

// --- Filing red flags ----------------------------------------------------

export type FilingRedFlag = "auditor_change" | "late_report" | "restatement" | "class_action" | "insider_sale";

const RED_FLAG_SIGNALS: Record<FilingRedFlag, { kind: SignalKind; what: string }> = {
  late_report: { kind: "late_report", what: "Said a financial report will be late" },
  auditor_change: { kind: "auditor_change", what: "Reported a change of auditor" },
  restatement: { kind: "figures_unreliable", what: "Said past financial statements can no longer be relied on" },
  class_action: { kind: "class_action", what: "Announced a class action" },
  insider_sale: { kind: "director_selling", what: "Announced that its founders, directors or executives sold shares" },
};

/** A warning from a filing or announcement that carries a red flag (core/automations/filing-flags finds them). */
export function redFlagSignal(flag: FilingRedFlag, filing: { readonly title: string; readonly releasedOn: PlainDate }): Signal {
  const { kind, what } = RED_FLAG_SIGNALS[flag];
  return {
    kind,
    direction: "warning",
    summary: `${what} ("${filing.title}")`,
    firstAvailableOn: filing.releasedOn,
    card: {
      what_happened: answer(`${what}.`, "company_reported"),
      evidence: answer(`"${filing.title}", released ${filing.releasedOn}.`, "company_reported"),
      first_available: firstAvailable(filing.releasedOn, "the filing", "company_reported"),
    },
  };
}

// --- Report wording ----------------------------------------------------------

export interface WordingChangeNotice {
  readonly form: string;
  readonly filedOn: PlainDate;
  readonly comparedWithFiledOn: PlainDate;
  /** Likeness of the word counts and share of words in common, 0 to 1. */
  readonly cosine: DecimalInput;
  readonly jaccard: DecimalInput;
}

/** A report whose wording changed more than about four in five listed companies' do (core/research/filing-wording). */
export function wordingChangedSignal(n: WordingChangeNotice): Signal {
  const what = `The wording of the ${n.form} filed ${n.filedOn} changed more from a year earlier than about four in five listed companies' reports do (${pct(toDecimal(n.jaccard).times(100))} of the different words used appear in both)`;
  return {
    kind: "wording_changed",
    direction: "warning",
    summary: `${what}. Orion counts words and does not read what changed; look at the risk factors and legal sections first.`,
    firstAvailableOn: n.filedOn,
    card: {
      what_happened: answer(`${what}.`, "analytical_inference"),
      evidence: answer(`Word counts of the ${n.form}s filed ${n.filedOn} and ${n.comparedWithFiledOn}; likeness ${toDecimal(n.cosine).toFixed(3)} out of 1.`, "analytical_inference"),
      first_available: firstAvailable(n.filedOn, `the ${n.form} filing`, "company_reported"),
    },
  };
}

export interface CautiousToneNotice {
  readonly form: string;
  readonly filedOn: PlainDate;
  readonly comparedWithFiledOn: PlainDate;
  /** Cautious words per 10,000 in the earlier and the new report. */
  readonly before: number;
  readonly after: number;
  readonly rose: boolean;
  readonly rising: readonly { term: string; before: number; after: number }[];
  readonly newSevere: readonly string[];
}

/** A report that uses clearly more cautious words than a year earlier, or newly says "going concern" or "material weakness" (core/research/report-tone). */
export function cautiousToneSignal(n: CautiousToneNotice): Signal {
  const severe = n.newSevere.length > 0 ? `newly says "${n.newSevere.join('" and "')}"` : null;
  const rate = `uses ${n.after} cautious words per 10,000, against ${n.before} a year earlier`;
  const top = n.rising.length > 0 ? ` Rising most: ${n.rising.map((r) => `${r.term} (${r.before} to ${r.after})`).join(", ")}.` : "";
  const what = `The ${n.form} filed ${n.filedOn} ${severe ? `${severe}, and ${rate}` : rate}`;
  return {
    kind: "cautious_tone",
    direction: "warning",
    summary: `${what}.${top} Orion counts words from its own short list and does not read the context; check the sentences before acting.`,
    firstAvailableOn: n.filedOn,
    card: {
      what_happened: answer(`${what}.`, "analytical_inference"),
      evidence: answer(`Word counts of the ${n.form}s filed ${n.filedOn} and ${n.comparedWithFiledOn}.${top}`, "analytical_inference"),
      first_available: firstAvailable(n.filedOn, `the ${n.form} filing`, "company_reported"),
    },
  };
}

// --- Large contract --------------------------------------------------------

export interface ContractAnnouncement {
  readonly announcedOn: PlainDate;
  readonly description: string;
  readonly value: DecimalInput;
  readonly currency: string;
  /** Revenue for the last full financial year, in the same currency. */
  readonly lastYearRevenue: DecimalInput;
  readonly revenueCurrency: string;
  readonly revenuePeriod: string;
  /** Where the contract was read, e.g. "AusTender"; left out, the company announced it. */
  readonly register?: string;
}

/** A contract worth at least a tenth of last year's revenue. */
export function largeContractSignal(c: ContractAnnouncement): Signal | null {
  if (c.currency !== c.revenueCurrency) throw new Error(`Contract value is in ${c.currency} but revenue is in ${c.revenueCurrency}: convert first.`);
  const revenue = toDecimal(c.lastYearRevenue);
  if (revenue.lte(0)) return null;
  const share = toDecimal(c.value).div(revenue);
  if (share.lt(SIGNAL_THRESHOLDS.contractShareOfRevenue)) return null;
  const what = `${c.description}: worth ${money(c.value, c.currency)}, ${pct(share.times(100))} of ${c.revenuePeriod} revenue`;
  return {
    kind: "large_contract",
    direction: "opportunity",
    summary: what,
    firstAvailableOn: c.announcedOn,
    card: {
      what_happened: answer(`${what}.`, c.register ? "verified_fact" : "company_reported"),
      first_available: firstAvailable(c.announcedOn, c.register ? `published on ${c.register}` : "the contract announcement", c.register ? "verified_fact" : "company_reported"),
      financial_impact: answer(`The contract equals ${pct(share.times(100))} of ${c.revenuePeriod} revenue (${money(c.lastYearRevenue, c.currency)}); how much of it lands in any one year depends on its term.`, "analytical_inference"),
    },
  };
}

// --- 4C / 5B receipts --------------------------------------------------------

export interface QuarterReceipts {
  /** Quarter label as reported, e.g. "Q1 FY2027". */
  readonly period: string;
  readonly quarterEnd: PlainDate;
  readonly reportedOn: PlainDate;
  readonly receipts: DecimalInput;
  readonly currency: string;
}

/**
 * Receipts from customers beat both the prior quarter and the same quarter a
 * year earlier, in each of the latest two quarters. Quarters must be
 * consecutive; a gap stops the check.
 */
export function receiptsAcceleratingSignal(quarters: readonly QuarterReceipts[]): Signal | null {
  const q = [...quarters].sort((a, b) => compareDates(a.quarterEnd, b.quarterEnd));
  const running = SIGNAL_THRESHOLDS.receiptsQuartersRunning;
  if (q.length < 4 + running) return null;
  const currencies = new Set(q.map((x) => x.currency));
  if (currencies.size > 1) throw new Error("Receipts are in more than one currency.");
  for (let i = 1; i < q.length; i++) {
    const gap = daysBetween(q[i - 1]!.quarterEnd, q[i]!.quarterEnd);
    if (gap < 80 || gap > 100) return null;
  }
  const up = (i: number) => toDecimal(q[i]!.receipts).gt(toDecimal(q[i - 1]!.receipts)) && toDecimal(q[i]!.receipts).gt(toDecimal(q[i - 4]!.receipts));
  for (let k = 0; k < running; k++) if (!up(q.length - 1 - k)) return null;
  const last = q[q.length - 1]!;
  const yearAgo = q[q.length - 5]!;
  const growth = toDecimal(last.receipts).div(toDecimal(yearAgo.receipts)).minus(1).times(100);
  const what = `Receipts from customers rose on the prior quarter and the prior year for ${running} quarters running; ${last.period} ${money(last.receipts, last.currency)}, ${growth.gte(0) ? "up" : "down"} ${pct(growth.abs())} on ${yearAgo.period}`;
  return {
    kind: "receipts_accelerating",
    direction: "opportunity",
    summary: what,
    firstAvailableOn: last.reportedOn,
    card: {
      what_happened: answer(`${what}.`, "company_reported"),
      evidence: answer(`Quarterly cash flow reports (4C/5B): ${q.slice(-1 - running).map((x) => `${x.period} ${money(x.receipts, x.currency)}`).join("; ")}; year earlier ${yearAgo.period} ${money(yearAgo.receipts, yearAgo.currency)}.`, "company_reported"),
      first_available: firstAvailable(last.reportedOn, `the ${last.period} cash flow report`, "company_reported"),
    },
  };
}

// --- Guidance --------------------------------------------------------------

export interface GuidanceRange {
  readonly low: DecimalInput;
  readonly high: DecimalInput;
}

export interface GuidanceChange {
  readonly metric: string;
  readonly period: string;
  readonly currency: string;
  readonly previous: GuidanceRange;
  readonly revised: GuidanceRange;
  readonly announcedOn: PlainDate;
}

const mid = (r: GuidanceRange) => toDecimal(r.low).plus(toDecimal(r.high)).div(2);

/** Guidance raised: the revised range's midpoint is above the previous one's. */
export function guidanceRaisedSignal(g: GuidanceChange): Signal | null {
  const before = mid(g.previous);
  const after = mid(g.revised);
  if (!after.gt(before)) return null;
  const what = `${g.period} ${g.metric} guidance raised to ${money(g.revised.low, g.currency)}-${money(g.revised.high, g.currency).replace(`${g.currency} `, "")} from ${money(g.previous.low, g.currency)}-${money(g.previous.high, g.currency).replace(`${g.currency} `, "")}`;
  return {
    kind: "guidance_raised",
    direction: "opportunity",
    summary: what,
    firstAvailableOn: g.announcedOn,
    card: {
      what_happened: answer(`${what}.`, "company_guidance"),
      first_available: firstAvailable(g.announcedOn, "the guidance update", "company_guidance"),
      financial_impact: answer(`Midpoint up ${pct(after.div(before).minus(1).times(100))}.`, "analytical_inference"),
    },
  };
}

export interface ResultAgainstGuidance {
  readonly metric: string;
  readonly period: string;
  readonly currency: string;
  readonly guidance: GuidanceRange;
  readonly actual: DecimalInput;
  readonly reportedOn: PlainDate;
}

/** Guidance beaten: the reported figure is above the top of the guided range. */
export function guidanceBeatenSignal(r: ResultAgainstGuidance): Signal | null {
  const actual = toDecimal(r.actual);
  const high = toDecimal(r.guidance.high);
  if (!actual.gt(high)) return null;
  const what = `${r.period} ${r.metric} of ${money(actual, r.currency)} beat the top of guidance (${money(high, r.currency)}) by ${pct(actual.div(high).minus(1).times(100))}`;
  return {
    kind: "guidance_beaten",
    direction: "opportunity",
    summary: what,
    firstAvailableOn: r.reportedOn,
    card: {
      what_happened: answer(`${what}.`, "company_reported"),
      first_available: firstAvailable(r.reportedOn, "the results release", "company_reported"),
    },
  };
}

// --- Substantial holders ---------------------------------------------------

export interface SubstantialHolderNotice {
  readonly holder: string;
  readonly noticeOn: PlainDate;
  /** Voting power before and after, in percent. Zero before for a new holder. */
  readonly beforePercent: DecimalInput;
  readonly afterPercent: DecimalInput;
  /** Name of the form; the Australian notice when left out. */
  readonly notice?: string;
}

/** A new substantial holder (crosses 5%), or an existing one adding at least a point. */
export function substantialHolderSignal(n: SubstantialHolderNotice): Signal | null {
  const t = SIGNAL_THRESHOLDS;
  const before = toDecimal(n.beforePercent);
  const after = toDecimal(n.afterPercent);
  const crossed = before.lt(t.substantialHoldingPercent) && after.gte(t.substantialHoldingPercent);
  const added = before.gte(t.substantialHoldingPercent) && after.minus(before).gte(t.substantialAddPercent);
  if (!crossed && !added) return null;
  const what = crossed ? `${n.holder} became a substantial holder with ${pct(after)}` : `${n.holder} raised its holding from ${pct(before)} to ${pct(after)}`;
  return {
    kind: "substantial_holder",
    direction: "opportunity",
    summary: what,
    firstAvailableOn: n.noticeOn,
    card: {
      what_happened: answer(`${what}.`, "company_reported"),
      evidence: answer(`${n.notice ?? "Substantial holder notice"} released ${n.noticeOn}.`, "company_reported"),
      first_available: firstAvailable(n.noticeOn, "the substantial holder notice", "company_reported"),
    },
  };
}

// --- Short interest --------------------------------------------------------

export interface ShortPosition {
  /** Date of the reported short position (ASIC publishes with a lag). */
  readonly on: PlainDate;
  /** Reported short position as a percentage of shares on issue. */
  readonly percent: DecimalInput;
  readonly publishedOn: PlainDate;
}

/**
 * Short interest turning. Falling: from a peak above 5% in the last 90 days,
 * the latest figure is at least a third lower (shorts covering). Rising: the
 * latest figure is at or above 5% and at least half above the lowest figure of
 * the last 30 days, a warning.
 */
export function shortInterestSignal(series: readonly ShortPosition[]): Signal | null {
  const t = SIGNAL_THRESHOLDS;
  const s = [...series].sort((a, b) => compareDates(a.on, b.on));
  const last = s.at(-1);
  if (!last) return null;
  const latest = toDecimal(last.percent);
  const lookback = s.filter((x) => x !== last && compareDates(x.on, addDays(last.on, -t.shortLookbackDays)) >= 0);
  const peak = lookback.reduce<ShortPosition | null>((p, x) => (p === null || toDecimal(x.percent).gt(toDecimal(p.percent)) ? x : p), null);
  if (peak && toDecimal(peak.percent).gt(t.shortPeakPercent) && latest.lte(toDecimal(peak.percent).times(toDecimal(1).minus(t.shortFallShare)))) {
    const what = `Short interest fell to ${pct(latest)} from ${pct(peak.percent)} on ${peak.on}`;
    return {
      kind: "short_interest_falling",
      direction: "opportunity",
      summary: what,
      firstAvailableOn: last.publishedOn,
      card: {
        what_happened: answer(`${what}.`, "verified_fact"),
        evidence: answer(`ASIC short position reports for ${peak.on} and ${last.on}.`, "verified_fact"),
        first_available: firstAvailable(last.publishedOn, `ASIC published the ${last.on} short position`, "verified_fact"),
        why_overlooked: answer("Short sellers closing positions can mean the bearish view behind them has weakened; it can also be routine covering.", "analytical_inference"),
      },
    };
  }
  const recent = s.filter((x) => x !== last && compareDates(x.on, addDays(last.on, -t.shortRiseDays)) >= 0);
  const low = recent.reduce<ShortPosition | null>((p, x) => (p === null || toDecimal(x.percent).lt(toDecimal(p.percent)) ? x : p), null);
  if (low && latest.gte(t.shortPeakPercent) && toDecimal(low.percent).gt(0) && latest.gte(toDecimal(low.percent).times(toDecimal(1).plus(t.shortRiseShare)))) {
    const what = `Short interest rose to ${pct(latest)} from ${pct(low.percent)} on ${low.on}`;
    return {
      kind: "short_interest_rising",
      direction: "warning",
      summary: what,
      firstAvailableOn: last.publishedOn,
      card: {
        what_happened: answer(`${what}.`, "verified_fact"),
        first_available: firstAvailable(last.publishedOn, `ASIC published the ${last.on} short position`, "verified_fact"),
      },
    };
  }
  return null;
}

// --- Price below bear case -------------------------------------------------

export interface PriceAgainstBearCase {
  readonly price: DecimalInput;
  readonly priceOn: PlainDate;
  readonly bearValue: DecimalInput;
  readonly currency: string;
  /** Valuation version the bear value comes from, for the evidence line. */
  readonly valuationLabel: string;
  /** Company quality score out of 100, or null until the score engine exists. */
  readonly qualityScore: number | null;
}

/**
 * The share price is below the value in Orion's own bear scenario. Once
 * quality scores exist the signal needs a score of at least 65; until then it
 * fires and says the quality check is missing.
 */
export function priceBelowBearCaseSignal(p: PriceAgainstBearCase): Signal | null {
  const price = toDecimal(p.price);
  const bear = toDecimal(p.bearValue);
  if (!price.lt(bear) || bear.lte(0)) return null;
  if (p.qualityScore !== null && p.qualityScore < SIGNAL_THRESHOLDS.bearCaseMinQuality) return null;
  const below = toDecimal(1).minus(price.div(bear)).times(100);
  const quality = p.qualityScore === null ? " No quality score yet, so the quality check (65 or more) has not been applied." : ` Quality score ${p.qualityScore}.`;
  const what = `Price ${exactPriceText(price, p.currency)} on ${p.priceOn} is ${pct(below)} below the bear-case value of ${priceText(bear, p.currency)}`;
  return {
    kind: "price_below_bear_case",
    direction: "opportunity",
    summary: `${what}.${quality}`,
    firstAvailableOn: p.priceOn,
    card: {
      what_happened: answer(`${what}.`, "verified_fact"),
      evidence: answer(`Closing price ${p.priceOn}; bear value from ${p.valuationLabel}.`, "orion_assumption"),
      first_available: firstAvailable(p.priceOn, "the close that went below the bear-case value", "verified_fact"),
      priced_in: answer(`The price is below Orion's own bear case (${p.valuationLabel}), so the market prices in worse than that scenario, or the bear case is too kind.`, "analytical_inference"),
    },
  };
}

// --- Reaction to results ------------------------------------------------------

export interface ResultsNotice {
  readonly title: string;
  readonly releasedOn: PlainDate;
}

/**
 * The market moved the share a lot, on heavy trading, when results or guidance
 * came out (D-108). Notices can come before the open or after the close, so
 * the day of the notice and the next trading day both count, and nothing is
 * said until both closes are stored. `days` is oldest first, one per day. The
 * reaction's day is returned so two notices about one reaction give one signal.
 */
export function resultsReactionSignal(notice: ResultsNotice, days: readonly DayTraded[], currency: string): { readonly signal: Signal; readonly reactedOn: PlainDate } | null {
  const next = days.findIndex((d) => compareDates(d.date, notice.releasedOn) > 0);
  // No later close yet, or no close from before the notice to measure from.
  if (next < 1) return null;
  const sessions = days[next - 1]!.date === notice.releasedOn ? [next - 1, next] : [next];
  const moves = sessions.flatMap((i) => {
    const before = days[i - 1];
    // A long halt or a hole in the prices is not one day's reaction.
    if (!before || before.close.lte(0) || daysBetween(before.date, days[i]!.date) > 7) return [];
    return [{ i, before, move: days[i]!.close.div(before.close).minus(1) }];
  });
  if (moves.length === 0) return null;
  const top = moves.reduce((a, b) => (b.move.abs().gt(a.move.abs()) ? b : a));
  if (top.move.abs().lt(SIGNAL_THRESHOLDS.resultsMove) || !tradedLikeNews(days, top.i, SIGNAL_THRESHOLDS.resultsTurnover)) return null;
  const up = top.move.gt(0);
  const day = days[top.i]!;
  const what = `The share ${up ? "rose" : "fell"} ${pct(top.move.abs().times(100))} on ${day.date}, on at least ${SIGNAL_THRESHOLDS.resultsTurnover} times its usual trading, around "${notice.title.slice(0, 200)}" (${notice.releasedOn})`;
  return {
    reactedOn: day.date,
    signal: {
      kind: "results_reaction",
      direction: up ? "opportunity" : "warning",
      summary: `${what}. The market was surprised; read what changed. The whole market's move that day is not taken out.`,
      firstAvailableOn: day.date,
      card: {
        what_happened: answer(`${what}.`, "verified_fact"),
        evidence: answer(`Closing prices ${exactPriceText(top.before.close, currency)} (${top.before.date}) and ${exactPriceText(day.close, currency)} (${day.date}), and shares traded.`, "verified_fact"),
        first_available: firstAvailable(day.date, "the first close that shows the reaction", "verified_fact"),
        priced_in: answer("The news is public and the move above is already in the price. Whether more follows is not known.", "analytical_inference"),
      },
    },
  };
}

// --- The newest quarter -------------------------------------------------------

/** Sales growth and operating margin of the newest quarter both turned the same way (D-109). */
export function quarterTurnSignal(turn: QuarterTurn): Signal {
  const up = turn.direction === "up";
  const { latest, previous } = turn;
  const whole = (v: DecimalInput) => pct(toDecimal(v).times(100));
  const before = latest.operatingMargin!.minus(latest.marginChange!);
  const name = (q: QuarterTrend) => `${q.fiscalPeriod}${q.derived ? " (the year less three quarters)" : ""}`;
  const what = `In ${name(latest)} sales ${latest.revenueGrowth!.isNegative() ? "fell" : "grew"} ${whole(latest.revenueGrowth!.abs())} on a year earlier, after ${whole(previous.revenueGrowth!)} in ${name(previous)}, and the operating margin went from ${whole(before)} to ${whole(latest.operatingMargin!)}`;
  return {
    kind: up ? "quarter_turned_up" : "quarter_turned_down",
    direction: up ? "opportunity" : "warning",
    summary: `${what}. ${up ? "One good quarter is not a trend; check for one-off sales or costs." : "One bad quarter is not a trend; check for one-off costs such as a write-down."}`,
    firstAvailableOn: latest.periodEnd,
    card: {
      what_happened: answer(`${what}.`, "company_reported"),
      evidence: answer("Income statements in the company's SEC reports, compared by Orion with the same quarter a year earlier.", "company_reported"),
      first_available: firstAvailable(latest.periodEnd, "end of the quarter; the report comes about 25 to 60 days after, a little before Orion reads it", "company_reported"),
    },
  };
}

// --- Discovery pre-screen ----------------------------------------------------

export interface PrescreenSignalInput {
  /** Pre-screen total out of 100 and its confidence grade. */
  readonly total: DecimalInput;
  readonly grade: string;
  readonly rank: number;
  readonly ranked: number;
  readonly measured: number;
  readonly factors: number;
  /** The year the figures cover (e.g. "CY2025") and its end. */
  readonly period: string;
  readonly periodEnd: PlainDate;
  /** "Operating margin 24.1%" lines, in template order. */
  readonly valueLines: readonly string[];
  readonly strongest: string;
  readonly weakest: string;
}

/**
 * A US company Orion does not follow yet came out near the top of the monthly
 * pre-screen of every SEC filer (D-047 universe). Opens an idea so ollie can
 * decide whether to research it; it says nothing about price or value.
 */
export function prescreenSignal(p: PrescreenSignalInput): Signal {
  const total = toDecimal(p.total).toFixed(1);
  const what = `Ranked ${p.rank} of ${p.ranked} US companies on Orion's discovery pre-screen: ${total}/100 (confidence ${p.grade}, ${p.measured} of ${p.factors} factors measured) from ${p.period} SEC figures`;
  return {
    kind: "discovery_prescreen",
    direction: "opportunity",
    summary: `${what}. ${p.valueLines.join("; ")}. Strongest: ${p.strongest}; weakest: ${p.weakest}. No price or valuation is checked yet.`,
    firstAvailableOn: p.periodEnd,
    card: {
      what_happened: answer(`${what}.`, "analytical_inference"),
      evidence: answer(`${p.valueLines.join("; ")} (SEC XBRL frames for ${p.period}, computed by Orion's ratio library).`, "company_reported"),
      first_available: firstAvailable(p.periodEnd, `end of the ${p.period} figures; filed with the SEC within about 90 days after`, "company_reported"),
    },
  };
}

export interface AsxPrescreenSignalInput {
  readonly total: DecimalInput;
  readonly grade: string;
  readonly measured: number;
  readonly factors: number;
  readonly period: string;
  /** When the figures became public. */
  readonly knownAt: PlainDate;
  readonly valueLines: readonly string[];
  readonly strongest: string;
  readonly weakest: string;
  /** Labels of the signals that led Orion to look, e.g. "Director buying". */
  readonly ledBy: readonly string[];
  /** Provider accuracy for the lines used, e.g. 0.823. */
  readonly accuracy: number | null;
}

/**
 * An ASX company flagged by free signals got Orion's discovery pre-screen on
 * provider-standardised figures (FinancialFilings, D-048). The figures are not
 * checked against the report, so the card says so.
 */
export function asxPrescreenSignal(p: AsxPrescreenSignalInput): Signal {
  const total = toDecimal(p.total).toFixed(1);
  const accuracy = p.accuracy === null ? "" : `, rated about ${Math.round(p.accuracy * 100)}% accurate by the provider`;
  const what = `Discovery pre-screen ${total}/100 (confidence ${p.grade}, ${p.measured} of ${p.factors} factors measured) from ${p.period} figures standardised by FinancialFilings${accuracy}, looked at because of: ${p.ledBy.join(", ")}`;
  return {
    kind: "discovery_prescreen",
    direction: "opportunity",
    summary: `${what}. ${p.valueLines.join("; ")}. Strongest: ${p.strongest}; weakest: ${p.weakest}. Figures not checked against the annual report; no price or valuation is checked yet.`,
    firstAvailableOn: p.knownAt,
    card: {
      evidence: answer(`${p.valueLines.join("; ")} (FinancialFilings standardised ${p.period} statements, computed by Orion's ratio library; not checked against the report).`, "analytical_inference"),
    },
  };
}

export interface InflectionSignalInput {
  readonly rank: number;
  readonly ranked: number;
  /** Labels of the checks passed, e.g. "Revenue growth speeding up". */
  readonly passed: readonly string[];
  readonly measured: number;
  /** "Revenue growth 8.0% -> 21.0%" lines. */
  readonly lines: readonly string[];
  readonly period: string;
  readonly periodEnd: PlainDate;
}

/**
 * A US company Orion does not follow is turning up: at least two of the
 * inflection checks passed on SEC figures (revenue growth speeding up, margin
 * widening, free cash flow turning positive, share count falling). It finds
 * change early; it says nothing about quality, price or value.
 */
export function inflectionSignal(p: InflectionSignalInput): Signal {
  const what = `Ranked ${p.rank} of ${p.ranked} US companies turning up on Orion's inflection screen (${p.passed.length} of ${p.measured} checks measured passed: ${p.passed.join(", ").toLowerCase()}) from ${p.period} SEC figures`;
  return {
    kind: "discovery_inflection",
    direction: "opportunity",
    summary: `${what}. ${p.lines.join("; ")}. An improving business is not yet a good one; no quality score, price or valuation is checked yet.`,
    firstAvailableOn: p.periodEnd,
    card: {
      what_happened: answer(`${what}.`, "analytical_inference"),
      evidence: answer(`${p.lines.join("; ")} (SEC XBRL frames, computed by Orion).`, "company_reported"),
      first_available: firstAvailable(p.periodEnd, `end of the ${p.period} figures; filed with the SEC within about 90 days after`, "company_reported"),
    },
  };
}

// --- Public records: clinical trials and FDA recalls ------------------------

export interface StoppedTrial {
  readonly nctId: string;
  readonly title: string;
  /** e.g. "Phase 3 study terminated: futility at interim analysis" (trialChanges). */
  readonly summary: string;
  readonly sponsor: string;
  /** When the registry published the update. */
  readonly postedOn: PlainDate;
}

/** A late-stage study of a held or watched company stopped early: a warning, never a buy idea. */
export function trialStoppedSignal(t: StoppedTrial): Signal {
  const what = `${t.sponsor}: ${t.summary} (${t.nctId}, ${t.title.slice(0, 160)})`;
  return {
    kind: "trial_stopped",
    direction: "warning",
    summary: what,
    firstAvailableOn: t.postedOn,
    card: {
      what_happened: answer(`${what}.`, "verified_fact"),
      first_available: firstAvailable(t.postedOn, `ClinicalTrials.gov posted the update to ${t.nctId}`, "verified_fact"),
    },
  };
}

export interface SeriousRecall {
  readonly recallNumber: string;
  readonly firm: string;
  readonly product: "drug" | "device";
  readonly description: string;
  readonly reason: string;
  /** Date of the FDA enforcement report, when the recall became public as classified. */
  readonly reportedOn: PlainDate;
}

/** A Class I recall (reasonable chance of serious harm) by a held or watched company: a warning. */
export function seriousRecallSignal(r: SeriousRecall): Signal {
  const what = `FDA Class I ${r.product} recall ${r.recallNumber} by ${r.firm}: ${r.description.slice(0, 160)}. Reason: ${r.reason.slice(0, 200)}`;
  return {
    kind: "serious_recall",
    direction: "warning",
    summary: what,
    firstAvailableOn: r.reportedOn,
    card: {
      what_happened: answer(`${what}.`, "verified_fact"),
      first_available: firstAvailable(r.reportedOn, `the FDA enforcement report listed recall ${r.recallNumber}`, "verified_fact"),
    },
  };
}

export interface TenementSignalInput {
  readonly tenementId: string;
  /** Title type as the register writes it, e.g. "MINING LEASE". */
  readonly type: string;
  readonly holders: readonly string[];
  /** The day of the grant or of the title's end on the register. */
  readonly on: PlainDate;
  /** Why the title ended, as the register gives it. */
  readonly reason?: string | null;
}

/** A mining-stage title granted in WA to a held or watched company: a step from exploring to mining. */
export function miningLeaseGrantedSignal(t: TenementSignalInput): Signal {
  const what = `WA ${t.type.toLowerCase()} ${t.tenementId} granted to ${t.holders.join(", ")}`;
  return {
    kind: "mining_lease_granted",
    direction: "opportunity",
    summary: what,
    firstAvailableOn: t.on,
    card: {
      what_happened: answer(`${what}.`, "verified_fact"),
      first_available: firstAvailable(t.on, `the WA mining tenement register shows ${t.tenementId} granted`, "verified_fact"),
    },
  };
}

/** A mining-stage title of a held or watched company surrendered, forfeited, refused or expired: a warning. */
export function miningLeaseEndedSignal(t: TenementSignalInput): Signal {
  const what = `WA ${t.type.toLowerCase()} ${t.tenementId} held by ${t.holders.join(", ")} ended (${(t.reason ?? "reason not given").toLowerCase()})`;
  return {
    kind: "mining_lease_ended",
    direction: "warning",
    summary: what,
    firstAvailableOn: t.on,
    card: {
      what_happened: answer(`${what}.`, "verified_fact"),
      first_available: firstAvailable(t.on, `the WA register of dead tenements lists ${t.tenementId}`, "verified_fact"),
    },
  };
}
