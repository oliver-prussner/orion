import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNotNull, ne, notExists } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { SourceCheck } from "@/core/sources/check-url";
import * as schema from "../schema";
import { auditLog, bearCaseClaimLinks, bearCases, claimChecks, claimLinks, claimOutcomes, claimReviews, claims, researchReports, researchSections, researchVersions, sourceChecks, sources } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export type SourceCheckRow = typeof sourceChecks.$inferSelect;
export type ClaimReviewRow = typeof claimReviews.$inferSelect;
export type ClaimVerdict = ClaimReviewRow["verdict"];
export type ClaimCheckRow = typeof claimChecks.$inferSelect;
export type ClaimCheckVerdict = ClaimCheckRow["verdict"];
export type ClaimOutcomeRow = typeof claimOutcomes.$inferSelect;
export type ClaimOutcome = ClaimOutcomeRow["outcome"];

/** Categories of claim that look forward and can come true or not (spec §18). */
export const FORWARD_LOOKING = ["company_guidance", "analyst_consensus", "external_opinion", "speculation"] as const;
export const isForwardLooking = (category: string) => (FORWARD_LOOKING as readonly string[]).includes(category);

const AHEAD = /\b(?:expects?|(?:is|are|was|were|be) expected|forecasts?|will|would|could|may|might|should|predicts?|projects|projected|likely|price target|target price|fair value)\b/;

/**
 * Whether a claim says something that time can prove right or wrong. "Outside
 * opinion" also covers plain news ("the shares closed at $10"), which is not a
 * forecast, so those count only when their words look ahead. Months are left
 * alone: "in May" has a capital.
 */
export const looksAhead = (claim: { category: string; text: string }) => isForwardLooking(claim.category) && (claim.category !== "external_opinion" || AHEAD.test(claim.text));

export class ClaimOutcomeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClaimOutcomeError";
  }
}

/** One sourced claim with its latest review and outcome, for a publisher's track record. */
export interface TrackRecordRow {
  readonly claimId: string;
  readonly text: string;
  readonly securityId: string | null;
  readonly category: string;
  readonly publisher: string;
  readonly verdict: ClaimVerdict | null;
  readonly outcome: ClaimOutcome | null;
}

export interface NewClaimCheck {
  readonly claimId: string;
  readonly verdict: ClaimCheckVerdict;
  readonly excerpt: string | null;
  readonly sourceReadOn: string;
  readonly note: string | null;
}

/** What makes a claim: a research version, or an independent bear case. */
export type ClaimHome = "research" | "bear_case";

/** The page that shows a claim's research version or bear case. */
export const claimHomePath = (home: { readonly kind: ClaimHome; readonly versionId: string }) => (home.kind === "bear_case" ? `/research/bear-case/${home.versionId}` : `/research/${home.versionId}`);

/** Research or a bear case in use with sourced claims nobody has held against their sources yet. */
export interface UncheckedClaims {
  readonly kind: ClaimHome;
  /** The research version's or bear case's id. */
  readonly versionId: string;
  readonly versionNumber: number;
  readonly status: "draft" | "published";
  readonly securityId: string;
  readonly unchecked: number;
}

/** A check waiting for ollie, with where to read the claim it is about. */
export interface WaitingClaimCheck {
  readonly kind: ClaimHome;
  readonly checkId: string;
  readonly verdict: ClaimCheckVerdict;
  /** The claim's marker in the research, e.g. C3. */
  readonly ref: string;
  /** Only for a claim that does not match its source: those are the ones to read one by one. */
  readonly text: string | null;
  /** The research version's or, for a bear case's claim, the bear case's id. */
  readonly versionId: string;
  readonly securityId: string;
}

/** What accepting a checker's verdict records as ollie's review (D-044). */
export const REVIEW_FOR_CHECK: Record<ClaimCheckVerdict, ClaimVerdict> = {
  supported: "checked",
  contradicted: "conflicting",
  not_found: "conflicting",
};

const FOUND: Record<ClaimCheckVerdict, string> = {
  supported: "supported by the source",
  contradicted: "contradicted by the source",
  not_found: "not found in the source",
};

/** Rows written at once: Postgres takes at most 65,535 values in one statement. */
const ROWS_PER_INSERT = 500;

function chunks<T>(rows: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => rows.slice(i * size, (i + 1) * size));
}

