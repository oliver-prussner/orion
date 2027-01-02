import { addDays, addMonths, addYears, dateFromParts, dateParts, type PlainDate } from "@/core/finance";
import type { ThesisPillar } from "@/core/theses/structure";

/**
 * Catalyst calendar (roadmap D3, issue #115): what is coming up for the
 * companies ollie holds or watches, from free sources and published rules.
 *
 * - Company reporting dates. An ASX company must lodge half-year and full-year
 *   results within two months of the period's end (Listing Rules 4.2A, 4.3A),
 *   hold its AGM within five months of the year's end (Corporations Act s250N)
 *   and, if it reports quarterly cash flows, lodge them within a month of the
 *   quarter's end (Listing Rules 4.7B, 5.5). Mining and oil companies report on
 *   every quarter in that time as well (Listing Rules 5.1 to 5.4). A US company files its 10-K within
 *   90 days and 10-Qs within 45 days at the latest (60 and 40 for the largest).
 *   Most tell the market earlier, in an 8-K under item 2.02, and that is the day
 *   the shares move, so a company that did so last year is expected to again.
 *   When Orion saw last year's report, the expected date is 52 weeks on from it,
 *   the same weekday: right to the day for half of 30 US results checked on
 *   29 Dec 2026 and within a week for 29, against 1 in 30 for the same date (D-137).
 *   Otherwise it is the latest date the rules allow. These are always expected
 *   dates, never confirmed.
 * - Ex-dividend and payment dates the price provider has published (confirmed).
 * - Dates in the newest report ollie accepted, such as a trial result or a
 *   court date (D-138). A results date the company has announced replaces the
 *   expected one, and one the research worked out replaces a bare legal deadline.
 * - Dates ollie typed in (catalyst_events), which win over an expected date of
 *   the same kind within a month.
 * - Market-wide: RBA cash rate decisions (the RBA's published schedule) and
 *   S&P/ASX quarterly index rebalances (announced after the close on the first
 *   Friday of March, June, September and December; effective before the open
 *   on the Monday after the third Friday, as in S&P DJI's announcements).
 *
 * Pure: the loader in ./load.ts gathers the inputs.
 */

export type CalendarKind =
  | "results"
  | "half_year_results"
  | "quarterly_report"
  | "annual_filing"
  | "quarterly_filing"
  | "agm"
  | "ex_dividend"
  | "dividend_payment"
  | "investor_day"
  | "index_rebalance"
  | "rate_decision"
  | "other";

export interface CalendarEntry {
  /** Stable across runs: a typed-in event's id, or a key naming the period. */
  readonly id: string;
  /** Null for a market-wide date. */
  readonly securityId: string | null;
  readonly ticker: string | null;
  readonly kind: CalendarKind;
  readonly eventDate: PlainDate;
  readonly confirmed: boolean;
  readonly title: string;
  /** Where the date comes from, in plain words. */
  readonly sourceDescription: string;
  readonly sourceUrl: string | null;
  /** True for a date ollie typed in. */
  readonly manual: boolean;
  /** True when an expected date is only the last day the rules allow. */
  readonly atDeadline?: boolean;
  /** Thesis pillars to watch on the day, with why (empty when none apply). */
  readonly watch: readonly string[];
}

export type Market = "ASX" | "US" | "other";

/** A past report Orion saw (event or filing), used to date next year's. */
export interface PastReport {
  /** "earnings" is a US company's results announcement (8-K item 2.02), which comes before its 10-K or 10-Q. */
  readonly kind: "results" | "half_year_results" | "quarterly_report" | "agm" | "annual_filing" | "quarterly_filing" | "earnings";
  readonly date: PlainDate;
}

