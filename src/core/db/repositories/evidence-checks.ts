import { and, desc, eq, inArray, ne } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { SourceCheck } from "@/core/sources/check-url";
import * as schema from "../schema";
import { auditLog, claimChecks, claimReviews, claims, sourceChecks, sources } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export type SourceCheckRow = typeof sourceChecks.$inferSelect;
export type ClaimReviewRow = typeof claimReviews.$inferSelect;
export type ClaimVerdict = ClaimReviewRow["verdict"];
export type ClaimCheckRow = typeof claimChecks.$inferSelect;
export type ClaimCheckVerdict = ClaimCheckRow["verdict"];

export interface NewClaimCheck {
  readonly claimId: string;
  readonly verdict: ClaimCheckVerdict;
  readonly excerpt: string | null;
  readonly sourceReadOn: string;
  readonly note: string | null;
}

/** What accepting a checker's verdict records as ollie's review (D-044). */
export const REVIEW_FOR_CHECK: Record<ClaimCheckVerdict, ClaimVerdict> = {
  supported: "checked",
  contradicted: "conflicting",
  not_found: "conflicting",
};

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

    /**
     * Saves a checker's verdicts as drafts (issue #238). Claims that are not
     * this user's are skipped and returned, so nothing is written for them.
     */
    async saveClaimChecks(checks: readonly NewClaimCheck[], checkedBy: string, at: Date = new Date()): Promise<{ saved: ClaimCheckRow[]; unknownClaims: string[] }> {
      if (checks.length === 0) return { saved: [], unknownClaims: [] };
      return db.transaction(async (tx) => {
        const ids = [...new Set(checks.map((c) => c.claimId))];
        const owned = new Set((await tx.select({ id: claims.id }).from(claims).where(and(eq(claims.userId, userId), inArray(claims.id, ids)))).map((r) => r.id));
        const valid = checks.filter((c) => owned.has(c.claimId));
        const saved =
          valid.length === 0
            ? []
            : await tx
                .insert(claimChecks)
                .values(
                  valid.map((c) => ({
                    userId,
                    claimId: c.claimId,
                    verdict: c.verdict,
                    excerpt: c.excerpt?.trim() || null,
                    sourceReadOn: c.sourceReadOn,
                    note: c.note?.trim() || null,
                    checkedBy,
                    createdAt: at,
                  })),
                )
                .returning();
        for (const row of saved) {
          await tx.insert(auditLog).values({ userId, actor: "system", action: "create", entityType: "claim_checks", entityId: row.id, after: { claimId: row.claimId, verdict: row.verdict, checkedBy } });
        }
        return { saved, unknownClaims: ids.filter((id) => !owned.has(id)) };
      });
    },

    /** The newest check per claim that ollie has not dismissed. */
    async latestClaimChecks(claimIds: readonly string[]): Promise<Map<string, ClaimCheckRow>> {
      if (claimIds.length === 0) return new Map();
      const rows = await db
        .select()
        .from(claimChecks)
        .where(and(eq(claimChecks.userId, userId), inArray(claimChecks.claimId, [...claimIds]), ne(claimChecks.status, "dismissed")))
        .orderBy(desc(claimChecks.createdAt), desc(claimChecks.id));
      return latestBy(rows, (r) => r.claimId);
    },

    /**
     * Accepts a pending check: records the matching claim review (supported:
     * checked; contradicted or not found: conflicting). False when not pending or not theirs.
     */
    async acceptClaimCheck(id: string, at: Date = new Date()): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(claimChecks)
          .set({ status: "accepted", decidedAt: at })
          .where(and(eq(claimChecks.userId, userId), eq(claimChecks.id, id), eq(claimChecks.status, "pending")))
          .returning();
        if (!row) return false;
        const note = `${row.checkedBy}: ${row.verdict === "supported" ? "supported by the source" : row.verdict === "contradicted" ? "contradicted by the source" : "not found in the source"} (read ${row.sourceReadOn}).`.slice(0, 1000);
        const [review] = await tx.insert(claimReviews).values({ userId, claimId: row.claimId, verdict: REVIEW_FOR_CHECK[row.verdict], note, reviewedAt: at }).returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "claim_checks", entityId: row.id, before: { status: "pending" }, after: { status: "accepted", claimReviewId: review!.id } });
        await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "claim_reviews", entityId: review!.id, after: { claimId: row.claimId, verdict: review!.verdict, note } });
        return true;
      });
    },

    async dismissClaimCheck(id: string, at: Date = new Date()): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(claimChecks)
          .set({ status: "dismissed", decidedAt: at })
          .where(and(eq(claimChecks.userId, userId), eq(claimChecks.id, id), eq(claimChecks.status, "pending")))
          .returning();
        if (!row) return false;
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "claim_checks", entityId: row.id, before: { status: "pending" }, after: { status: "dismissed" } });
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
