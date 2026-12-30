import { and, desc, eq, inArray, max, type SQL } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { BearCaseArgument, BearCaseVerdict } from "@/core/research/bear-case-file";
import type { ResearchSource } from "@/core/research/report-file";
import * as schema from "../schema";
import { auditLog, bearCaseClaimLinks, bearCases, claims, sources } from "../schema";
import type { ClaimView } from "./research";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
export type BearCaseRow = typeof bearCases.$inferSelect;

export interface NewBearCase {
  securityId: string;
  fileSha256: string;
  aiRunId: string | null;
  formatVersion: number;
  templateVersion: number;
  asOf: string;
  summary: string;
  producedBy: string;
  verdict: BearCaseVerdict;
  whyTheMarketMightBeRight: string;
  sources: readonly ResearchSource[];
  arguments: readonly BearCaseArgument[];
}

/** An argument as stored in `bear_cases.arguments` (its claims live in the evidence store). */
export interface StoredBearCaseArgument {
  title: string;
  body: string;
  severity: BearCaseArgument["severity"];
  whatWouldProveItWrong: string;
}

export interface BearCaseView {
  bearCase: BearCaseRow;
  arguments: (StoredBearCaseArgument & { claims: ClaimView[] })[];
}

export class BearCasePublishError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BearCasePublishError";
  }
}

const snapshot = (row: object) => JSON.parse(JSON.stringify(row)) as Record<string, unknown>;
const startOfDayUtc = (isoDate: string) => new Date(`${isoDate}T00:00:00Z`);

/**
 * Independent bear cases for one user (issue #195). Every query filters by
 * `userId`; every change writes an audit entry in the same transaction.
 * Published bear cases are immutable (database triggers).
 */
