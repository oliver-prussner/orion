import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import type * as schema from "@/core/db/schema";
import { addDays, mergeStatements, QUARTER_FRESH_DAYS, quarterTrends, quarterTurn, toDecimal, type Decimal, type PlainDate, type QuarterTrend } from "@/core/finance";
import { SEC_PROVIDER_ID } from "@/core/marketdata";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** The newest quarter of a US company, which the yearly search has not seen (D-110). */
export interface LatestQuarter {
  readonly quarter: QuarterTrend;
  readonly turned: "up" | "down" | null;
}

/** Companies with no quarter from the last few months are left out: an old one says nothing about now. */
export async function loadLatestQuarters(db: Database, securityIds: readonly string[], day: PlainDate): Promise<Map<string, LatestQuarter>> {
  const stored = await financialStatementsRepository(db).listForSecurities([...new Set(securityIds)], { provider: SEC_PROVIDER_ID });
  const out = new Map<string, LatestQuarter>();
  for (const [id, statements] of stored) {
    if (!statements.some((s) => s.periodLength === "quarter")) continue;
    const trends = quarterTrends(mergeStatements(statements));
    const quarter = trends.at(-1);
    if (!quarter || addDays(quarter.periodEnd, QUARTER_FRESH_DAYS) < day) continue;
    out.set(id, { quarter, turned: quarterTurn(trends, day)?.direction ?? null });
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
  return `Newest quarter (to ${quarter.periodEnd}): sales ${sales.isNegative() ? "down" : "up"} ${pct(sales)} on a year earlier${margin}.${says}`;
}