export interface CompanyInput {
  readonly securityId: string;
  readonly ticker: string;
  readonly market: Market;
  /** The company's financial year end (month and day) and whether it was assumed. */
  readonly yearEnd: { readonly month: number; readonly day: number; readonly assumed: boolean };
  /** ASX companies that report each quarter: an Appendix 4C or 5B, or a mining company's activities (`isMiner`). */
  readonly quarterlyReporter: boolean | "mining";
  readonly past: readonly PastReport[];
  readonly pillars: readonly ThesisPillar[];
}

export interface DividendDate {
  readonly securityId: string;
  readonly ticker: string;
  readonly exDate: PlainDate;
  readonly payDate: PlainDate | null;
  readonly provider: string;
}

export interface ManualCatalyst {
  readonly id: string;
  readonly securityId: string;
  readonly ticker: string;
  readonly kind: "results" | "agm" | "ex_dividend" | "dividend_payment" | "investor_day" | "other";
  readonly eventDate: PlainDate;
  readonly confirmed: boolean;
  readonly title: string;
  readonly sourceDescription: string;
  readonly sourceUrl: string | null;
}

/** Default year ends when Orion has no statements: most ASX companies use 30 June, most US companies 31 December. */
export const DEFAULT_YEAR_END: Record<Market, { month: number; day: number }> = { ASX: { month: 6, day: 30 }, US: { month: 12, day: 31 }, other: { month: 12, day: 31 } };

/**
 * RBA Monetary Policy Board decision days, as published on the RBA's calendar
 * (https://www.rba.gov.au/schedules-events/calendar/, read 2026-12-19).
 * Statements at 2.30 pm Sydney time. Add the next year's when the RBA publishes it.
 */
export const RBA_DECISION_DAYS: readonly string[] = [
  "2026-02-03", "2026-03-17", "2026-05-05", "2026-06-16", "2026-08-11", "2026-09-29", "2026-11-03", "2026-12-08",
  "2027-02-09", "2027-03-23", "2027-05-04", "2027-06-22", "2027-08-10", "2027-09-28", "2027-11-02", "2027-12-14",
];
const RBA_CALENDAR_URL = "https://www.rba.gov.au/schedules-events/calendar/";
const SP_ASX_URL = "https://www.spglobal.com/spdji/en/index-family/equity/asia-pacific/australia/";

/** A month is matched within this many days either side when a typed-in date replaces an expected one. */
const REPLACE_WINDOW_DAYS = 31;
/** Last year's report counts when it came within this many days after the period's deadline. */
const LATE_SLACK_DAYS = 20;

const isMonthEnd = (d: PlainDate) => addDays(d, 1).endsWith("-01");
const endOfMonth = (d: PlainDate) => {
  const { year, month } = dateParts(d);
  return addDays(addMonths(dateFromParts(year, month, 1), 1), -1);
};
/** Months after a period end, keeping month ends at month ends (30 June + 2 = 31 August). */
const monthsAfter = (d: PlainDate, n: number) => (isMonthEnd(d) ? endOfMonth(addMonths(d, n)) : addMonths(d, n));

/** The year-end date in a given year, clamped for 29 February. */
function yearEndIn(year: number, yearEnd: { month: number; day: number }): PlainDate {
  const last = dateParts(endOfMonth(dateFromParts(year, yearEnd.month, 1))).day;
  return dateFromParts(year, yearEnd.month, Math.min(yearEnd.day, last));
}

interface Rule {
  readonly kind: PastReport["kind"];
  readonly label: string;
  /** Period ends this rule applies to, given one year end. */
  readonly periods: (yearEnd: PlainDate) => PlainDate[];
  readonly deadline: (periodEnd: PlainDate) => PlainDate;
  readonly why: string;
}

const quarterEnds = (ye: PlainDate) => [0, 3, 6, 9].map((m) => monthsAfter(ye, -m));

