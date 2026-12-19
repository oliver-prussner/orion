import { and, desc, eq, inArray, max } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { DebateOutcome, DebateRound, DebateSide } from "@/core/research/debate-file";
import type { ResearchSource } from "@/core/research/report-file";
import * as schema from "../schema";
import { auditLog, bearCaseDebateClaimLinks, bearCaseDebates, claims, sources } from "../schema";
import type { ClaimView } from "./research";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
export type DebateRow = typeof bearCaseDebates.$inferSelect;

export interface NewDebate {
  bearCaseId: string;
  securityId: string;
  fileSha256: string;
  aiRunId: string | null;
  formatVersion: number;
  templateVersion: number;
  asOf: string;
  judgeSummary: string;
  producedBy: string;
  sources: readonly ResearchSource[];
  rounds: readonly DebateRound[];
}

/** A round as stored in `bear_case_debates.rounds` (its claims live in the evidence store). */
export interface StoredDebateRound {
  argument: number;
  bullRebuttal: string;
  bearReply: string;
  outcome: DebateOutcome;
  judgeReasoning: string;
  suggestedKillCriterion: string | null;
}

export interface DebateView {
  debate: DebateRow;
  rounds: (StoredDebateRound & { bullClaims: ClaimView[]; bearClaims: ClaimView[] })[];
}

export class DebatePublishError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DebatePublishError";
  }
}

const snapshot = (row: object) => JSON.parse(JSON.stringify(row)) as Record<string, unknown>;
const startOfDayUtc = (isoDate: string) => new Date(`${isoDate}T00:00:00Z`);

/**
 * Bull, bear and judge rounds on published bear cases (issue #235). Every query
 * filters by `userId`; every change writes an audit entry in the same
 * transaction. Published debates are immutable (database triggers).
 */
