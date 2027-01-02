import { addDays, compareDates, type PlainDate } from "./dates";
import { toDecimal, type Decimal } from "./decimal";

/**
 * Management credibility (issue #254, PRODUCT_SPEC §18): how often a
 * company's management delivered what it guided or promised. Pure, with
 * golden tests. Delivered counts 1, partly 0.5, missed 0; the hit rate is over
 * resolved promises only. On time means delivered (fully) on or before the due
 * date; a number guided for a period (guidance) is on time whenever it is met,
 * because a company can only report it after the period has ended. Promises
 * whose result should be out by now (`resultDueBy`) are listed as overdue and
 * not counted, because "not yet known" is not a miss.
 */
export type PromiseOutcome = "delivered" | "partly" | "missed";

export interface PromiseRecord {
  kind?: "guidance" | "milestone";
  dueBy: PlainDate;
  outcome: PromiseOutcome | null;
  resolvedOn: PlainDate | null;
}

export interface Credibility {
  promises: number;
  resolved: number;
  delivered: number;
  partly: number;
  missed: number;
  pending: number;
  overdue: number;
  /** Percent of resolved promises kept (partly counts half); null with none resolved. */
  hitRatePercent: Decimal | null;
  /** Percent of resolved promises delivered in full by their due date; null with none resolved. */
  onTimePercent: Decimal | null;
  /** The day the newest result was reported; null with none resolved. */
  latestResult: PlainDate | null;
}

/** Days a company has to report a number after its period ends: US annual reports take up to 90 for the smallest, ASX full years 60. */
const DAYS_TO_REPORT = 90;

/** The last day by which the result of a promise should be known: a guided number only comes with the next results. */
export const resultDueBy = (r: Pick<PromiseRecord, "kind" | "dueBy">): PlainDate => (r.kind === "guidance" ? addDays(r.dueBy, DAYS_TO_REPORT) : r.dueBy);

/** Whether a promise has no result although one should be known by now. */
export const promiseOverdue = (r: PromiseRecord, today: PlainDate): boolean => r.outcome === null && compareDates(resultDueBy(r), today) < 0;

const SCORE: Record<PromiseOutcome, string> = { delivered: "1", partly: "0.5", missed: "0" };

export function credibility(records: readonly PromiseRecord[], today: PlainDate): Credibility {
  const resolved = records.filter((r) => r.outcome !== null);
  const pending = records.filter((r) => r.outcome === null);
  const count = (o: PromiseOutcome) => resolved.filter((r) => r.outcome === o).length;
  const points = resolved.reduce((s, r) => s.plus(SCORE[r.outcome!]), toDecimal(0));
  const onTime = resolved.filter((r) => r.outcome === "delivered" && (r.kind === "guidance" || (r.resolvedOn !== null && compareDates(r.resolvedOn, r.dueBy) <= 0))).length;
  const pct = (n: Decimal) => (resolved.length === 0 ? null : n.dividedBy(resolved.length).times(100));
  return {
    promises: records.length,
    resolved: resolved.length,
    delivered: count("delivered"),
    partly: count("partly"),
    missed: count("missed"),
    pending: pending.length,
    overdue: pending.filter((r) => promiseOverdue(r, today)).length,
    hitRatePercent: pct(points),
    onTimePercent: pct(toDecimal(onTime)),
    latestResult: resolved.reduce<PlainDate | null>((a, r) => (r.resolvedOn && (!a || compareDates(r.resolvedOn, a) > 0) ? r.resolvedOn : a), null),
  };
}

export interface GuidedNumber {
  low: Decimal | null;
  high: Decimal | null;
  /** Whether a higher or a lower number than guided is the better one: sales and output are higher, costs lower. */
  better: "higher" | "lower";
}

/** How far short of the guided range still counts as partly delivered. */
const NEARLY = "0.05";

/**
 * Judges a reported number against the guided one (D-192): delivered when it
 * reached the near end of the range or did better, partly when it fell short
 * by no more than 5% of that end, missed otherwise. Null when the range lacks
 * the end that decides.
 */
export function judgeGuidance(target: GuidedNumber, actual: Decimal): PromiseOutcome | null {
  const end = target.better === "higher" ? target.low : target.high;
  if (!end) return null;
  const short = target.better === "higher" ? end.minus(actual) : actual.minus(end);
  if (short.lessThanOrEqualTo(0)) return "delivered";
  return short.lessThanOrEqualTo(end.abs().times(NEARLY)) ? "partly" : "missed";
}
