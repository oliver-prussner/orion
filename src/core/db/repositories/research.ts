import { and, asc, desc, eq, inArray, isNotNull, max, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { ResearchClaim, ResearchPart, ResearchSource } from "@/core/research/report-file";
import * as schema from "../schema";
import { auditLog, claimLinks, claims, exchanges, researchReports, researchSections, researchVersions, securities, sources } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
export type ResearchReportRow = typeof researchReports.$inferSelect;
export type ResearchVersionRow = typeof researchVersions.$inferSelect;
export type ResearchSectionRow = typeof researchSections.$inferSelect;
export type SourceRow = typeof sources.$inferSelect;
export type ClaimRow = typeof claims.$inferSelect;

/** Research status of a security for lists and the dashboard (PRODUCT_SPEC §4). */
export type ResearchStatus =
  | { status: "none" }
  | { status: "draft"; versionId: string }
  | { status: "published"; versionId: string; publishedAt: Date; reviewDueOn: string | null }
  | { status: "review_due"; versionId: string; publishedAt: Date; reviewDueOn: string };

export interface NewResearchVersion {
  securityId: string;
  fileSha256: string;
  aiRunId: string | null;
  formatVersion: number;
  templateVersion: number;
  /** Company-type playbook the research followed (issue #237), when the file names one. */
  playbook?: { id: string; version: number } | null;
  asOf: string;
  summary: string;
  assessment: unknown;
  /** Structured analyst fields, when the file has them. */
  analyst?: unknown;
  producedBy: string;
  sources: readonly ResearchSource[];
  parts: readonly ResearchPart[];
}

export interface ClaimView extends ClaimRow {
  ref: string;
  source: SourceRow | null;
}

export interface SectionView extends ResearchSectionRow {
  claims: ClaimView[];
}

export interface VersionView {
  version: ResearchVersionRow;
  report: ResearchReportRow;
  security: { id: string; ticker: string; name: string; exchange: string };
  sections: SectionView[];
}

export interface ReportListItem {
  report: ResearchReportRow;
  security: { id: string; ticker: string; name: string; exchange: string };
  versions: Pick<ResearchVersionRow, "id" | "versionNumber" | "status" | "asOf" | "publishedAt" | "reviewDueOn" | "summary" | "createdAt">[];
}

export class ResearchPublishError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ResearchPublishError";
  }
}

/** JSON-safe copy of a row for the audit log. */
function snapshot(row: object): Record<string, unknown> {
  return JSON.parse(JSON.stringify(row)) as Record<string, unknown>;
}

/** Midnight UTC of a plain date: sources record a retrieval time, the file only a day. */
const startOfDayUtc = (isoDate: string) => new Date(`${isoDate}T00:00:00Z`);

/**
 * Research store for one user (ARCHITECTURE §3). Every query filters by
 * `userId` (CLAUDE.md §4); every change writes an audit entry in the same
 * database transaction. Published versions are immutable (database triggers).
 */
/** Sourced claims in a security's latest published research whose sources are older than a cutoff. */
export interface AgedClaims {
  securityId: string;
  versionId: string;
  versionNumber: number;
  sourcedClaims: number;
  agedClaims: number;
  /** Date of the oldest aged source (published, else retrieved). */
  oldestSourceOn: string;
}