export function bearCaseDebatesRepository(db: Database, userId: string) {
  return {
    async findByFileHash(fileSha256: string): Promise<DebateRow | null> {
      const [row] = await db.select().from(bearCaseDebates).where(and(eq(bearCaseDebates.userId, userId), eq(bearCaseDebates.fileSha256, fileSha256)));
      return row ?? null;
    },

    async importDebate(input: NewDebate): Promise<DebateRow> {
      return db.transaction(async (tx) => {
        const audit = (entityType: string, row: { id: string }) =>
          tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType, entityId: row.id, after: snapshot(row), context: "debate import" });
        const [last] = await tx
          .select({ n: max(bearCaseDebates.versionNumber) })
          .from(bearCaseDebates)
          .where(and(eq(bearCaseDebates.userId, userId), eq(bearCaseDebates.bearCaseId, input.bearCaseId)));
        const rounds = [...input.rounds].sort((a, b) => a.argument - b.argument);
        const stored: StoredDebateRound[] = rounds.map((r) => ({
          argument: r.argument,
          bullRebuttal: r.bullRebuttal.body,
          bearReply: r.bearReply.body,
          outcome: r.outcome,
          judgeReasoning: r.judgeReasoning,
          suggestedKillCriterion: r.suggestedKillCriterion ?? null,
        }));
        const [row] = await tx
          .insert(bearCaseDebates)
          .values({
            userId,
            bearCaseId: input.bearCaseId,
            securityId: input.securityId,
            versionNumber: (last?.n ?? 0) + 1,
            formatVersion: input.formatVersion,
            templateVersion: input.templateVersion,
            asOf: input.asOf,
            rounds: stored,
            judgeSummary: input.judgeSummary,
            unansweredCount: stored.filter((r) => r.outcome === "unanswered").length,
            partlyAnsweredCount: stored.filter((r) => r.outcome === "partly_answered").length,
            producedBy: input.producedBy,
            aiRunId: input.aiRunId,
            fileSha256: input.fileSha256,
          })
          .returning();
        await audit("bear_case_debates", row!);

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

        for (const [roundIndex, round] of rounds.entries()) {
          for (const [side, part] of [["bull", round.bullRebuttal], ["bear", round.bearReply]] as const) {
            if (part.claims.length === 0) continue;
            const claimRows = await tx
              .insert(claims)
              .values(
                part.claims.map((c) => ({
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
            await tx
              .insert(bearCaseDebateClaimLinks)
              .values(claimRows.map((c, i) => ({ userId, debateId: row!.id, claimId: c.id, roundIndex, side: side as DebateSide, ref: part.claims[i]!.ref })));
          }
        }
        return row!;
      });
    },

    /** Every debate on a bear case, newest first. */
    async listForBearCase(bearCaseId: string): Promise<DebateRow[]> {
      return db
        .select()
        .from(bearCaseDebates)
        .where(and(eq(bearCaseDebates.userId, userId), eq(bearCaseDebates.bearCaseId, bearCaseId)))
        .orderBy(desc(bearCaseDebates.versionNumber));
    },

    /** The newest published debate for each of the given bear cases. */
    async latestPublishedByBearCase(bearCaseIds: readonly string[]): Promise<Map<string, DebateRow>> {
      const out = new Map<string, DebateRow>();
      if (bearCaseIds.length === 0) return out;
      const rows = await db
        .select()
        .from(bearCaseDebates)
        .where(and(eq(bearCaseDebates.userId, userId), inArray(bearCaseDebates.bearCaseId, [...bearCaseIds]), eq(bearCaseDebates.status, "published")))
        .orderBy(desc(bearCaseDebates.versionNumber));
      for (const r of rows) if (!out.has(r.bearCaseId)) out.set(r.bearCaseId, r);
      return out;
    },

    async get(id: string): Promise<DebateView | null> {
      const [row] = await db.select().from(bearCaseDebates).where(and(eq(bearCaseDebates.userId, userId), eq(bearCaseDebates.id, id)));
      if (!row) return null;
      const linked = await db
        .select({ link: bearCaseDebateClaimLinks, claim: claims, source: sources })
        .from(bearCaseDebateClaimLinks)
        .innerJoin(claims, eq(claims.id, bearCaseDebateClaimLinks.claimId))
        .leftJoin(sources, eq(sources.id, claims.sourceId))
        .where(and(eq(bearCaseDebateClaimLinks.userId, userId), eq(bearCaseDebateClaimLinks.debateId, id)));
      const refNumber = (ref: string) => Number(ref.slice(1));
      const claimsFor = (roundIndex: number, side: DebateSide) =>
        linked
          .filter((l) => l.link.roundIndex === roundIndex && l.link.side === side)
          .map((l) => ({ ...l.claim, ref: l.link.ref, source: l.source }))
          .sort((x, y) => refNumber(x.ref) - refNumber(y.ref));
      return {
        debate: row,
        rounds: (row.rounds as StoredDebateRound[]).map((r, i) => ({ ...r, bullClaims: claimsFor(i, "bull"), bearClaims: claimsFor(i, "bear") })),
      };
    },

    async publish(id: string, now: Date = new Date()): Promise<DebateRow> {
      return db.transaction(async (tx) => {
        const [row] = await tx.select().from(bearCaseDebates).where(and(eq(bearCaseDebates.userId, userId), eq(bearCaseDebates.id, id)));
        if (!row) throw new DebatePublishError("That debate was not found.");
        if (row.status === "published") throw new DebatePublishError(`Debate ${row.versionNumber} is already published.`);
        const [updated] = await tx.update(bearCaseDebates).set({ status: "published", publishedAt: now }).where(eq(bearCaseDebates.id, id)).returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "bear_case_debates", entityId: id, before: snapshot(row), after: snapshot(updated!), context: "publish" });
        return updated!;
      });
    },

    /** Deletes a draft with the claims only it used. Published debates cannot be deleted. */
    async deleteDraft(id: string): Promise<DebateRow | null> {
      return db.transaction(async (tx) => {
        const [row] = await tx.select().from(bearCaseDebates).where(and(eq(bearCaseDebates.userId, userId), eq(bearCaseDebates.id, id), eq(bearCaseDebates.status, "draft")));
        if (!row) return null;
        const links = await tx.select({ claimId: bearCaseDebateClaimLinks.claimId }).from(bearCaseDebateClaimLinks).where(eq(bearCaseDebateClaimLinks.debateId, id));
        await tx.delete(bearCaseDebateClaimLinks).where(eq(bearCaseDebateClaimLinks.debateId, id));
        if (links.length) await tx.delete(claims).where(and(eq(claims.userId, userId), inArray(claims.id, links.map((l) => l.claimId))));
        await tx.delete(bearCaseDebates).where(eq(bearCaseDebates.id, id));
        await tx.insert(auditLog).values({ userId, actor: "user", action: "delete", entityType: "bear_case_debates", entityId: id, before: snapshot(row) });
        return row;
      });
    },
  };
}

export type BearCaseDebatesRepository = ReturnType<typeof bearCaseDebatesRepository>;
