import { readableTitle } from "@/core/events/routine";
import type { OrionEvent } from "@/core/db/repositories/events";
import { addDays, compareDates, dateInTimeZone, type PlainDate } from "@/core/finance";
import { SIGNAL_THRESHOLDS } from "@/core/research/signals";

/**
 * Filing red flags (ollie's early-signal list, 2026-12-25): an auditor change,
 * a report that will be late, past accounts no longer reliable, a class action
 * announced to the ASX, founders or directors selling shares, and news filed
 * when fewest people are watching (after the close on a Friday, at a weekend,
 * or the evening before Christmas or New Year). Pure: reads stored events only.
 * A flag is a reason to look, never a verdict: auditors change for ordinary
 * reasons, and late notices are sometimes filed and then met.
 */

export type FilingFlag = "auditor_change" | "late_report" | "restatement" | "class_action" | "insider_sale";
export type FilingTiming = "friday_evening" | "weekend" | "holiday_eve";

export const FILING_FLAG_LABELS: Record<FilingFlag, string> = {
  auditor_change: "auditor change",
  late_report: "report will be late",
  restatement: "past accounts no longer reliable",
  class_action: "class action",
  insider_sale: "founders or directors sold shares",
};

export const TIMING_LABELS: Record<FilingTiming, string> = {
  friday_evening: "after the close on a Friday",
  weekend: "at a weekend",
  holiday_eve: "the evening before a holiday",
};

/** Exchange close in local time (both ASX and US markets close at 4 pm). */
const CLOSE_HOUR = 16;