const ASX_RULES: readonly Rule[] = [
  { kind: "results", label: "Full-year results (Appendix 4E)", periods: (ye) => [ye], deadline: (p) => monthsAfter(p, 2), why: "ASX Listing Rule 4.3A: within two months of the year's end" },
  { kind: "half_year_results", label: "Half-year results (Appendix 4D)", periods: (ye) => [monthsAfter(ye, -6)], deadline: (p) => monthsAfter(p, 2), why: "ASX Listing Rule 4.2A: within two months of the half-year's end" },
  { kind: "agm", label: "Annual general meeting", periods: (ye) => [ye], deadline: (p) => monthsAfter(p, 5), why: "Corporations Act s250N: within five months of the year's end" },
];
const ASX_QUARTERLY: Rule = { kind: "quarterly_report", label: "Quarterly cash flow report (Appendix 4C/5B)", periods: quarterEnds, deadline: (p) => monthsAfter(p, 1), why: "ASX Listing Rules 4.7B and 5.5: within a month of the quarter's end" };
const ASX_MINING_QUARTERLY: Rule = { ...ASX_QUARTERLY, label: "Quarterly activities report", why: "ASX Listing Rules 5.1 to 5.5: mining companies report within a month of the quarter's end" };

const MINING_NAME = /\b(resources?|minerals?|metals?|mining|mines?|gold|goldfields?|silver|lithium|copper|nickel|uranium|zinc|tin|iron ore|rare earths?|exploration|graphite|tungsten|cobalt|coal|petroleum|oil|gas)\b/i;
/** Whether an ASX company most likely digs or drills, from its name; a known sector outside Materials and Energy rules it out. */
export const isMiner = (name: string, sector: string | null | undefined): boolean => (!sector || sector === "Materials" || sector === "Energy") && MINING_NAME.test(name);

const US_RULES: readonly Rule[] = [
  { kind: "annual_filing", label: "Annual report (Form 10-K)", periods: (ye) => [ye], deadline: (p) => addDays(p, 90), why: "SEC: 10-K within 60 to 90 days of the year's end, by company size" },
  { kind: "quarterly_filing", label: "Quarterly report (Form 10-Q)", periods: (ye) => [3, 6, 9].map((m) => monthsAfter(ye, -m)), deadline: (p) => addDays(p, 45), why: "SEC: 10-Q within 40 to 45 days of the quarter's end, by company size" },
];

const US_EARNINGS: readonly Rule[] = US_RULES.map((r) => ({ ...r, kind: "earnings", label: "Results" }));
/** An 8-K this soon after a period's end is an early hint or about the period before, not its results. */
const TOO_SOON_DAYS = 8;
/**
 * Unless the report itself followed within this many days: a company with
 * 12-week quarters, such as Costco, closes its books weeks before the month's
 * end its quarter is counted to, and announces days after that.
 */
const REPORT_FOLLOWS_DAYS = 7;
/** 52 weeks: companies keep the weekday, not the date. */
const YEAR_OF_WEEKS_DAYS = 364;

const fmt = (d: PlainDate) => {
  const { year, month, day } = dateParts(d);
  return `${day} ${["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][month - 1]} ${year}`;
};

