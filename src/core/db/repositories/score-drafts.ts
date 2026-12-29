import { and, desc, eq, gte, ne } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { ScoreKind } from "@/core/finance";
import { scoreProposalProblems, scoreTemplate, type NotFound, type ProposedJudgement, type ProposedMetric } from "@/core/research/score-templates";
import * as schema from "../schema";
import { auditLog, scoreDrafts, scoreRuns } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface ScoreDraft {
  readonly id: string;
  readonly securityId: string;
  readonly kind: ScoreKind;
  readonly templateId: string;
  readonly judgements: Readonly<Record<string, ProposedJudgement>>;
  readonly metrics: Readonly<Record<string, ProposedMetric>>;
  readonly notFound: Readonly<Record<string, NotFound>>;
  readonly notes: string | null;
  readonly source: string;
  readonly status: "pending" | "used" | "discarded";
  readonly usedRunId: string | null;
  readonly createdAt: Date;
  readonly decidedAt: Date | null;
}

export interface NewScoreDraft {
  readonly securityId: string;
  readonly kind: ScoreKind;
  readonly templateId: string;
  readonly judgements: Readonly<Record<string, ProposedJudgement>>;
  readonly metrics: Readonly<Record<string, ProposedMetric>>;
  /** Added to what earlier drafts of this company and kind already looked for. */
  readonly notFound?: Readonly<Record<string, NotFound>>;
  readonly notes?: string | null;
  readonly source: string;
}

/** A proposed score that does not fit its template; `problems` says what to fix. */
export class ScoreDraftError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`The proposed score has ${problems.length === 1 ? "a problem" : `${problems.length} problems`}: ${problems.join(" ")}`);
    this.name = "ScoreDraftError";
  }
}

const toDraft = (row: typeof scoreDrafts.$inferSelect): ScoreDraft => ({
  id: row.id,
  securityId: row.securityId,
  kind: row.kind,
  templateId: row.templateId,
  judgements: row.judgements as Record<string, ProposedJudgement>,
  metrics: row.metrics as Record<string, ProposedMetric>,
  notFound: row.notFound as Record<string, NotFound>,
  notes: row.notes,
  source: row.source,
  status: row.status,
  usedRunId: row.usedRunId,
  createdAt: row.createdAt,
  decidedAt: row.decidedAt,
});

/**
 * Proposed score judgements waiting for ollie (D-035, D-041). The connector
 * creates drafts; only ollie turns one into a score run (through the score form,
 * as their own) or discards it. Every change is audited.
 */