interface VersionInUse {
  readonly versionId: string;
  readonly versionNumber: number;
  readonly status: string;
  readonly securityId: string;
}

/** Whether a newer version stands in this one's place: any newer one for a draft, a published one for a published one. */
function isReplaced(v: VersionInUse, all: readonly VersionInUse[]): boolean {
  return all.some((w) => w.securityId === v.securityId && w.versionNumber > v.versionNumber && (w.status === "published" || v.status === "draft"));
}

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
  /** Accepts whichever of these checks still wait, all or none, each with its claim review and audit entries. */
  async function acceptPending(ids: readonly string[], at: Date): Promise<number> {
    if (ids.length === 0) return 0;
    return db.transaction(async (tx) => {
      const rows = await tx
        .update(claimChecks)
        .set({ status: "accepted", decidedAt: at })
        .where(and(eq(claimChecks.userId, userId), inArray(claimChecks.id, [...ids]), eq(claimChecks.status, "pending")))
        .returning();
      if (rows.length === 0) return 0;
      const entries = rows.map((row) => ({
        row,
        review: { id: randomUUID(), userId, claimId: row.claimId, verdict: REVIEW_FOR_CHECK[row.verdict], note: `${row.checkedBy}: ${FOUND[row.verdict]} (read ${row.sourceReadOn}).`.slice(0, 1000), reviewedAt: at },
      }));
      for (const part of chunks(entries, ROWS_PER_INSERT)) {
        await tx.insert(claimReviews).values(part.map((e) => e.review));
        await tx.insert(auditLog).values(
          part.flatMap(({ row, review }) => [
            { userId, actor: "user" as const, action: "update" as const, entityType: "claim_checks", entityId: row.id, before: { status: "pending" }, after: { status: "accepted", claimReviewId: review.id } },
            { userId, actor: "user" as const, action: "create" as const, entityType: "claim_reviews", entityId: review.id, after: { claimId: row.claimId, verdict: review.verdict, note: review.note } },
          ]),
        );
      }
      return rows.length;
    });
  }

  const repo = {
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
     * Every claim whose newest check waits for ollie, once each, with the newest
     * research version or the bear case that makes it. A claim ollie marked outdated or
     * conflicting is left out: their word stands until they change it there. So is a claim made only in a
     * version that a newer one has replaced: nothing rests on it any more.
     */
    async waitingClaimChecks(): Promise<WaitingClaimCheck[]> {
      // Today and Companies count these on every opening, and there can be thousands,
      // so the database picks the claims and sends only what the list needs.
      const open = db.select({ id: claimChecks.claimId }).from(claimChecks).where(and(eq(claimChecks.userId, userId), eq(claimChecks.status, "pending")));
      const [checks, reviews, inResearch, inBearCases, versions, cases] = await Promise.all([
        db
          .selectDistinctOn([claimChecks.claimId], { claimId: claimChecks.claimId, id: claimChecks.id, verdict: claimChecks.verdict, status: claimChecks.status })
          .from(claimChecks)
          .where(and(eq(claimChecks.userId, userId), inArray(claimChecks.claimId, open), ne(claimChecks.status, "dismissed")))
          .orderBy(claimChecks.claimId, desc(claimChecks.createdAt), desc(claimChecks.id)),
        db
          .selectDistinctOn([claimReviews.claimId], { claimId: claimReviews.claimId, verdict: claimReviews.verdict })
          .from(claimReviews)
          .where(and(eq(claimReviews.userId, userId), inArray(claimReviews.claimId, open)))
          .orderBy(claimReviews.claimId, desc(claimReviews.reviewedAt), desc(claimReviews.id)),
        db
          .select({ claimId: claimLinks.claimId, ref: claimLinks.ref, versionId: researchVersions.id, securityId: researchReports.securityId })
          .from(claimLinks)
          .innerJoin(researchSections, eq(researchSections.id, claimLinks.researchSectionId))
          .innerJoin(researchVersions, eq(researchVersions.id, researchSections.versionId))
          .innerJoin(researchReports, eq(researchReports.id, researchVersions.reportId))
          .where(and(eq(claimLinks.userId, userId), inArray(claimLinks.claimId, open)))
          .orderBy(desc(researchVersions.versionNumber), claimLinks.ref),
        db
          .select({ claimId: bearCaseClaimLinks.claimId, ref: bearCaseClaimLinks.ref, versionId: bearCases.id, securityId: bearCases.securityId })
          .from(bearCaseClaimLinks)
          .innerJoin(bearCases, eq(bearCases.id, bearCaseClaimLinks.bearCaseId))
          .where(and(eq(bearCaseClaimLinks.userId, userId), inArray(bearCaseClaimLinks.claimId, open)))
          .orderBy(desc(bearCases.versionNumber), bearCaseClaimLinks.ref),
        db
          .select({ versionId: researchVersions.id, versionNumber: researchVersions.versionNumber, status: researchVersions.status, securityId: researchReports.securityId })
          .from(researchVersions)
          .innerJoin(researchReports, eq(researchReports.id, researchVersions.reportId))
          .where(eq(researchVersions.userId, userId)),
        db.select({ versionId: bearCases.id, versionNumber: bearCases.versionNumber, status: bearCases.status, securityId: bearCases.securityId }).from(bearCases).where(eq(bearCases.userId, userId)),
      ]);
      const replaced = new Set([versions, cases].flatMap((all) => all.filter((v) => isReplaced(v, all)).map((v) => v.versionId)));
      const places = [...inResearch.map((p) => ({ ...p, kind: "research" as const })), ...inBearCases.map((p) => ({ ...p, kind: "bear_case" as const }))];
      const latest = new Map(checks.map((c) => [c.claimId, c]));
      const verdicts = new Map(reviews.map((r) => [r.claimId, r.verdict]));
      const waiting = [...latestBy(places, (p) => p.claimId).values()].flatMap(({ claimId, ...place }) => {
        if (replaced.has(place.versionId)) return [];
        const check = latest.get(claimId);
        const verdict = verdicts.get(claimId);
        if (check?.status !== "pending" || (verdict && verdict !== "checked")) return [];
        return [{ claimId, ...place, checkId: check.id, verdict: check.verdict }];
      });
      const toRead = waiting.filter((w) => w.verdict !== "supported").map((w) => w.claimId);
      const texts = toRead.length === 0 ? [] : await db.select({ id: claims.id, text: claims.text }).from(claims).where(and(eq(claims.userId, userId), inArray(claims.id, toRead)));
      const textOf = new Map(texts.map((t) => [t.id, t.text]));
      return waiting.map(({ claimId, ...w }) => ({ ...w, text: textOf.get(claimId) ?? null }));
    },

    /**
     * Research and bear cases still in use (the newest published one, and the
     * newest draft if it is later) with sourced claims that have no review and no check at all.
     * A claim whose check ollie dismissed is not raised again here.
     */
    async uncheckedClaims(): Promise<UncheckedClaims[]> {
      const unchecked = and(
        eq(claims.userId, userId),
        isNotNull(claims.sourceId),
        notExists(db.select({ id: claimReviews.id }).from(claimReviews).where(and(eq(claimReviews.userId, userId), eq(claimReviews.claimId, claims.id)))),
        notExists(db.select({ id: claimChecks.id }).from(claimChecks).where(and(eq(claimChecks.userId, userId), eq(claimChecks.claimId, claims.id)))),
      );
      const [versions, inResearch, cases, inBearCases] = await Promise.all([
        db
          .select({ versionId: researchVersions.id, versionNumber: researchVersions.versionNumber, status: researchVersions.status, securityId: researchReports.securityId })
          .from(researchVersions)
          .innerJoin(researchReports, eq(researchReports.id, researchVersions.reportId))
          .where(eq(researchVersions.userId, userId)),
        db
          .selectDistinct({ versionId: researchSections.versionId, claimId: claims.id })
          .from(claims)
          .innerJoin(claimLinks, and(eq(claimLinks.claimId, claims.id), eq(claimLinks.userId, userId)))
          .innerJoin(researchSections, eq(researchSections.id, claimLinks.researchSectionId))
          .where(unchecked),
        db.select({ versionId: bearCases.id, versionNumber: bearCases.versionNumber, status: bearCases.status, securityId: bearCases.securityId }).from(bearCases).where(eq(bearCases.userId, userId)),
        db
          .selectDistinct({ versionId: bearCaseClaimLinks.bearCaseId, claimId: claims.id })
          .from(claims)
          .innerJoin(bearCaseClaimLinks, and(eq(bearCaseClaimLinks.claimId, claims.id), eq(bearCaseClaimLinks.userId, userId)))
          .where(unchecked),
      ]);
      const inUse = (kind: ClaimHome, all: typeof versions, open: readonly { versionId: string }[]): UncheckedClaims[] =>
        all.flatMap((v) => {
          const n = open.filter((o) => o.versionId === v.versionId).length;
          return n === 0 || isReplaced(v, all) ? [] : [{ ...v, kind, unchecked: n }];
        });
      return [...inUse("research", versions, inResearch), ...inUse("bear_case", cases, inBearCases)];
    },

    /**
     * Accepts, of the checks ollie was shown, those still waiting that found the
     * claim in its source (D-091). Any other verdict is never accepted here.
     */
    async acceptSupportedChecks(shown: readonly string[], at: Date = new Date()): Promise<number> {
      const ids = new Set(shown);
      const matching = (await repo.waitingClaimChecks()).filter((c) => ids.has(c.checkId) && c.verdict === "supported");
      return acceptPending(matching.map((c) => c.checkId), at);
    },

    /**
     * Accepts a pending check: records the matching claim review (supported:
     * checked; contradicted or not found: conflicting). False when not pending or not theirs.
     */
    async acceptClaimCheck(id: string, at: Date = new Date()): Promise<boolean> {
      return (await acceptPending([id], at)) === 1;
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

    /**
     * Records whether a forward-looking claim came true; audited. Refuses a
     * claim that is not this user's or is not forward-looking.
     */
    async recordClaimOutcome(input: { claimId: string; outcome: ClaimOutcome; resolvedOn: string; evidence: string; note?: string | null }, at: Date = new Date()): Promise<ClaimOutcomeRow> {
      const evidence = input.evidence.trim();
      if (evidence.length === 0 || evidence.length > 300) throw new ClaimOutcomeError("Say what showed it, in at most 300 characters.");
      const note = input.note?.trim() || null;
      if (note && note.length > 1000) throw new ClaimOutcomeError("Keep the note to 1,000 characters.");
      return db.transaction(async (tx) => {
        const [claim] = await tx.select({ id: claims.id, category: claims.category }).from(claims).where(and(eq(claims.userId, userId), eq(claims.id, input.claimId)));
        if (!claim) throw new ClaimOutcomeError("No such claim.");
        if (!isForwardLooking(claim.category)) throw new ClaimOutcomeError("Only guidance, consensus, opinions and speculation can come true or not.");
        const [row] = await tx
          .insert(claimOutcomes)
          .values({ userId, claimId: input.claimId, outcome: input.outcome, resolvedOn: input.resolvedOn, evidence, note, recordedAt: at })
          .returning();
        await tx.insert(auditLog).values({
          userId,
          actor: "user",
          action: "create",
          entityType: "claim_outcomes",
          entityId: row!.id,
          after: { claimId: input.claimId, outcome: input.outcome, resolvedOn: input.resolvedOn, evidence },
        });
        return row!;
      });
    },

    async latestClaimOutcomes(claimIds: readonly string[]): Promise<Map<string, ClaimOutcomeRow>> {
      if (claimIds.length === 0) return new Map();
      const rows = await db
        .select()
        .from(claimOutcomes)
        .where(and(eq(claimOutcomes.userId, userId), inArray(claimOutcomes.claimId, [...claimIds])))
        .orderBy(desc(claimOutcomes.recordedAt), desc(claimOutcomes.id));
      return latestBy(rows, (r) => r.claimId);
    },

    /** Every sourced claim of this user with its publisher, latest review and latest outcome, oldest claim first. */
    async trackRecordRows(): Promise<TrackRecordRow[]> {
      const rows = await db
        .select({ claimId: claims.id, text: claims.text, securityId: claims.securityId, category: claims.category, publisher: sources.publisher })
        .from(claims)
        .innerJoin(sources, and(eq(sources.id, claims.sourceId), eq(sources.userId, userId)))
        .where(eq(claims.userId, userId))
        .orderBy(claims.createdAt, claims.id);
      const ids = rows.map((r) => r.claimId);
      const [reviews, outcomes] = await Promise.all([repo.latestClaimReviews(ids), repo.latestClaimOutcomes(ids)]);
      return rows.map((r) => ({ ...r, verdict: reviews.get(r.claimId)?.verdict ?? null, outcome: outcomes.get(r.claimId)?.outcome ?? null }));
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
  return repo;
}

export type EvidenceChecksRepository = ReturnType<typeof evidenceChecksRepository>;
