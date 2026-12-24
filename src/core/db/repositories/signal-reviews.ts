import { and, desc, eq, isNull } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import { REVIEW_CAUSE_KEYS, type CountedReview, type ReviewCause } from "@/core/research/signal-reviews";
import type { OutlookHorizon } from "@/core/finance";
import * as schema from "../schema";
import { auditLog, ideaSignals, securities, signalOutlooks, signalReviews } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export const ReviewEvidenceSchema = z.array(
  z.object({
    title: z.string().trim().min(1).max(300),
    url: z.url({ protocol: /^https?$/ }).max(1000),
    publishedOn: z.iso.date(),
  }),
);
export type ReviewEvidence = z.infer<typeof ReviewEvidenceSchema>;
/** The mark a review explains, as decimal text. */
export const ReviewResultSchema = z.object({ excess: z.string(), right: z.boolean(), inHalfRange: z.boolean(), due: z.iso.date() });
export type ReviewResult = z.infer<typeof ReviewResultSchema>;

export interface SignalReview extends CountedReview {
  readonly id: string;
  readonly outlookId: string;
  readonly months: OutlookHorizon;
  readonly securityId: string;
  readonly code: string;
  readonly result: ReviewResult;
  readonly explanation: string;
  readonly evidence: ReviewEvidence;
  readonly source: string;
  readonly createdAt: Date;
}

export interface NewSignalReview {
  readonly outlookId: string;
  readonly months: OutlookHorizon;
  readonly result: ReviewResult;
  readonly cause: ReviewCause;
  readonly explanation: string;
  readonly evidence: ReviewEvidence;
  readonly source: string;
}

/** Post-mortems of one user's measured signals (D-055). Every query filters by `userId`; a review can only be rejected, never edited. */
export function signalReviewsRepository(db: Database, userId: string) {
  return {
    /** Stores a review once per mark. False when that mark already has a standing one. */
    async create(input: NewSignalReview): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(signalReviews)
          .values({ userId, ...input, result: ReviewResultSchema.parse(input.result), evidence: ReviewEvidenceSchema.parse(input.evidence) })
          .onConflictDoNothing()
          .returning({ id: signalReviews.id });
        if (!row) return false;
        await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "signal_reviews", entityId: row.id, after: { outlookId: input.outlookId, months: input.months, cause: input.cause, source: input.source } });
        return true;
      });
    },

    /** Reviews that stand, newest first. */
    async standing(): Promise<SignalReview[]> {
      const rows = await db
        .select({ r: signalReviews, s: ideaSignals, code: securities.ticker })
        .from(signalReviews)
        .innerJoin(signalOutlooks, eq(signalOutlooks.id, signalReviews.outlookId))
        .innerJoin(ideaSignals, eq(ideaSignals.id, signalOutlooks.signalId))
        .innerJoin(securities, eq(securities.id, ideaSignals.securityId))
        .where(and(eq(signalReviews.userId, userId), isNull(signalReviews.rejectedAt)))
        .orderBy(desc(signalReviews.createdAt));
      return rows.map(({ r, s, code }) => {
        const result = ReviewResultSchema.parse(r.result);
        return {
          id: r.id,
          outlookId: r.outlookId,
          months: r.months as OutlookHorizon,
          signalId: s.id,
          securityId: s.securityId,
          code,
          kind: s.kind,
          direction: s.direction as "opportunity" | "warning",
          right: result.right,
          result,
          cause: z.enum(REVIEW_CAUSE_KEYS).parse(r.cause),
          explanation: r.explanation,
          evidence: ReviewEvidenceSchema.parse(r.evidence),
          source: r.source,
          createdAt: r.createdAt,
        };
      });
    },

    /** ollie disagrees: the review is kept but no longer counts, and the mark can be reviewed again. */
    async reject(id: string, at: Date = new Date()): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(signalReviews)
          .set({ rejectedAt: at })
          .where(and(eq(signalReviews.userId, userId), eq(signalReviews.id, id), isNull(signalReviews.rejectedAt)))
          .returning({ id: signalReviews.id });
        if (!row) return false;
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "signal_reviews", entityId: id, before: { rejected: false }, after: { rejected: true } });
        return true;
      });
    },
  };
}

export type SignalReviewsRepository = ReturnType<typeof signalReviewsRepository>;