export function bearCasesRepository(db: Database, userId: string) {
  async function latestOf(securityIds: readonly string[], status: BearCaseRow["status"], newestFirst: SQL): Promise<Map<string, BearCaseRow>> {
    if (securityIds.length === 0) return new Map();
    const rows = await db
      .selectDistinctOn([bearCases.securityId])
      .from(bearCases)
      .where(and(eq(bearCases.userId, userId), inArray(bearCases.securityId, [...securityIds]), eq(bearCases.status, status)))
      .orderBy(bearCases.securityId, newestFirst);
    return new Map(rows.map((r) => [r.securityId, r]));
  }

  return {
    async findByFileHash(fileSha256: string): Promise<BearCaseRow | null> {
      const [row] = await db.select().from(bearCases).where(and(eq(bearCases.userId, userId), eq(bearCases.fileSha256, fileSha256)));
      return row ?? null;
    },

    async importBearCase(input: NewBearCase): Promise<BearCaseRow> {
      return db.transaction(async (tx) => {
        const audit = (entityType: string, row: { id: string }) =>
          tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType, entityId: row.id, after: snapshot(row), context: "bear case import" });
        const [last] = await tx
          .select({ n: max(bearCases.versionNumber) })
          .from(bearCases)
          .where(and(eq(bearCases.userId, userId), eq(bearCases.securityId, input.securityId)));
        const stored: StoredBearCaseArgument[] = input.arguments.map((a) => ({ title: a.title, body: a.body, severity: a.severity, whatWouldProveItWrong: a.whatWouldProveItWrong }));
        const [row] = await tx
          .insert(bearCases)
          .values({
            userId,
            securityId: input.securityId,
            versionNumber: (last?.n ?? 0) + 1,
            formatVersion: input.formatVersion,
            templateVersion: input.templateVersion,
            asOf: input.asOf,
            summary: input.summary,
            arguments: stored,
            whyTheMarketMightBeRight: input.whyTheMarketMightBeRight,
            verdict: input.verdict,
            producedBy: input.producedBy,
            aiRunId: input.aiRunId,
            fileSha256: input.fileSha256,
          })
          .returning();
        await audit("bear_cases", row!);

        const sourceIds = new Map<string, string>();
        const urls = input.sources.map((s) => s.url);
        const known = urls.length ? await tx.select().from(sources).where(and(eq(sources.userId, userId), inArray(sources.url, urls))) : [];
        for (const source of input.sources) {
          const existing = known.find((k) => k.url === source.url);
          if (existing) {
            sourceIds.set(source.ref, existing.id);
            continue;
          }
          const [s] = await tx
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
          await audit("sources", s!);
          known.push(s!);
          sourceIds.set(source.ref, s!.id);
        }

        for (const [argumentIndex, argument] of input.arguments.entries()) {
          const claimRows = await tx
            .insert(claims)
            .values(
              argument.claims.map((c) => ({
                userId,
                text: c.text,
                category: c.category,
                sourceId: c.sourceRef ? sourceIds.get(c.sourceRef)! : null,
                excerpt: c.excerpt ?? null,
                page: c.page ?? null,
                period: c.period ?? null,
                status: "unverified" as const,
                securityId: input.securityId,
              })),
            )
            .returning();
          await tx.insert(bearCaseClaimLinks).values(claimRows.map((c, i) => ({ userId, bearCaseId: row!.id, claimId: c.id, argumentIndex, ref: argument.claims[i]!.ref })));
        }
        return row!;
      });
    },

    /** Every bear case for a security, newest first. */
    async list(securityId: string): Promise<BearCaseRow[]> {
      return db
        .select()
        .from(bearCases)
        .where(and(eq(bearCases.userId, userId), eq(bearCases.securityId, securityId)))
        .orderBy(desc(bearCases.versionNumber));
    },

    /** Every company whose newest bear case is still a draft. */
    async drafts(): Promise<Map<string, BearCaseRow>> {
      const rows = await db.selectDistinctOn([bearCases.securityId]).from(bearCases).where(eq(bearCases.userId, userId)).orderBy(bearCases.securityId, desc(bearCases.versionNumber));
      return new Map(rows.filter((r) => r.status === "draft").map((r) => [r.securityId, r]));
    },

    /** The newest published bear case of each of these securities, in one read. A security with none is absent. */
    async latestPublishedOf(securityIds: readonly string[]): Promise<Map<string, BearCaseRow>> {
      return latestOf(securityIds, "published", desc(bearCases.publishedAt));
    },

    /** The newest draft bear case of each of these securities, in one read. A security with none is absent. */
    async latestDraftsOf(securityIds: readonly string[]): Promise<Map<string, BearCaseRow>> {
      return latestOf(securityIds, "draft", desc(bearCases.versionNumber));
    },

    async get(id: string): Promise<BearCaseView | null> {
      const [row] = await db.select().from(bearCases).where(and(eq(bearCases.userId, userId), eq(bearCases.id, id)));
      if (!row) return null;
      const linked = await db
        .select({ link: bearCaseClaimLinks, claim: claims, source: sources })
        .from(bearCaseClaimLinks)
        .innerJoin(claims, eq(claims.id, bearCaseClaimLinks.claimId))
        .leftJoin(sources, eq(sources.id, claims.sourceId))
        .where(and(eq(bearCaseClaimLinks.userId, userId), eq(bearCaseClaimLinks.bearCaseId, id)));
      const refNumber = (ref: string) => Number(ref.slice(1));
      return {
        bearCase: row,
        arguments: (row.arguments as StoredBearCaseArgument[]).map((a, i) => ({
          ...a,
          claims: linked
            .filter((l) => l.link.argumentIndex === i)
            .map((l) => ({ ...l.claim, ref: l.link.ref, source: l.source }))
            .sort((x, y) => refNumber(x.ref) - refNumber(y.ref)),
        })),
      };
    },

    /** The newest published bear case for a security, or null. */
    async latestPublished(securityId: string): Promise<BearCaseRow | null> {
      const [row] = await db
        .select()
        .from(bearCases)
        .where(and(eq(bearCases.userId, userId), eq(bearCases.securityId, securityId), eq(bearCases.status, "published")))
        .orderBy(desc(bearCases.publishedAt))
        .limit(1);
      return row ?? null;
    },

    async publish(id: string, now: Date = new Date()): Promise<BearCaseRow> {
      return db.transaction(async (tx) => {
        const [row] = await tx.select().from(bearCases).where(and(eq(bearCases.userId, userId), eq(bearCases.id, id)));
        if (!row) throw new BearCasePublishError("That case against was not found.");
        if (row.status === "published") throw new BearCasePublishError(`Case against ${row.versionNumber} is already accepted.`);
        const [updated] = await tx.update(bearCases).set({ status: "published", publishedAt: now }).where(eq(bearCases.id, id)).returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "bear_cases", entityId: id, before: snapshot(row), after: snapshot(updated!), context: "publish" });
        return updated!;
      });
    },

    /** Deletes a draft with the claims only it used. Published bear cases cannot be deleted. */
    async deleteDraft(id: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [row] = await tx.select().from(bearCases).where(and(eq(bearCases.userId, userId), eq(bearCases.id, id), eq(bearCases.status, "draft")));
        if (!row) return false;
        const links = await tx.select({ claimId: bearCaseClaimLinks.claimId }).from(bearCaseClaimLinks).where(eq(bearCaseClaimLinks.bearCaseId, id));
        await tx.delete(bearCaseClaimLinks).where(eq(bearCaseClaimLinks.bearCaseId, id));
        if (links.length) await tx.delete(claims).where(and(eq(claims.userId, userId), inArray(claims.id, links.map((l) => l.claimId))));
        await tx.delete(bearCases).where(eq(bearCases.id, id));
        await tx.insert(auditLog).values({ userId, actor: "user", action: "delete", entityType: "bear_cases", entityId: id, before: snapshot(row) });
        return true;
      });
    },
  };
}

export type BearCasesRepository = ReturnType<typeof bearCasesRepository>;
