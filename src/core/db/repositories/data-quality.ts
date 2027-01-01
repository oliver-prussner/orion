import { and, asc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { plainDate, type PlainDate } from "@/core/finance";
import type { QualityCheck, QualityFinding } from "@/core/marketdata/quality";
import * as schema from "../schema";
import { dataQualityIssues, exchanges, securities } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface DataQualityIssue {
  readonly id: string;
  readonly securityId: string;
  readonly ticker: string;
  readonly exchangeCode: string;
  readonly check: QualityCheck;
  readonly subjectDate: PlainDate;
  readonly detail: string;
  readonly firstSeenAt: Date;
}

/** Market data problems (issue #172). Reference data written only by the check job. */
export function dataQualityRepository(db: Database) {
  return {
    /**
     * Makes the stored issues for one security match `findings`: new ones are
     * opened, ones found again stay open (reopened if resolved), and open ones
     * no longer found are resolved. Returns how many were opened and resolved.
     */
    async reconcile(securityId: string, findings: readonly QualityFinding[], now: Date): Promise<{ opened: number; resolved: number }> {
      return db.transaction(async (tx) => {
        const existing = await tx.select().from(dataQualityIssues).where(eq(dataQualityIssues.securityId, securityId));
        const keyOf = (check: string, date: string) => `${check}:${date}`;
        const found = new Set(findings.map((f) => keyOf(f.check, f.subjectDate)));
        let opened = 0;
        for (const f of findings) {
          const prior = existing.find((e) => keyOf(e.check, e.subjectDate) === keyOf(f.check, f.subjectDate));
          if (!prior || prior.resolvedAt) opened++;
          await tx
            .insert(dataQualityIssues)
            .values({ securityId, check: f.check, subjectDate: f.subjectDate, detail: f.detail, firstSeenAt: now, lastSeenAt: now })
            .onConflictDoUpdate({
              target: [dataQualityIssues.securityId, dataQualityIssues.check, dataQualityIssues.subjectDate],
              set: { detail: f.detail, lastSeenAt: now, resolvedAt: null, updatedAt: sql`now()` },
            });
        }
        const stale = existing.filter((e) => !e.resolvedAt && !found.has(keyOf(e.check, e.subjectDate))).map((e) => e.id);
        if (stale.length > 0) await tx.update(dataQualityIssues).set({ resolvedAt: now, updatedAt: sql`now()` }).where(inArray(dataQualityIssues.id, stale));
        return { opened, resolved: stale.length };
      });
    },

    /** Open issues, newest problem first; only for `securityIds` when given. */
    async openIssues(securityIds?: readonly string[]): Promise<DataQualityIssue[]> {
      if (securityIds && securityIds.length === 0) return [];
      const rows = await db
        .select({
          id: dataQualityIssues.id,
          securityId: dataQualityIssues.securityId,
          ticker: securities.ticker,
          exchangeCode: exchanges.code,
          check: dataQualityIssues.check,
          subjectDate: dataQualityIssues.subjectDate,
          detail: dataQualityIssues.detail,
          firstSeenAt: dataQualityIssues.firstSeenAt,
        })
        .from(dataQualityIssues)
        .innerJoin(securities, eq(securities.id, dataQualityIssues.securityId))
        .innerJoin(exchanges, eq(exchanges.id, securities.exchangeId))
        .where(and(isNull(dataQualityIssues.resolvedAt), securityIds ? inArray(dataQualityIssues.securityId, [...securityIds]) : undefined))
        .orderBy(asc(securities.ticker), asc(dataQualityIssues.subjectDate));
      return rows.map((r) => ({ ...r, subjectDate: plainDate(r.subjectDate) }));
    },

    /** Resolves open issues of securities no longer checked (e.g. delisted or no data left). */
    async resolveAllExcept(securityIds: readonly string[], now: Date): Promise<number> {
      const rows = await db
        .update(dataQualityIssues)
        .set({ resolvedAt: now, updatedAt: sql`now()` })
        .where(and(isNull(dataQualityIssues.resolvedAt), securityIds.length > 0 ? notInArray(dataQualityIssues.securityId, [...securityIds]) : undefined))
        .returning({ id: dataQualityIssues.id });
      return rows.length;
    },

    /**
     * Securities with prices or statements stored: the ones to check. Active only. Leaves out companies priced only
     * because Claude passed them over (D-170): small shares jump often, and nobody follows these.
     */
    async securitiesWithData(): Promise<string[]> {
      const result = await db.execute(sql`
        select s.id from securities s
        where s.status = 'active'
          and (exists (select 1 from financial_reports r where r.security_id = s.id)
            or (exists (select 1 from prices_daily p where p.security_id = s.id)
              and (not exists (select 1 from first_looks l join exchanges e on e.code = l.exchange_code where e.id = s.exchange_id and l.ticker = s.ticker)
                or exists (select 1 from transactions t where t.security_id = s.id)
                or exists (select 1 from watchlist_items w where w.security_id = s.id)
                or exists (select 1 from research_reports r where r.security_id = s.id)
                or exists (select 1 from valuation_versions v where v.security_id = s.id)
                or exists (select 1 from idea_steps i where i.security_id = s.id))))
        order by s.ticker`);
      const rows = Array.isArray(result) ? (result as { id: string }[]) : ((result as { rows: { id: string }[] }).rows ?? []);
      return rows.map((r) => r.id);
    },
  };
}

export type DataQualityRepository = ReturnType<typeof dataQualityRepository>;