/** Expected reporting dates for one company between `from` and `to` (inclusive). */
export function expectedCompanyDates(c: CompanyInput, from: PlainDate, to: PlainDate): CalendarEntry[] {
  const rules: readonly Rule[] = c.market === "ASX" ? [...ASX_RULES, ...(c.quarterlyReporter ? [c.quarterlyReporter === "mining" ? ASX_MINING_QUARTERLY : ASX_QUARTERLY] : [])] : c.market === "US" ? [...(c.past.some((r) => r.kind === "earnings") ? US_EARNINGS : []), ...US_RULES] : [];
  const announced = new Set<PlainDate>();
  const out: CalendarEntry[] = [];
  const { year: y0 } = dateParts(from);
  const { year: y1 } = dateParts(to);
  for (const rule of rules) {
    const kind: CalendarKind = rule.kind === "earnings" ? "results" : rule.kind;
    const periods = new Set<PlainDate>();
    for (let y = y0 - 1; y <= y1 + 1; y++) for (const p of rule.periods(yearEndIn(y, c.yearEnd))) periods.add(p);
    for (const p of [...periods].sort()) {
      const deadline = rule.deadline(p);
      const window = (end: PlainDate) => (r: PastReport) => r.kind === rule.kind && r.date > (rule.kind === "earnings" ? addDays(end, TOO_SOON_DAYS) : end) && r.date <= addDays(rule.deadline(end), LATE_SLACK_DAYS);
      // Already out for this period: nothing to expect.
      if (c.past.some(window(p))) continue;
      // The report usually comes with the results or days later: one date to watch, not two.
      if (announced.has(p)) continue;
      const first = (reports: readonly PastReport[]) => [...reports].sort((a, b) => (a.date < b.date ? -1 : 1))[0];
      let lastYear = first(c.past.filter(window(addYears(p, -1))));
      if (!lastYear && rule.kind === "earnings") {
        const end = addYears(p, -1);
        const report = first(c.past.filter((r) => (r.kind === "annual_filing" || r.kind === "quarterly_filing") && r.date > end && r.date <= addDays(rule.deadline(end), LATE_SLACK_DAYS)));
        lastYear = report && first(c.past.filter((r) => r.kind === "earnings" && r.date <= report.date && r.date >= addDays(report.date, -REPORT_FOLLOWS_DAYS)));
      }
      let date = deadline;
      let basis = `Latest date allowed (${rule.why})`;
      if (lastYear) {
        const anniversary = addDays(lastYear.date, YEAR_OF_WEEKS_DAYS);
        if (anniversary >= from) {
          date = anniversary;
          basis = `52 weeks after last year's (${fmt(lastYear.date)}); due by ${fmt(deadline)}`;
        } else {
          basis = `Last year's came on ${fmt(lastYear.date)} and this one has not been seen yet; due by ${fmt(deadline)}`;
        }
      }
      // Results are only expected on last year's pattern; without it the report's own deadline is the date to show.
      if (rule.kind === "earnings") {
        if (!lastYear || date === deadline) continue;
        announced.add(p);
      }
      if (date < from || date > to) continue;
      const assumed = c.yearEnd.assumed ? ` Year end assumed to be ${c.yearEnd.day}/${c.yearEnd.month}.` : "";
      out.push({
        id: `expected:${c.securityId}:${rule.kind}:${p}`,
        securityId: c.securityId,
        ticker: c.ticker,
        kind,
        eventDate: date,
        confirmed: false,
        title: `${rule.label}, period ended ${fmt(p)} (expected)`,
        sourceDescription: `${basis}.${assumed}`,
        sourceUrl: null,
        manual: false,
        ...(date === deadline ? { atDeadline: true } : {}),
        watch: watchFor(kind, c.pillars),
      });
    }
  }
  return out;
}

const STATEMENT_METRICS_EXCLUDED = new Set(["price", "short_interest", "management_hit_rate"]);
const TOPICS: Partial<Record<CalendarKind, RegExp>> = {
  quarterly_report: /cash|runway|fund|burn|dilut|rais|explor|drill|production/i,
  agm: /management|board|governance|remunerat|capital allocation|director|promise/i,
  ex_dividend: /dividend|yield|payout|franking|income|distribution/i,
  dividend_payment: /dividend|yield|payout|franking|income|distribution/i,
  investor_day: /strategy|guidance|growth|target|management|promise/i,
};
const REPORTING: ReadonlySet<CalendarKind> = new Set(["results", "half_year_results", "annual_filing", "quarterly_filing"]);

/**
 * Pillars to watch on a date, with why: reported figures test the pillars that
 * hold statement metrics (and management's record); other dates test the
 * pillars whose words match their subject. Pure.
 */
