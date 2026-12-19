import { and, desc, eq, inArray } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { SourceCheck } from "@/core/sources/check-url";
import * as schema from "../schema";
import { auditLog, claimReviews, claims, sourceChecks, sources } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export type SourceCheckRow = typeof sourceChecks.$inferSelect;
export type ClaimReviewRow = typeof claimReviews.$inferSelect;
export type ClaimVerdict = ClaimReviewRow["verdict"];

/** Latest row per key, from rows sorted newest first. */
function latestBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T> {
  const out = new Map<string, T>();
  for (const row of rows) if (!out.has(key(row))) out.set(key(row), row);
  return out;
}

/**
 * Source checks and claim reviews (review finding I1, D-038). Both tables are
 * append-only: a new check or review adds a row, and the latest row is the
 * current state. Checks are system actions; reviews are ollie's, and audited.
 */
export function evidenceChecksRepository(db: Database, userId: string) {
  return {
    async recordSourceCheck(sourceId: string, check: SourceCheck, excerpts: { found: number; checked: number }, at: Date = new Date()): Promise<SourceCheckRow | null> {
      const [owned] = await db.select({ id: sources.id }).from(sources).where(and(eq(sources.userId, userId), eq(sources.id, sourceId)));
      if (!owned) return null;
      const [row] = await db
        .insert(sourceChecks)
        .values({
          userId,
          sourceId,
          checkedAt: at,
          outcome: check.outcome,
          httpStatus: check.httpStatus,
          finalUrl: check.finalUrl,
          contentType: check.contentType,
          bytesRead: check.bytesRead,
          sha256: check.sha256,
          truncated: check.truncated,
          note: check.note.slice(0, 500),
          excerptsFound: excerpts.found,
          excerptsChecked: excerpts.checked,
        })
        .returning();
      return row!;
    },

    async latestSourceChecks(sourceIds: readonly string[]): Promise<Map<string, SourceCheckRow>> {
      if (sourceIds.length === 0) return new Map();
      const rows = await db
        .select()
        .from(sourceChecks)
        .where(and(eq(sourceChecks.userId, userId), inArray(sourceChecks.sourceId, [...sourceIds])))
        .orderBy(desc(sourceChecks.checkedAt), desc(sourceChecks.id));
      return latestBy(rows, (r) => r.sourceId);
    },

    /** Records ollie's verdict on a claim. False when the claim is not theirs. */
    async reviewClaim(claimId: string, verdict: ClaimVerdict, note: string | null = null, at: Date = new Date()): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [claim] = await tx.select({ id: claims.id }).from(claims).where(and(eq(claims.userId, userId), eq(claims.id, claimId)));
        if (!claim) return false;
        const [row] = await tx.insert(claimReviews).values({ userId, claimId, verdict, note: note?.trim() || null, reviewedAt: at }).returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "claim_reviews", entityId: row!.id, after: { claimId, verdict, note: row!.note } });
        return true;
      });
    },

    async latestClaimReviews(claimIds: readonly string[]): Promise<Map<string, ClaimReviewRow>> {
      if (claimIds.length === 0) return new Map();
      const rows = await db
        .select()
        .from(claimReviews)
        .where(and(eq(claimReviews.userId, userId), inArray(claimReviews.claimId, [...claimIds])))
        .orderBy(desc(claimReviews.reviewedAt), desc(claimReviews.id));
      return latestBy(rows, (r) => r.claimId);
    },
  };
}

export type EvidenceChecksRepository = ReturnType<typeof evidenceChecksRepository>;
