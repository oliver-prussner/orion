import { compareDates, type PlainDate } from "./dates";
import { toDecimal, type Decimal } from "./decimal";

/**
 * Management credibility (issue #254, PRODUCT_SPEC §18): how often a
 * company's management delivered what it guided or promised. Pure, with
 * golden tests. Delivered counts 1, partly 0.5, missed 0; the hit rate is over
 * resolved promises only. On time means delivered (fully) on or before the due
 * date. Promises past their due date with no outcome are listed as overdue and
 * not counted, because "not yet known" is not a miss.
 */
export type PromiseOutcome = "delivered" | "partly" | "missed";

export interface PromiseRecord {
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
}

const SCORE: Record<PromiseOutcome, string> = { delivered: "1", partly: "0.5", missed: "0" };

export function credibility(records: readonly PromiseRecord[], today: PlainDate): Credibility {
  const resolved = records.filter((r) => r.outcome !== null);
  const pending = records.filter((r) => r.outcome === null);
  const count = (o: PromiseOutcome) => resolved.filter((r) => r.outcome === o).length;
  const points = resolved.reduce((s, r) => s.plus(SCORE[r.outcome!]), toDecimal(0));
  const onTime = resolved.filter((r) => r.outcome === "delivered" && r.resolvedOn !== null && compareDates(r.resolvedOn, r.dueBy) <= 0).length;
  const pct = (n: Decimal) => (resolved.length === 0 ? null : n.dividedBy(resolved.length).times(100));
  return {
    promises: records.length,
    resolved: resolved.length,
    delivered: count("delivered"),
    partly: count("partly"),
    missed: count("missed"),
    pending: pending.length,
    overdue: pending.filter((r) => compareDates(r.dueBy, today) < 0).length,
    hitRatePercent: pct(points),
    onTimePercent: pct(toDecimal(onTime)),
  };
}