export function watchFor(kind: CalendarKind, pillars: readonly ThesisPillar[]): string[] {
  const out: string[] = [];
  for (const p of pillars) {
    const text = [p.title, p.killCriteria, ...p.indicators.map((i) => i.label)].join(" ");
    if (REPORTING.has(kind)) {
      const metrics = p.indicators.filter((i) => i.kind === "metric" && !STATEMENT_METRICS_EXCLUDED.has(i.metric)).map((i) => i.label);
      const record = p.indicators.some((i) => i.kind === "metric" && i.metric === "management_hit_rate");
      if (metrics.length > 0) out.push(`${p.title}: the new figures test ${metrics.join(", ")}`);
      else if (record) out.push(`${p.title}: management's promises are checked against what is reported`);
      continue;
    }
    const topic = TOPICS[kind];
    if (topic?.test(text)) out.push(`${p.title}: kill criteria "${p.killCriteria.length > 120 ? `${p.killCriteria.slice(0, 117)}...` : p.killCriteria}"`);
  }
  return out;
}

/** Third (or first) Friday of a month. */
function nthFriday(year: number, month: number, n: number): PlainDate {
  const first = dateFromParts(year, month, 1);
  const weekday = new Date(`${first}T00:00:00Z`).getUTCDay();
  return addDays(first, ((5 - weekday + 7) % 7) + (n - 1) * 7);
}

/** RBA decisions and S&P/ASX rebalances between `from` and `to`. */
export function marketDates(from: PlainDate, to: PlainDate): CalendarEntry[] {
  const out: CalendarEntry[] = [];
  for (const d of RBA_DECISION_DAYS) {
    if (d < from || d > to) continue;
    out.push({ id: `market:rba:${d}`, securityId: null, ticker: null, kind: "rate_decision", eventDate: d as PlainDate, confirmed: true, title: "RBA cash rate decision (2.30 pm Sydney)", sourceDescription: "RBA calendar of Monetary Policy Board meetings", sourceUrl: RBA_CALENDAR_URL, manual: false, watch: [] });
  }
  const { year: y0 } = dateParts(from);
  const { year: y1 } = dateParts(to);
  for (let y = y0; y <= y1; y++) {
    for (const m of [3, 6, 9, 12]) {
      const announced = nthFriday(y, m, 1);
      const effective = addDays(nthFriday(y, m, 3), 3);
      const label = ["", "", "", "March", "", "", "June", "", "", "September", "", "", "December"][m];
      const rule = "S&P DJI's quarterly rebalance timetable: changes announced after the close on the first Friday, effective before the open on the Monday after the third Friday";
      if (announced >= from && announced <= to) out.push({ id: `market:sp-asx:${y}-${m}:announced`, securityId: null, ticker: null, kind: "index_rebalance", eventDate: announced, confirmed: false, title: `S&P/ASX ${label} rebalance announced (after the close, expected)`, sourceDescription: rule, sourceUrl: SP_ASX_URL, manual: false, watch: [] });
      if (effective >= from && effective <= to) out.push({ id: `market:sp-asx:${y}-${m}:effective`, securityId: null, ticker: null, kind: "index_rebalance", eventDate: effective, confirmed: false, title: `S&P/ASX ${label} rebalance takes effect (expected)`, sourceDescription: rule, sourceUrl: SP_ASX_URL, manual: false, watch: [] });
    }
  }
  return out;
}