export function researchRepository(db: Database, userId: string) {
  const securityColumns = { id: securities.id, ticker: securities.ticker, name: securities.name, exchange: exchanges.code };

  return {
    async findVersionByFileHash(fileSha256: string): Promise<ResearchVersionRow | null> {
      const [row] = await db
        .select()
        .from(researchVersions)
        .where(and(eq(researchVersions.userId, userId), eq(researchVersions.fileSha256, fileSha256)));
      return row ?? null;
    },

    /**
     * Stores an imported research file as a new draft version in one database
     * transaction: the report (created on first import), the version, its sources
     * (reusing a source the user already has at the same URL), its sections, and
     * one claim per claim in the file, linked to its section by its marker.
     */
    async importVersion(input: NewResearchVersion): Promise<ResearchVersionRow> {
      return db.transaction(async (tx) => {
        const audit = (entityType: string, row: { id: string }) =>
          tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType, entityId: row.id, after: snapshot(row), context: "research import" });

        let [report] = await tx
          .select()
          .from(researchReports)
          .where(and(eq(researchReports.userId, userId), eq(researchReports.securityId, input.securityId)));
        if (!report) {
          [report] = await tx.insert(researchReports).values({ userId, securityId: input.securityId }).returning();
          await audit("research_reports", report!);
        }

        const [last] = await tx
          .select({ n: max(researchVersions.versionNumber) })
          .from(researchVersions)
          .where(eq(researchVersions.reportId, report!.id));
        // A new version of a company's research refreshes its latest published version (issue #106).
        const [latestPublished] = await tx
          .select({ id: researchVersions.id })
          .from(researchVersions)
          .where(and(eq(researchVersions.reportId, report!.id), eq(researchVersions.status, "published")))
          .orderBy(desc(researchVersions.versionNumber))
          .limit(1);
        const [version] = await tx
          .insert(researchVersions)
          .values({
            userId,
            reportId: report!.id,
            versionNumber: (last?.n ?? 0) + 1,
            refreshesVersionId: latestPublished?.id ?? null,
            formatVersion: input.formatVersion,
            templateVersion: input.templateVersion,
            playbookId: input.playbook?.id ?? null,
            playbookVersion: input.playbook?.version ?? null,
            asOf: input.asOf,
            summary: input.summary,
            assessment: input.assessment,
            analyst: input.analyst ?? null,
            producedBy: input.producedBy,
            aiRunId: input.aiRunId,
            fileSha256: input.fileSha256,
          })
          .returning();
        await audit("research_versions", version!);

        const sourceIds = new Map<string, string>();
        const urls = input.sources.map((s) => s.url);
        const known = urls.length
          ? await tx
              .select()
              .from(sources)
              .where(and(eq(sources.userId, userId), inArray(sources.url, urls)))
          : [];
        for (const source of input.sources) {
          const existing = known.find((k) => k.url === source.url);
          if (existing) {
            sourceIds.set(source.ref, existing.id);
            continue;
          }
          const [row] = await tx
            .insert(sources)
            .values({
              userId,
              type: source.type,
              title: source.title,
              publisher: source.publisher,
              url: source.url,
              publishedOn: source.publishedOn ?? null,
              retrievedAt: startOfDayUtc(source.retrievedOn),
              periodCovered: source.periodCovered ?? null,
              securityId: input.securityId,
            })
            .returning();
          await audit("sources", row!);
          known.push(row!);
          sourceIds.set(source.ref, row!.id);
        }

        for (const [position, part] of input.parts.entries()) {
          const [section] = await tx
            .insert(researchSections)
            .values({ userId, versionId: version!.id, key: part.key, position, title: part.title, body: part.body })
            .returning();
          if (part.claims.length === 0) continue;
          const claimRows = await tx
            .insert(claims)
            .values(
              part.claims.map((c: ResearchClaim) => ({
                userId,
                text: c.text,
                category: c.category,
                sourceId: c.sourceRef ? sourceIds.get(c.sourceRef)! : null,
                excerpt: c.excerpt ?? null,
                page: c.page ?? null,
                period: c.period ?? null,
                figure: c.figure ?? null,
                status: "unverified" as const,
                securityId: input.securityId,
              })),
            )
            .returning();
          await tx.insert(claimLinks).values(claimRows.map((row, i) => ({ userId, claimId: row.id, researchSectionId: section!.id, ref: part.claims[i]!.ref })));
        }
        return version!;
      });
    },

    /** Reports with their security and every version, newest version first. */
    /**
     * Aged evidence in the latest published research of each security (issue
     * #251): sourced claims whose source was published (or, without a date,
     * retrieved) before `cutoff`. Judgement categories have no source to age.
     */
    async agedClaims(cutoff: string, securityIds?: readonly string[]): Promise<AgedClaims[]> {
      if (securityIds && securityIds.length === 0) return [];
      const result = await db.execute(sql`
        with latest as (
          select distinct on (rr.id) rr.security_id, rv.id as version_id, rv.version_number
          from ${researchReports} rr join ${researchVersions} rv on rv.report_id = rr.id
          where rr.user_id = ${userId} and rv.status = 'published'
            ${securityIds ? sql`and rr.security_id in (${sql.join(securityIds.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``}
          order by rr.id, rv.version_number desc
        ), sourced as (
          select distinct l.security_id, l.version_id, l.version_number, c.id as claim_id,
                 coalesce(s.published_on, (s.retrieved_at at time zone 'UTC')::date) as dated
          from latest l
          join ${researchSections} rs on rs.version_id = l.version_id and rs.user_id = ${userId}
          join ${claimLinks} cl on cl.research_section_id = rs.id and cl.user_id = ${userId}
          join ${claims} c on c.id = cl.claim_id and c.user_id = ${userId}
          join ${sources} s on s.id = c.source_id
          where c.category not in ('orion_assumption', 'analytical_inference', 'speculation')
        )
        select security_id, version_id, version_number,
               count(*)::int as sourced, count(*) filter (where dated < ${cutoff}::date)::int as aged,
               (min(dated) filter (where dated < ${cutoff}::date))::text as oldest
        from sourced group by security_id, version_id, version_number
        having count(*) filter (where dated < ${cutoff}::date) > 0
        order by security_id`);
      const rows = (Array.isArray(result) ? result : (result as { rows: unknown[] }).rows) as { security_id: string; version_id: string; version_number: number; sourced: number; aged: number; oldest: string }[];
      return rows.map((r) => ({ securityId: r.security_id, versionId: r.version_id, versionNumber: r.version_number, sourcedClaims: r.sourced, agedClaims: r.aged, oldestSourceOn: r.oldest }));
    },

    async listReports(): Promise<ReportListItem[]> {
      const rows = await db
        .select({ report: researchReports, security: securityColumns })
        .from(researchReports)
        .innerJoin(securities, eq(securities.id, researchReports.securityId))
        .innerJoin(exchanges, eq(exchanges.id, securities.exchangeId))
        .where(eq(researchReports.userId, userId))
        .orderBy(asc(securities.ticker));
      if (rows.length === 0) return [];
      const versions = await db
        .select({
          id: researchVersions.id,
          reportId: researchVersions.reportId,
          versionNumber: researchVersions.versionNumber,
          status: researchVersions.status,
          asOf: researchVersions.asOf,
          publishedAt: researchVersions.publishedAt,
          reviewDueOn: researchVersions.reviewDueOn,
          summary: researchVersions.summary,
          createdAt: researchVersions.createdAt,
        })
        .from(researchVersions)
        .where(eq(researchVersions.userId, userId))
        .orderBy(desc(researchVersions.versionNumber));
      return rows.map((r) => ({ ...r, versions: versions.filter((v) => v.reportId === r.report.id) }));
    },

    /** One version with its sections, each claim (under its marker) and the claim's source. */
    /** Only a version's summary, in one read: getVersion also reads every section, claim and source. */
    async versionSummary(versionId: string): Promise<string | null> {
      const [row] = await db
        .select({ summary: researchVersions.summary })
        .from(researchVersions)
        .where(and(eq(researchVersions.userId, userId), eq(researchVersions.id, versionId)));
      return row?.summary ?? null;
    },

    async getVersion(versionId: string): Promise<VersionView | null> {
      const [head] = await db
        .select({ version: researchVersions, report: researchReports, security: securityColumns })
        .from(researchVersions)
        .innerJoin(researchReports, eq(researchReports.id, researchVersions.reportId))
        .innerJoin(securities, eq(securities.id, researchReports.securityId))
        .innerJoin(exchanges, eq(exchanges.id, securities.exchangeId))
        .where(and(eq(researchVersions.userId, userId), eq(researchVersions.id, versionId)));
      if (!head) return null;
      const sectionRows = await db
        .select()
        .from(researchSections)
        .where(and(eq(researchSections.userId, userId), eq(researchSections.versionId, versionId)))
        .orderBy(asc(researchSections.position));
      const linked = sectionRows.length
        ? await db
            .select({ link: claimLinks, claim: claims, source: sources })
            .from(claimLinks)
            .innerJoin(claims, eq(claims.id, claimLinks.claimId))
            .leftJoin(sources, eq(sources.id, claims.sourceId))
            .where(and(eq(claimLinks.userId, userId), inArray(claimLinks.researchSectionId, sectionRows.map((s) => s.id))))
        : [];
      const refNumber = (ref: string) => Number(ref.slice(1));
      return {
        ...head,
        sections: sectionRows.map((section) => ({
          ...section,
          claims: linked
            .filter((l) => l.link.researchSectionId === section.id)
            .map((l) => ({ ...l.claim, ref: l.link.ref, source: l.source }))
            .sort((a, b) => refNumber(a.ref) - refNumber(b.ref)),
        })),
      };
    },

    /** The claims with a source that each of these versions makes, once each, in one read. A version with none is absent. */
    async sourcedClaimIds(versionIds: readonly string[]): Promise<Map<string, string[]>> {
      if (versionIds.length === 0) return new Map();
      const rows = await db
        .selectDistinct({ versionId: researchSections.versionId, claimId: claims.id })
        .from(researchSections)
        .innerJoin(claimLinks, and(eq(claimLinks.researchSectionId, researchSections.id), eq(claimLinks.userId, userId)))
        .innerJoin(claims, and(eq(claims.id, claimLinks.claimId), isNotNull(claims.sourceId)))
        .where(and(eq(researchSections.userId, userId), inArray(researchSections.versionId, [...versionIds])));
      const out = new Map<string, string[]>();
      for (const r of rows) out.set(r.versionId, [...(out.get(r.versionId) ?? []), r.claimId]);
      return out;
    },

    /** Deletes a draft version with its sections and the claims only it used. Published versions cannot be deleted. */
    async deleteDraft(versionId: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [version] = await tx
          .select()
          .from(researchVersions)
          .where(and(eq(researchVersions.userId, userId), eq(researchVersions.id, versionId)));
        if (!version) return false;
        if (version.status !== "draft") throw new ResearchPublishError("Accepted research cannot be deleted.");
        const sectionIds = (await tx.select({ id: researchSections.id }).from(researchSections).where(eq(researchSections.versionId, versionId))).map((s) => s.id);
        const claimIds = sectionIds.length
          ? (await tx.select({ id: claimLinks.claimId }).from(claimLinks).where(inArray(claimLinks.researchSectionId, sectionIds))).map((c) => c.id)
          : [];
        await tx.delete(researchVersions).where(eq(researchVersions.id, versionId));
        if (claimIds.length) await tx.delete(claims).where(and(eq(claims.userId, userId), inArray(claims.id, claimIds)));
        await tx.insert(auditLog).values({ userId, actor: "user", action: "delete", entityType: "research_versions", entityId: versionId, before: snapshot(version) });
        const [left] = await tx.select({ id: researchVersions.id }).from(researchVersions).where(eq(researchVersions.reportId, version.reportId)).limit(1);
        if (!left) {
          const [report] = await tx.delete(researchReports).where(eq(researchReports.id, version.reportId)).returning();
          await tx.insert(auditLog).values({ userId, actor: "user", action: "delete", entityType: "research_reports", entityId: report!.id, before: snapshot(report!) });
        }
        return true;
      });
    },

    /**
     * Publishes a draft (D-016). After this the version cannot change. A version
     * after the first published one must say what changed and why.
     */
    async publish(versionId: string, input: { changeSummary?: string; reviewDueOn?: string | null; now?: Date }): Promise<ResearchVersionRow> {
      return db.transaction(async (tx) => {
        const [version] = await tx
          .select()
          .from(researchVersions)
          .where(and(eq(researchVersions.userId, userId), eq(researchVersions.id, versionId)));
        if (!version) throw new ResearchPublishError("That research version was not found.");
        if (version.status === "published") throw new ResearchPublishError(`Version ${version.versionNumber} is already accepted.`);
        const [earlier] = await tx
          .select({ id: researchVersions.id })
          .from(researchVersions)
          .where(and(eq(researchVersions.reportId, version.reportId), eq(researchVersions.status, "published")))
          .limit(1);
        const changeSummary = input.changeSummary?.trim() || null;
        if (earlier && !changeSummary) throw new ResearchPublishError("Say what changed since the last version you accepted, and why.");
        const now = input.now ?? new Date();
        if (input.reviewDueOn && input.reviewDueOn <= now.toISOString().slice(0, 10)) throw new ResearchPublishError("The review date must be in the future.");
        const [row] = await tx
          .update(researchVersions)
          .set({ status: "published", publishedAt: now, changeSummary, reviewDueOn: input.reviewDueOn ?? null })
          .where(eq(researchVersions.id, versionId))
          .returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "research_versions", entityId: versionId, before: snapshot(version), after: snapshot(row!), context: "publish" });
        return row!;
      });
    },

    /** The structured analyst fields of each security's newest published report, where it has them. */
    async latestAnalystFields(securityIds: readonly string[]): Promise<Map<string, { analyst: unknown; asOf: string }>> {
      if (securityIds.length === 0) return new Map();
      const rows = await db
        .selectDistinctOn([researchReports.securityId], { securityId: researchReports.securityId, analyst: researchVersions.analyst, asOf: researchVersions.asOf })
        .from(researchVersions)
        .innerJoin(researchReports, eq(researchReports.id, researchVersions.reportId))
        .where(and(eq(researchVersions.userId, userId), eq(researchVersions.status, "published"), inArray(researchReports.securityId, [...securityIds])))
        .orderBy(researchReports.securityId, desc(researchVersions.versionNumber));
      return new Map(rows.flatMap((r) => (r.analyst ? [[r.securityId, { analyst: r.analyst, asOf: r.asOf }] as const] : [])));
    },

    /**
     * Research status per security id (none, draft, published, review due) for
     * watchlists, holdings and the dashboard. `today` is a plain date in Sydney.
     */
    async statusBySecurity(securityIds: readonly string[], today: string): Promise<Map<string, ResearchStatus>> {
      const result = new Map<string, ResearchStatus>(securityIds.map((id) => [id, { status: "none" }]));
      if (securityIds.length === 0) return result;
      const rows = await db
        .select({ securityId: researchReports.securityId, version: researchVersions })
        .from(researchVersions)
        .innerJoin(researchReports, eq(researchReports.id, researchVersions.reportId))
        .where(and(eq(researchVersions.userId, userId), inArray(researchReports.securityId, [...securityIds])))
        .orderBy(desc(researchVersions.versionNumber));
      for (const id of securityIds) {
        const versions = rows.filter((r) => r.securityId === id).map((r) => r.version);
        const published = versions.find((v) => v.status === "published");
        const draft = versions.find((v) => v.status === "draft");
        if (published) {
          const due = published.reviewDueOn;
          result.set(
            id,
            due && due <= today
              ? { status: "review_due", versionId: published.id, publishedAt: published.publishedAt!, reviewDueOn: due }
              : { status: "published", versionId: published.id, publishedAt: published.publishedAt!, reviewDueOn: due },
          );
        } else if (draft) {
          result.set(id, { status: "draft", versionId: draft.id });
        }
      }
      return result;
    },
  };
}

export type ResearchRepository = ReturnType<typeof researchRepository>;