export function scoreDraftsRepository(db: Database, userId: string) {
  return {
    /**
     * Checks the proposal against its template (throws ScoreDraftError), then
     * stores it, replacing one still waiting for the same company and kind: two
     * would both be saved by "Save all", and the older one could win.
     */
    async create(input: NewScoreDraft): Promise<ScoreDraft> {
      const problems = scoreProposalProblems(input);
      if (problems.length > 0) throw new ScoreDraftError(problems);
      const metrics = Object.fromEntries(Object.entries(input.metrics).map(([k, m]) => [k, { ...m, value: m.value.trim() }]));
      const given = { ...input.judgements, ...metrics };
      const earlier = (await this.searched(input.securityId))[input.kind];
      const factors = new Set(scoreTemplate(input.kind, input.templateId)!.pillars.flatMap((p) => p.subFactors.map((f) => f.key)));
      const notFound = Object.fromEntries(Object.entries({ ...earlier, ...input.notFound }).filter(([k]) => !(k in given) && factors.has(k)));
      return db.transaction(async (tx) => {
        const replaced = await tx
          .update(scoreDrafts)
          .set({ status: "discarded", decidedAt: new Date() })
          .where(and(eq(scoreDrafts.userId, userId), eq(scoreDrafts.securityId, input.securityId), eq(scoreDrafts.kind, input.kind), eq(scoreDrafts.status, "pending")))
          .returning({ id: scoreDrafts.id });
        for (const r of replaced)
          await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "score_drafts", entityId: r.id, before: { status: "pending" }, after: { status: "discarded", replacedByNewer: true } });
        const [row] = await tx
          .insert(scoreDrafts)
          .values({ userId, securityId: input.securityId, kind: input.kind, templateId: input.templateId, judgements: input.judgements, metrics, notFound, notes: input.notes ?? null, source: input.source })
          .returning();
        await tx.insert(auditLog).values({
          userId,
          actor: "user",
          action: "create",
          entityType: "score_drafts",
          entityId: row!.id,
          after: { securityId: input.securityId, kind: input.kind, templateId: input.templateId, source: input.source, judged: Object.keys(input.judgements).length, metrics: Object.keys(metrics).length, notFound: Object.keys(notFound).length },
        });
        return toDraft(row!);
      });
    },

    async get(id: string): Promise<ScoreDraft | null> {
      const [row] = await db.select().from(scoreDrafts).where(and(eq(scoreDrafts.userId, userId), eq(scoreDrafts.id, id)));
      return row ? toDraft(row) : null;
    },

    /** What was looked for without a source to cite, from the newest draft of each kind that was not discarded (D-141). */
    async searched(securityId: string): Promise<Record<ScoreKind, Readonly<Record<string, NotFound>>>> {
      const rows = await db
        .select({ kind: scoreDrafts.kind, notFound: scoreDrafts.notFound })
        .from(scoreDrafts)
        .where(and(eq(scoreDrafts.userId, userId), eq(scoreDrafts.securityId, securityId), ne(scoreDrafts.status, "discarded")))
        .orderBy(desc(scoreDrafts.createdAt));
      const newest = (kind: ScoreKind) => (rows.find((r) => r.kind === kind)?.notFound ?? {}) as Record<string, NotFound>;
      return { quality: newest("quality"), opportunity: newest("opportunity") };
    },

    /** Drafts waiting for a decision, newest first; for one security when given. */
    async pending(securityId?: string): Promise<ScoreDraft[]> {
      const rows = await db
        .select()
        .from(scoreDrafts)
        .where(and(eq(scoreDrafts.userId, userId), eq(scoreDrafts.status, "pending"), securityId ? eq(scoreDrafts.securityId, securityId) : undefined))
        .orderBy(desc(scoreDrafts.createdAt));
      return rows.map(toDraft);
    },

    /** Drafts saved as scores on or after `since`, latest first, so the page can say what saving did. */
    async usedSince(since: Date): Promise<ScoreDraft[]> {
      const rows = await db
        .select()
        .from(scoreDrafts)
        .where(and(eq(scoreDrafts.userId, userId), eq(scoreDrafts.status, "used"), gte(scoreDrafts.decidedAt, since)))
        .orderBy(desc(scoreDrafts.decidedAt));
      return rows.map(toDraft);
    },

    /** Links a pending draft to the score run ollie saved from it. False when it was not pending or the run is not theirs or not for that company and kind. */
    async markUsed(id: string, runId: string, at: Date = new Date()): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [run] = await tx
          .select({ id: scoreRuns.id, securityId: scoreRuns.securityId, kind: scoreRuns.kind })
          .from(scoreRuns)
          .where(and(eq(scoreRuns.userId, userId), eq(scoreRuns.id, runId)));
        if (!run) return false;
        const [row] = await tx
          .update(scoreDrafts)
          .set({ status: "used", usedRunId: runId, decidedAt: at })
          .where(and(eq(scoreDrafts.userId, userId), eq(scoreDrafts.id, id), eq(scoreDrafts.status, "pending"), eq(scoreDrafts.securityId, run.securityId), eq(scoreDrafts.kind, run.kind)))
          .returning();
        if (!row) return false;
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "score_drafts", entityId: id, before: { status: "pending" }, after: { status: "used", runId } });
        return true;
      });
    },

    /** `withdrawn`: the proposer's reason, when Claude takes its own draft back instead of ollie discarding it. */
    async discard(id: string, at: Date = new Date(), withdrawn?: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(scoreDrafts)
          .set({ status: "discarded", decidedAt: at })
          .where(and(eq(scoreDrafts.userId, userId), eq(scoreDrafts.id, id), eq(scoreDrafts.status, "pending")))
          .returning();
        if (!row) return false;
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "score_drafts", entityId: id, before: { status: "pending" }, after: { status: "discarded", ...(withdrawn ? { withdrawnByProposer: withdrawn } : {}) } });
        return true;
      });
    },
  };
}

export type ScoreDraftsRepository = ReturnType<typeof scoreDraftsRepository>;