/** Ex-dividend and payment dates from the price provider, between `from` and `to`. */
export function dividendDates(dividends: readonly DividendDate[], pillars: ReadonlyMap<string, readonly ThesisPillar[]>, from: PlainDate, to: PlainDate): CalendarEntry[] {
  const out: CalendarEntry[] = [];
  for (const d of dividends) {
    const source = `Dividend declared, as published by ${d.provider === "eodhd" ? "EODHD" : d.provider}`;
    const own = pillars.get(d.securityId) ?? [];
    if (d.exDate >= from && d.exDate <= to) out.push({ id: `dividend:${d.securityId}:${d.exDate}:ex`, securityId: d.securityId, ticker: d.ticker, kind: "ex_dividend", eventDate: d.exDate, confirmed: true, title: "Ex-dividend date", sourceDescription: source, sourceUrl: null, manual: false, watch: watchFor("ex_dividend", own) });
    if (d.payDate && d.payDate >= from && d.payDate <= to) out.push({ id: `dividend:${d.securityId}:${d.exDate}:paid`, securityId: d.securityId, ticker: d.ticker, kind: "dividend_payment", eventDate: d.payDate, confirmed: true, title: "Dividend paid", sourceDescription: source, sourceUrl: null, manual: false, watch: [] });
  }
  return out;
}

/** Which calendar kinds a typed-in kind stands for, when it replaces an expected date. */
const REPLACES: Record<ManualCatalyst["kind"], readonly CalendarKind[]> = {
  results: ["results", "half_year_results", "quarterly_report", "annual_filing", "quarterly_filing"],
  agm: ["agm"],
  ex_dividend: ["ex_dividend"],
  dividend_payment: ["dividend_payment"],
  investor_day: [],
  other: [],
};

/** A dated event in the newest report ollie accepted (AnalystFields catalysts). */
export interface ResearchDate {
  readonly securityId: string;
  readonly ticker: string;
  readonly date: PlainDate;
  readonly confirmed: boolean;
  readonly description: string;
  readonly whatToWatch?: string;
  /** The day the report reflects. */
  readonly asOf: PlainDate;
}

const REPORTS_RESULTS = /\bresults?\b/i;
/** "Results of a trial" move a share too, but are not the company's accounts. */
const NOT_ACCOUNTS = /\b(trial|study|drill|assay|vote|review|appeal|auction|tender)/i;
const isResults = (r: ResearchDate) => REPORTS_RESULTS.test(r.description) && !NOT_ACCOUNTS.test(r.description);
/** The research format gives the first of the month when only the month is known. */
const onlyMonthKnown = (r: ResearchDate) => !r.confirmed && r.date.endsWith("-01");

export interface CalendarInput {
  /** Dates from accepted research. */
  readonly research?: readonly ResearchDate[];
  readonly from: PlainDate;
  readonly to: PlainDate;
  readonly companies: readonly CompanyInput[];
  readonly dividends: readonly DividendDate[];
  readonly manual: readonly ManualCatalyst[];
  /** Include RBA decisions and index rebalances. */
  readonly market: boolean;
}