const ASX_AUDITOR = /\b(change|resignation|appointment|replacement) of (the )?auditor\b|\bauditor('s)? (resign|resignation|change|rotation)\b/i;
const ASX_LATE = /\b(late|delay(ed)?( in)?( the)?) (lodgement|lodging|filing)\b|\bunable to (lodge|release)\b|\bextension of time to lodge\b/i;
/** A new class action. Titles about how one is going or ended are old news, and often good news. */
const ASX_CLASS_ACTION = /\bclass action\b/i;
const CLASS_ACTION_LATER = /\b(settle\w*|dismiss\w*|discontinu\w*|judge?ment|approv\w*|updat\w*|appeal\w*|won|win|wins|success\w*|resol\w*|withdraw\w*|conclu\w*|outcome|decision|insurance)\b/i;

/**
 * A company telling the ASX that its own founders, directors or executives sold
 * shares (D-126). Sales large enough for an announcement are usually block
 * trades, which the director's notice may not describe plainly enough to read.
 */
const INSIDER = String.raw`(?:(?:co-?)?founders?|directors?|chair(?:man|woman|person)?|ceo|cfo|executives?|management)(?:'s?|s')?`;
const SOLD = String.raw`(?:sell-?\s?down|(?:sale|disposal) of (?:[\w.,]+ ){0,4}(?:shares|securities|shareholding|holding|stake)|share sale|(?:sells?|sold|selling) (?:[\w.,%]+ ){0,4}(?:shares|securities|shareholding|holding|stake))`;
const ASX_INSIDER_SALE = new RegExp(String.raw`\b${INSIDER}\b.*\b${SOLD}\b|\b${SOLD}\b.*\b${INSIDER}\b`, "i");
/** Sales by the company, for holders of small parcels, or only spoken of. */
const NOT_INSIDER_SALE = /\b(facility|unmarketable|small parcels?|recommend\w*|offer|takeover|scheme|escrow|lock-?up|no|not|denies|business|assets?|subsidiary|employee|plan|purchas\w*|bought|buys?)\b/i;

/** Which red flag a stored event is, if any: SEC form and 8-K items, or an ASX announcement title. */
export function filingRedFlag(e: Pick<OrionEvent, "kind" | "title" | "details" | "source">): FilingFlag | null {
  const form = secForm(e);
  const items = Array.isArray(e.details.items) ? e.details.items.filter((i): i is string => typeof i === "string") : [];
  if (form.startsWith("NT ")) return "late_report";
  if (form === "8-K" && items.includes("4.02")) return "restatement";
  if (form === "8-K" && items.includes("4.01")) return "auditor_change";
  if (e.kind === "announcement") {
    if (ASX_AUDITOR.test(e.title)) return "auditor_change";
    if (ASX_LATE.test(e.title)) return "late_report";
    if (ASX_CLASS_ACTION.test(e.title) && !CLASS_ACTION_LATER.test(e.title)) return "class_action";
  }
  // The feed files these under directors' dealings or under capital, so either kind counts.
  if (e.kind === "announcement" || e.kind === "insider_trade") {
    if (e.source !== "sec-edgar" && ASX_INSIDER_SALE.test(e.title) && !NOT_INSIDER_SALE.test(e.title)) return "insider_sale";
  }
  return null;
}

/** The exchange's time zone for an event's source: SEC filings in New York, everything else in Sydney. */
export function eventTimeZone(source: string): string {
  return source === "sec-edgar" ? "America/New_York" : "Australia/Sydney";
}

/** When a release time falls where it is least likely to be read; null for ordinary trading hours or evenings. */
export function filingTiming(publishedAt: Date, timeZone: string): FilingTiming | null {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(publishedAt);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const weekday = get("weekday");
  const hour = Number(get("hour"));
  const monthDay = `${get("month")}-${get("day")}`;
  if (weekday === "Sat" || weekday === "Sun") return "weekend";
  if (hour < CLOSE_HOUR) return null;
  if (monthDay === "12-24" || monthDay === "12-31") return "holiday_eve";
  if (weekday === "Fri") return "friday_evening";
  return null;
}

/** Event categories where a quiet release time is worth pointing out: bad news is the kind that gets buried. */
const BURIABLE = new Set(["governance", "guidance", "results", "other"]);

/**
 * Whether a filing is news on `day`: released in the last `days`, or stored by
 * Orion in that time and not older than the catch-up limit. Without the second
 * rule, a warning filed just before Orion started reading a company is never shown.
 */
export function isNewToOrion(e: Pick<OrionEvent, "occurredOn" | "retrievedAt">, day: PlainDate, days: number): boolean {
  const from = addDays(day, -days);
  if (compareDates(e.occurredOn, from) >= 0) return true;
  return compareDates(dateInTimeZone(e.retrievedAt, "Australia/Sydney"), from) >= 0 && compareDates(e.occurredOn, addDays(day, -SIGNAL_THRESHOLDS.redFlagCatchUpDays)) >= 0;
}

export interface FlaggedFiling {
  readonly eventId: string;
  readonly securityIds: readonly string[];
  readonly flag: FilingFlag | null;
  readonly timing: FilingTiming | null;
  /** For a notice that a report will be late: the day the report itself came, when it has. */
  readonly arrivedOn?: string;
  readonly title: string;
  readonly occurredOn: string;
  readonly source: string;
  readonly url: string | null;
}

type FlaggableEvent = Pick<OrionEvent, "id" | "kind" | "category" | "title" | "details" | "source" | "publishedAt" | "materiality" | "occurredOn" | "url" | "securities" | "status">;

const secForm = (e: Pick<OrionEvent, "details">) => (typeof e.details.form === "string" ? e.details.form.toUpperCase().replace(/\/A$/, "") : "");

/** The day the report a US late notice is about was filed, or undefined while it is still out. */
function lateReportArrived(notice: FlaggableEvent, known: readonly FlaggableEvent[]): string | undefined {
  const report = secForm(notice).replace(/^NT /, "");
  if (report === secForm(notice)) return undefined;
  const ids = new Set(notice.securities.map((s) => s.id));
  return known
    .filter((e) => e.status === "active" && e.source === notice.source && secForm(e) === report && e.occurredOn >= notice.occurredOn && e.securities.some((s) => ids.has(s.id)))
    .map((e) => e.occurredOn)
    .sort()[0];
}

/**
 * The stored events that carry a red flag, or a notable or material release at
 * a quiet time. Routine items released at a quiet time are left out, and so is
 * a second copy of the same flag for the same companies on the same day (the
 * source sometimes lists one announcement twice). `known` is everything
 * stored, to see whether a late report has come since.
 */
export function flaggedFilings(events: readonly FlaggableEvent[], known: readonly FlaggableEvent[] = events): FlaggedFiling[] {
  const out: FlaggedFiling[] = [];
  const seen = new Set<string>();
  for (const e of events) {
    if (e.status !== "active" || e.securities.length === 0) continue;
    const flag = filingRedFlag(e);
    const quiet = e.publishedAt && e.materiality !== "info" && BURIABLE.has(e.category) ? filingTiming(e.publishedAt, eventTimeZone(e.source)) : null;
    if (!flag && !quiet) continue;
    if (flag) {
      const key = [flag, e.occurredOn, ...e.securities.map((s) => s.id).sort()].join(":");
      if (seen.has(key)) continue;
      seen.add(key);
    }
    const arrivedOn = flag === "late_report" ? lateReportArrived(e, known) : undefined;
    out.push({ eventId: e.id, securityIds: e.securities.map((s) => s.id), flag, timing: quiet, ...(arrivedOn && { arrivedOn }), title: readableTitle(e), occurredOn: e.occurredOn, source: e.source, url: e.url });
  }
  return out;
}
