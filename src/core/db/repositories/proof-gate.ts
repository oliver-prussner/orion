import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { EVENT_ALERT_KINDS, EVENT_RISK_SIGNALS } from "@/core/research/proof-gate";
import * as schema from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface ProofGateCounts {
  tradeDecisions: number;
  tradeDecisionsWithThesis: number;
  companiesWithResearchAndValuation: number;
  eventAlerts: number;
  alertsRatedWorthReading: number;
  alertsRatedNotUseful: number;
  decisionsChangedByOrion: number;
}

/**
 * Counts for the proof-of-value gate (D-037) for one user. Decisions count by
 * the day they were made and alerts by when they were raised, both within the
 * period; research, valuations and bear cases count whenever they were made.
 * Only alerts from event-driven automations (EVENT_ALERT_KINDS)
 * and early warnings raised by a filing or news item (EVENT_RISK_SIGNALS) count.
 */
export function proofGateRepository(db: Database, userId: string) {
  return {
    async counts(period: { start: string; end: string }): Promise<ProofGateCounts> {
      const eventKinds = sql.join(
        EVENT_ALERT_KINDS.map((k) => sql`${k}`),
        sql`, `,
      );
      const newsSignals = sql.join(
        EVENT_RISK_SIGNALS.map((s) => sql`${s}`),
        sql`, `,
      );
      const inPeriod = sql`a.user_id = ${userId} and a.created_at >= ${period.start}::date and a.created_at < ${period.end}::date + 1
              and exists (select 1 from automations au where au.id = a.automation_id
                and (au.kind::text in (${eventKinds}) or (au.kind = 'risk_signals' and a.figures->>'signal' in (${newsSignals}))))`;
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
              and exists (select 1 from valuation_versions vv where vv.user_id = ${userId} and vv.security_id = r.security_id)
              and exists (select 1 from bear_cases b where b.user_id = ${userId} and b.security_id = r.security_id and b.status = 'published')) as companies,
          (select count(*) from alerts a where ${inPeriod}) as event_alerts,
          (select count(*) from alerts a where ${inPeriod} and a.rating = 'worth_reading') as worth_reading,
          (select count(*) from alerts a where ${inPeriod} and a.rating = 'not_useful') as not_useful
      `);
      // postgres.js returns an array; PGlite returns { rows }.
      const rows = Array.isArray(result) ? (result as Record<string, unknown>[]) : ((result as unknown as { rows: Record<string, unknown>[] }).rows ?? []);
      const row = rows[0] ?? {};
      const n = (key: string) => Number(row[key] ?? 0);
      return {
        tradeDecisions: n("trade_decisions"),
        tradeDecisionsWithThesis: n("trade_decisions_with_thesis"),
        companiesWithResearchAndValuation: n("companies"),
        eventAlerts: n("event_alerts"),
        alertsRatedWorthReading: n("worth_reading"),
        alertsRatedNotUseful: n("not_useful"),
        decisionsChangedByOrion: n("decisions_changed_by_orion"),
      };
    },
  };
}