/** The whole calendar, soonest first. A typed-in date replaces an expected one of the same kind within a month. */
export function buildCalendar(input: CalendarInput): CalendarEntry[] {
  const pillars = new Map(input.companies.map((c) => [c.securityId, c.pillars]));
  const manual: CalendarEntry[] = input.manual
    .filter((m) => m.eventDate >= input.from && m.eventDate <= input.to)
    .map((m) => ({ ...m, manual: true, watch: watchFor(m.kind, pillars.get(m.securityId) ?? []) }));
  const replaced = (e: CalendarEntry) =>
    input.manual.some((m) => m.securityId === e.securityId && REPLACES[m.kind].includes(e.kind) && Math.abs(new Date(`${m.eventDate}T00:00:00Z`).getTime() - new Date(`${e.eventDate}T00:00:00Z`).getTime()) <= REPLACE_WINDOW_DAYS * 86_400_000);
  const days = (a: PlainDate, b: PlainDate) => Math.abs(new Date(`${a}T00:00:00Z`).getTime() - new Date(`${b}T00:00:00Z`).getTime()) / 86_400_000;
  // Reports are expected in the ordinary way when research only knows the month.
  const research = (input.research ?? []).filter((r) => !(isResults(r) && onlyMonthKnown(r)));
  const REPORT_KINDS = REPLACES.results;
  const betterKnown = (e: CalendarEntry) => REPORT_KINDS.includes(e.kind) && research.some((r) => r.securityId === e.securityId && isResults(r) && days(r.date, e.eventDate) <= REPLACE_WINDOW_DAYS && (r.confirmed || e.atDeadline === true));
  const generated = [
    ...input.companies.flatMap((c) => expectedCompanyDates(c, input.from, input.to)),
    ...dividendDates(input.dividends, pillars, input.from, input.to),
    ...(input.market ? marketDates(input.from, input.to) : []),
  ].filter((e) => !replaced(e) && !betterKnown(e));
  const fromResearch: CalendarEntry[] = research
    .filter((r) => r.date >= input.from && r.date <= input.to)
    .filter((r) => !input.manual.some((m) => m.securityId === r.securityId && m.eventDate === r.date && m.title === r.description))
    .map((r) => ({
      id: `research:${r.securityId}:${r.date}:${r.description.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60)}`,
      securityId: r.securityId,
      ticker: r.ticker,
      kind: isResults(r) ? ("results" as const) : ("other" as const),
      eventDate: r.date,
      confirmed: r.confirmed,
      title: r.confirmed || /expected|likely|estimate/i.test(r.description) ? r.description : `${r.description} (expected)`,
      sourceDescription: `Your accepted research of ${fmt(r.asOf)}${onlyMonthKnown(r) ? "; the day may not be known, only the month" : ""}`,
      sourceUrl: null,
      manual: false,
      watch: [...(r.whatToWatch ? [r.whatToWatch] : []), ...watchFor(isResults(r) ? "results" : "other", pillars.get(r.securityId) ?? [])],
    }))
    // Last year's pattern stands unless the company has announced the day; a typed-in date always does.
    .filter((e) => !replaced(e) && !(e.kind === "results" && !e.confirmed && generated.some((g) => g.securityId === e.securityId && REPORT_KINDS.includes(g.kind) && days(g.eventDate, e.eventDate) <= REPLACE_WINDOW_DAYS)));
  return [...manual, ...generated, ...fromResearch].sort((a, b) => (a.eventDate < b.eventDate ? -1 : a.eventDate > b.eventDate ? 1 : Number(a.ticker === null) - Number(b.ticker === null) || (a.ticker ?? "").localeCompare(b.ticker ?? "") || a.id.localeCompare(b.id)));
}

const FULL_YEAR = /appendix\s*4e|full[- ]year (results|report|financial)|annual results|preliminary final/i;
const HALF_YEAR = /appendix\s*4d|half[- ]year (results|report|financial)|interim (results|report)/i;
const QUARTERLY = /\b(quarterly\s+(activities|cash\s*flow)|appendix\s*(4c|5b))\b/i;
/** Other names a quarter's report goes by. Companies with no duty to report use them too. */
const QUARTERLY_LOOSE = /\bquarterly\s+(report|results|update|production)\b/i;
const AGM = /\bagm\b|annual general meeting/i;

/** Whether a title names the report the listing rules ask for each quarter. */
export const isQuarterlyForm = (title: string): boolean => QUARTERLY.test(title);

/** What kind of report a stored event is, if any (to date next year's). Pure. */
export function pastReportOf(e: { kind: string; title: string; details: Record<string, unknown> }): PastReport["kind"] | null {
  if (e.kind === "filing") {
    const form = typeof e.details.form === "string" ? e.details.form : "";
    if (form === "10-K") return "annual_filing";
    if (form === "10-Q") return "quarterly_filing";
    return null;
  }
  if (e.kind !== "announcement" && e.kind !== "shared_link") return null;
  if (QUARTERLY.test(e.title)) return "quarterly_report";
  if (HALF_YEAR.test(e.title)) return "half_year_results";
  if (FULL_YEAR.test(e.title)) return "results";
  if (AGM.test(e.title) && !/notice of/i.test(e.title)) return "agm";
  if (QUARTERLY_LOOSE.test(e.title)) return "quarterly_report";
  return null;
}
