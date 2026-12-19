import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface ProofGateCounts {
  tradeDecisions: number;
  tradeDecisionsWithThesis: number;
  companiesWithResearchAndValuation: number;
  alertsRatedWorthReading: number;
  alertsRatedNotUseful: number;
  decisionsChangedByOrion: number;
}

/**
 * Counts for the proof-of-value gate (D-033) for one user. Decisions count by
 * the day they were made and alerts by when they were raised, both within the
 * period; research and valuations count whenever they were made.
 */
export function proofGateRepository(db: Database, userId: string) {
  return {
    async counts(period: { start: string; end: string }): Promise<ProofGateCounts> {
      const result = await db.execute(sql`
        select
          (select count(*) from investment_decisions
            where user_id = ${userId} and action in ('buy', 'sell') and decided_on between ${period.start} and ${period.end}) as trade_decisions,
          (select count(*) from investment_decisions
            where user_id = ${userId} and action in ('buy', 'sell') and thesis_id is not null and decided_on between ${period.start} and ${period.end}) as trade_decisions_with_thesis,
          (select count(*) from investment_decisions
            where user_id = ${userId} and changed_by_orion is not null and decided_on between ${period.start} and ${period.end}) as decisions_changed_by_orion,
          (select count(distinct r.security_id) from research_reports r
            join research_versions v on v.report_id = r.id and v.status = 'published'
            where r.user_id = ${userId}
              and exists (select 1 from valuation_versions vv where vv.user_id = ${userId} and vv.security_id = r.security_id)) as companies,
          (select count(*) from alerts
            where user_id = ${userId} and rating = 'worth_reading' and created_at >= ${period.start}::date and created_at < ${period.end}::date + 1) as worth_reading,
          (select count(*) from alerts
            where user_id = ${userId} and rating = 'not_useful' and created_at >= ${period.start}::date and created_at < ${period.end}::date + 1) as not_useful
      `);
      // postgres.js returns an array; PGlite returns { rows }.
      const rows = Array.isArray(result) ? (result as Record<string, unknown>[]) : ((result as unknown as { rows: Record<string, unknown>[] }).rows ?? []);
      const row = rows[0] ?? {};
      const n = (key: string) => Number(row[key] ?? 0);
      return {
        tradeDecisions: n("trade_decisions"),
        tradeDecisionsWithThesis: n("trade_decisions_with_thesis"),
        companiesWithResearchAndValuation: n("companies"),
        alertsRatedWorthReading: n("worth_reading"),
        alertsRatedNotUseful: n("not_useful"),
        decisionsChangedByOrion: n("decisions_changed_by_orion"),
      };
    },
  };
}
