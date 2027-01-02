import { and, eq, inArray, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { auditLog, securitySeen } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * Raw rows for a company's "What changed" timeline (accumulating knowledge):
 * Orion's own records about a company that are not events (score runs,
 * valuation and thesis versions, thesis indicator changes, claim verdicts,
 * management promises, published research), plus when ollie last marked the
 * timeline as read. Events come from the events repository. Read only, except
 * `markSeen`.
 */

export interface ScoreRunRow {
  id: string;
  securityId: string;
  kind: "quality" | "opportunity";
  asOf: string;
  total: string | null;
  previousTotal: string | null;
  grade: string;
  createdAt: Date;
}

export interface ValuationRow {
  id: string;
  securityId: string;
  versionNumber: number;
  method: string;
  asOf: string;
  currency: string;
  baseValuePerShare: string;
  previousBase: string | null;
  changeSummary: string | null;
  createdAt: Date;
}

export interface ThesisRow {
  id: string;
  securityId: string;
  versionNumber: number;
  statement: string;
  conviction: number | null;
  createdAt: Date;
}

export interface ThesisCheckChangeRow {
  id: string;
  securityId: string;
  indicatorKey: string;
  pillars: unknown;
  status: "pass" | "fail" | "unknown";
  previousStatus: "pass" | "fail" | "unknown" | null;
  period: string | null;
  source: string;
  note: string | null;
  checkedAt: Date;
}

export interface ClaimReviewRow {
  id: string;
  securityId: string;
  verdict: "checked" | "outdated" | "conflicting";
  claimText: string;
  category: string;
  sourceTitle: string | null;
  sourceUrl: string | null;
  note: string | null;
  reviewedAt: Date;
}

