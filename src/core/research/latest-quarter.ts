import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import type * as schema from "@/core/db/schema";
import { addDays, lastFourQuarters, mergeStatements, QUARTER_FRESH_DAYS, quarterTrends, quarterTurn, toDecimal, type Decimal, type LastFourQuarters, type PlainDate, type QuarterTrend } from "@/core/finance";
import { SEC_PROVIDER_ID } from "@/core/marketdata";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** The newest quarter of a US company, which the yearly search has not seen (D-110). */
export interface LatestQuarter {
  readonly quarter: QuarterTrend;
  readonly turned: "up" | "down" | null;
  /** The last four quarters against the last full year, when they run past it. */
  readonly lastFour: LastFourQuarters | null;
}

/** Companies with no quarter from the last few months are left out: an old one says nothing about now. */
export async function loadLatestQuarters(db: Database, securityIds: readonly string[], day: PlainDate): Promise<Map<string, LatestQuarter>> {
  const stored = await financialStatementsRepository(db).listForSecurities([...new Set(securityIds)], { provider: SEC_PROVIDER_ID });
  const out = new Map<string, LatestQuarter>();
  for (const [id, statements] of stored) {
    if (!statements.some((s) => s.periodLength === "quarter")) continue;
    const periods = mergeStatements(statements);
    const trends = quarterTrends(periods);
    const quarter = trends.at(-1);
    if (!quarter || addDays(quarter.periodEnd, QUARTER_FRESH_DAYS) < day) continue;
    out.set(id, { quarter, turned: quarterTurn(trends, day)?.direction ?? null, lastFour: lastFourQuarters(periods) });
  }
  return out;
}

const pct = (v: Decimal) => `${v.abs().times(100).toDecimalPlaces(1).toString()}%`;
const points = (v: Decimal) => {
  const p = v.abs().times(100).toDecimalPlaces(1);
  return `${p.toString()} ${p.equals(1) ? "point" : "points"}`;
};

/** One plain sentence on the newest quarter, or null when there is none to compare. */
export function latestQuarterLine(latest: LatestQuarter | undefined): string | null {
  if (!latest?.quarter.revenueGrowth) return null;
  const { quarter, turned } = latest;
  const sales = quarter.revenueGrowth!;
  const change = quarter.marginChange;
  const margin = !change ? "" : change.abs().lt(toDecimal("0.0005")) ? ", with its operating margin unchanged" : `, with its operating margin ${change.isNegative() ? "down" : "up"} ${points(change)}`;
  const says = turned === "down" ? " It is slowing down." : turned === "up" ? " It is speeding up." : "";
  return `Newest quarter (to ${quarter.periodEnd}): sales ${sales.abs().lt(SAME) ? "level with" : `${sales.isNegative() ? "down" : "up"} ${pct(sales)} on`} a year earlier${margin}.${says}`;
}

/** A year's change too small to say anything about. */
const SAME = toDecimal("0.005");

/** One plain sentence on the last four quarters against the last full year, or null when they add nothing. */
export function lastFourLine(latest: LatestQuarter | undefined): string | null {
  const four = latest?.lastFour;
  if (!four?.operatingChange && !four?.revenueChange) return null;
  const says = (what: string, change: Decimal | null) => (!change ? null : change.abs().lt(SAME) ? `${what} level` : `${what} ${change.isNegative() ? "down" : "up"} ${pct(change)}`);
  const loss = four.operatingChange && four.lines.operating_income?.isNegative() ? "an operating loss instead of a profit" : null;
  const parts = [says("sales", four.revenueChange), loss ?? says("operating profit", four.operatingChange)].filter((x): x is string => x !== null);
  return `Its last four quarters against ${four.year.fiscalPeriod}: ${parts.join(" and ")}.`;
}

/**
 * How much of last year's operating profit the last four quarters kept, from
 * 0 to 1 (D-114), so that a price judged on last year's profit is not called
 * cheap after the profit has gone. Growth never counts for more than the year itself.
 */
export function profitKept(latest: LatestQuarter | undefined): Decimal {
  const change = latest?.lastFour?.operatingChange;
  if (!change || change.gte(0)) return toDecimal(1);
  return change.lte(-1) ? toDecimal(0) : change.plus(1);
}