export interface PromiseRow {
  id: string;
  securityId: string;
  kind: "guidance" | "milestone";
  statement: string;
  madeOn: string;
  dueBy: string;
  sourceDescription: string;
  sourceUrl: string | null;
  outcome: "delivered" | "partly" | "missed" | null;
  resolvedOn: string | null;
  resolutionSource: string | null;
  resolutionNote: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ResearchPublishedRow {
  id: string;
  securityId: string;
  versionNumber: number;
  summary: string;
  changeSummary: string | null;
  publishedAt: Date;
}

export interface TimelineRows {
  scores: ScoreRunRow[];
  valuations: ValuationRow[];
  theses: ThesisRow[];
  thesisChecks: ThesisCheckChangeRow[];
  claimReviews: ClaimReviewRow[];
  promises: PromiseRow[];
  research: ResearchPublishedRow[];
}

/** postgres.js returns an array; PGlite returns { rows }. */
function rowsOf<T>(result: unknown): T[] {
  return Array.isArray(result) ? (result as T[]) : ((result as { rows: T[] }).rows ?? []);
}

const asDate = (v: unknown): Date => (v instanceof Date ? v : new Date(String(v)));

export function timelineRepository(db: Database, userId: string) {
  return {
    /** Orion's records about the given securities made at or after `since`. */
    async rows(securityIds: readonly string[], since: Date): Promise<TimelineRows> {
      if (securityIds.length === 0) return { scores: [], valuations: [], theses: [], thesisChecks: [], claimReviews: [], promises: [], research: [] };
      const ids = sql.join(securityIds.map((id) => sql`${id}::uuid`), sql`, `);
      const at = since.toISOString();
      const [scores, valuations, theses, checks, reviews, promises, research] = await Promise.all([
        db.execute(sql`
          select * from (
            select id, security_id, kind, as_of, total, grade, created_at, lag(total) over (partition by security_id, kind order by created_at) as previous_total
            from (
              -- A score capped by a hard rule is the cap, as every screen shows it (shownScore).
              select id, security_id, kind::text as kind, as_of::text as as_of, grade, created_at,
                case when verdict->>'capped' = 'true' and verdict->>'score' is not null then verdict->>'score' else total::text end as total
              from score_runs where user_id = ${userId} and security_id in (${ids})
            ) shown
          ) s where created_at >= ${at}::timestamptz order by created_at`),
        db.execute(sql`
          select * from (
            select id, security_id, version_number, method::text as method, as_of::text as as_of, currency, base_value_per_share::text as base,
              change_summary, created_at, lag(base_value_per_share::text) over (partition by security_id, currency order by version_number) as previous_base
            from valuation_versions where user_id = ${userId} and security_id in (${ids})
          ) v where created_at >= ${at}::timestamptz order by created_at`),
        db.execute(sql`
          select id, security_id, version_number, statement, conviction, created_at from theses
          where user_id = ${userId} and security_id in (${ids}) and created_at >= ${at}::timestamptz order by created_at`),
        db.execute(sql`
          select * from (
            select c.id, t.security_id, c.indicator_key, t.pillars, c.status::text as status, c.period, c.source, c.note, c.checked_at,
              lag(c.status::text) over (partition by t.security_id, c.indicator_key order by c.checked_at) as previous_status
            from thesis_checks c join theses t on t.id = c.thesis_id
            where c.user_id = ${userId} and t.user_id = ${userId} and t.security_id in (${ids})
          ) x where checked_at >= ${at}::timestamptz and previous_status is distinct from status order by checked_at`),
        db.execute(sql`
          select r.id, c.security_id, r.verdict::text as verdict, c.text as claim_text, c.category::text as category, s.title as source_title, s.url as source_url, r.note, r.reviewed_at
          from claim_reviews r join claims c on c.id = r.claim_id and c.user_id = ${userId}
          left join sources s on s.id = c.source_id and s.user_id = ${userId}
          where r.user_id = ${userId} and c.security_id in (${ids}) and r.reviewed_at >= ${at}::timestamptz order by r.reviewed_at`),
        db.execute(sql`
          select id, security_id, kind::text as kind, statement, made_on::text as made_on, due_by::text as due_by, source_description, source_url,
            outcome::text as outcome, resolved_on::text as resolved_on, resolution_source, resolution_note, created_at, updated_at
          from management_promises where user_id = ${userId} and security_id in (${ids}) and (created_at >= ${at}::timestamptz or updated_at >= ${at}::timestamptz)
          order by created_at`),
        db.execute(sql`
          select v.id, r.security_id, v.version_number, v.summary, v.change_summary, v.published_at
          from research_versions v join research_reports r on r.id = v.report_id and r.user_id = ${userId}
          where v.user_id = ${userId} and r.security_id in (${ids}) and v.status = 'published' and v.published_at >= ${at}::timestamptz
          order by v.published_at`),
      ]);
      type Raw = Record<string, unknown>;
      return {
        scores: rowsOf<Raw>(scores).map((r) => ({
          id: String(r.id),
          securityId: String(r.security_id),
          kind: r.kind as ScoreRunRow["kind"],
          asOf: String(r.as_of),
          total: (r.total as string | null) ?? null,
          previousTotal: (r.previous_total as string | null) ?? null,
          grade: String(r.grade),
          createdAt: asDate(r.created_at),
        })),
        valuations: rowsOf<Raw>(valuations).map((r) => ({
          id: String(r.id),
          securityId: String(r.security_id),
          versionNumber: Number(r.version_number),
          method: String(r.method),
          asOf: String(r.as_of),
          currency: String(r.currency),
          baseValuePerShare: String(r.base),
          previousBase: (r.previous_base as string | null) ?? null,
          changeSummary: (r.change_summary as string | null) ?? null,
          createdAt: asDate(r.created_at),
        })),
        theses: rowsOf<Raw>(theses).map((r) => ({
          id: String(r.id),
          securityId: String(r.security_id),
          versionNumber: Number(r.version_number),
          statement: String(r.statement),
          conviction: r.conviction === null || r.conviction === undefined ? null : Number(r.conviction),
          createdAt: asDate(r.created_at),
        })),
        thesisChecks: rowsOf<Raw>(checks).map((r) => ({
          id: String(r.id),
          securityId: String(r.security_id),
          indicatorKey: String(r.indicator_key),
          pillars: r.pillars,
          status: r.status as ThesisCheckChangeRow["status"],
          previousStatus: (r.previous_status as ThesisCheckChangeRow["previousStatus"]) ?? null,
          period: (r.period as string | null) ?? null,
          source: String(r.source),
          note: (r.note as string | null) ?? null,
          checkedAt: asDate(r.checked_at),
        })),
        claimReviews: rowsOf<Raw>(reviews).map((r) => ({
          id: String(r.id),
          securityId: String(r.security_id),
          verdict: r.verdict as ClaimReviewRow["verdict"],
          claimText: String(r.claim_text),
          category: String(r.category),
          sourceTitle: (r.source_title as string | null) ?? null,
          sourceUrl: (r.source_url as string | null) ?? null,
          note: (r.note as string | null) ?? null,
          reviewedAt: asDate(r.reviewed_at),
        })),
        promises: rowsOf<Raw>(promises).map((r) => ({
          id: String(r.id),
          securityId: String(r.security_id),
          kind: r.kind as PromiseRow["kind"],
          statement: String(r.statement),
          madeOn: String(r.made_on),
          dueBy: String(r.due_by),
          sourceDescription: String(r.source_description),
          sourceUrl: (r.source_url as string | null) ?? null,
          outcome: (r.outcome as PromiseRow["outcome"]) ?? null,
          resolvedOn: (r.resolved_on as string | null) ?? null,
          resolutionSource: (r.resolution_source as string | null) ?? null,
          resolutionNote: (r.resolution_note as string | null) ?? null,
          createdAt: asDate(r.created_at),
          updatedAt: asDate(r.updated_at),
        })),
        research: rowsOf<Raw>(research).map((r) => ({
          id: String(r.id),
          securityId: String(r.security_id),
          versionNumber: Number(r.version_number),
          summary: String(r.summary),
          changeSummary: (r.change_summary as string | null) ?? null,
          publishedAt: asDate(r.published_at),
        })),
      };
    },

    /** When ollie last marked each security's timeline as read. */
    async seenAt(securityIds: readonly string[]): Promise<Map<string, Date>> {
      if (securityIds.length === 0) return new Map();
      const rows = await db
        .select({ securityId: securitySeen.securityId, seenAt: securitySeen.seenAt })
        .from(securitySeen)
        .where(and(eq(securitySeen.userId, userId), inArray(securitySeen.securityId, [...securityIds])));
      return new Map(rows.map((r) => [r.securityId, r.seenAt]));
    },

    /** Marks a security's timeline as read at `at`; audited. */
    async markSeen(securityId: string, at: Date = new Date()): Promise<void> {
      await db.transaction(async (tx) => {
        const [before] = await tx
          .select()
          .from(securitySeen)
          .where(and(eq(securitySeen.userId, userId), eq(securitySeen.securityId, securityId)));
        if (before) {
          await tx.update(securitySeen).set({ seenAt: at }).where(eq(securitySeen.id, before.id));
          await tx.insert(auditLog).values({
            userId,
            actor: "user",
            action: "update",
            entityType: "security_seen",
            entityId: before.id,
            before: { securityId, seenAt: before.seenAt.toISOString() },
            after: { securityId, seenAt: at.toISOString() },
          });
        } else {
          const [row] = await tx.insert(securitySeen).values({ userId, securityId, seenAt: at }).returning({ id: securitySeen.id });
          await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "security_seen", entityId: row!.id, after: { securityId, seenAt: at.toISOString() } });
        }
      });
    },
  };
}

export type TimelineRepository = ReturnType<typeof timelineRepository>;
