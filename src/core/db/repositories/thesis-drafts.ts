import { randomUUID } from "node:crypto";
import { and, desc, eq, gte, inArray, max } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { PillarsSchema, readPillars, type ThesisIndicator, type ThesisPillar } from "@/core/theses/structure";
import * as schema from "../schema";
import { auditLog, researchReports, researchVersions, theses, thesisDrafts, valuationVersions } from "../schema";
import { journalRepository } from "./journal";
import { researchRepository } from "./research";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** The thesis form edits this many; a draft with more would lose some at the next edit. */
export const DRAFT_PILLARS = 3;
export const DRAFT_INDICATORS = 2;

type WithoutKey<T> = T extends unknown ? Omit<T, "key"> : never;
export interface NewThesisDraft {
  readonly securityId: string;
  readonly statement: string;
  readonly wouldChangeMyMind: string;
  readonly sellConditions?: string | null;
  /** Indicators without ids: each gets its own when stored. */
  readonly pillars: readonly { readonly title: string; readonly killCriteria: string; readonly indicators: readonly WithoutKey<ThesisIndicator>[] }[];
}

export interface ThesisDraft {
  readonly id: string;
  readonly securityId: string;
  readonly statement: string;
  readonly wouldChangeMyMind: string;
  readonly sellConditions: string | null;
  readonly pillars: ThesisPillar[];
  readonly researchVersionId: string | null;
  readonly proposer: string;
  readonly status: "pending" | "saved" | "discarded";
  readonly thesisId: string | null;
  readonly createdAt: Date;
}

/** What ollie accepted after a proposal was written, so its figures and facts may be old (D-190). */
export type Overtaken = "research" | "valuation";
export interface WaitingThesisDraft extends ThesisDraft {
  readonly overtakenBy: readonly Overtaken[];
}

/** A proposed thesis that cannot be stored; the message says what to fix. */
export class ThesisDraftError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ThesisDraftError";
  }
}

export type SaveDraftResult = { readonly status: "saved"; readonly thesisId: string } | { readonly status: "decided" } | { readonly status: "newer_thesis" };

const toDraft = (r: typeof thesisDrafts.$inferSelect): ThesisDraft => ({
  id: r.id,
  securityId: r.securityId,
  statement: r.statement,
  wouldChangeMyMind: r.wouldChangeMyMind,
  sellConditions: r.sellConditions,
  pillars: readPillars(r.pillars),
  researchVersionId: r.researchVersionId,
  proposer: r.proposer,
  status: r.status,
  thesisId: r.thesisId,
  createdAt: r.createdAt,
});

/**
 * Theses proposed through the Orion connector, waiting for ollie (D-064).
 * Only ollie turns one into a thesis. Every query filters by `userId`; every
 * change is audited in the same transaction.
 */
export function thesisDraftsRepository(db: Database, userId: string) {
  const mine = (id: string) => and(eq(thesisDrafts.userId, userId), eq(thesisDrafts.id, id), eq(thesisDrafts.status, "pending"));

  /** When the newest accepted research and valuation of each company came, by security. */
  async function acceptedAt(securityIds: readonly string[]) {
    const ids = [...new Set(securityIds)];
    const [research, valuations] = await Promise.all([
      db
        .select({ securityId: researchReports.securityId, at: max(researchVersions.publishedAt) })
        .from(researchVersions)
        .innerJoin(researchReports, eq(researchReports.id, researchVersions.reportId))
        .where(and(eq(researchReports.userId, userId), eq(researchVersions.status, "published"), inArray(researchReports.securityId, ids)))
        .groupBy(researchReports.securityId),
      db
        .select({ securityId: valuationVersions.securityId, at: max(valuationVersions.createdAt) })
        .from(valuationVersions)
        .where(and(eq(valuationVersions.userId, userId), inArray(valuationVersions.securityId, ids)))
        .groupBy(valuationVersions.securityId),
    ]);
    const byId = (rows: typeof research) => new Map(rows.map((r) => [r.securityId, r.at]));
    return { research: byId(research), valuation: byId(valuations) };
  }

  return {
    /** Stores a proposal resting on the company's published research, replacing one still waiting for the same company. */
    async create(input: NewThesisDraft, proposer: string, today: string, at: Date = new Date()): Promise<{ draft: ThesisDraft; replaced: boolean }> {
      if (input.pillars.length < 1 || input.pillars.length > DRAFT_PILLARS) throw new ThesisDraftError(`Give 1 to ${DRAFT_PILLARS} pillars.`);
      if (input.pillars.some((p) => p.indicators.length > DRAFT_INDICATORS)) throw new ThesisDraftError(`Give each pillar at most ${DRAFT_INDICATORS} indicators.`);
      const checked = PillarsSchema.safeParse(input.pillars.map((p) => ({ ...p, indicators: p.indicators.map((i) => ({ ...i, key: randomUUID() })) })));
      if (!checked.success) throw new ThesisDraftError(checked.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(" "));
      const research = (await researchRepository(db, userId).statusBySecurity([input.securityId], today)).get(input.securityId);
      if (research?.status !== "published" && research?.status !== "review_due") throw new ThesisDraftError("This company has no accepted research for a thesis to rest on. Research it first.");
      return db.transaction(async (tx) => {
        const replaced = await tx
          .update(thesisDrafts)
          .set({ status: "discarded", decidedAt: at })
          .where(and(eq(thesisDrafts.userId, userId), eq(thesisDrafts.securityId, input.securityId), eq(thesisDrafts.status, "pending")))
          .returning({ id: thesisDrafts.id });
        for (const r of replaced)
          await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "thesis_drafts", entityId: r.id, before: { status: "pending" }, after: { status: "discarded", replacedByNewer: true } });
        const [row] = await tx
          .insert(thesisDrafts)
          .values({
            userId,
            securityId: input.securityId,
            statement: input.statement.trim(),
            wouldChangeMyMind: input.wouldChangeMyMind.trim(),
            sellConditions: input.sellConditions?.trim() || null,
            pillars: checked.data,
            researchVersionId: research.versionId,
            proposer,
            createdAt: at,
          })
          .returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "thesis_drafts", entityId: row!.id, after: { securityId: input.securityId, pillars: checked.data.map((p) => p.title), proposer } });
        return { draft: toDraft(row!), replaced: replaced.length > 0 };
      });
    },

    /** Proposals waiting for ollie, oldest first, each with what it has been overtaken by; for one company when given. */
    async pending(securityId?: string): Promise<WaitingThesisDraft[]> {
      const rows = await db
        .select()
        .from(thesisDrafts)
        .where(and(eq(thesisDrafts.userId, userId), eq(thesisDrafts.status, "pending"), securityId ? eq(thesisDrafts.securityId, securityId) : undefined))
        .orderBy(thesisDrafts.createdAt);
      if (rows.length === 0) return [];
      const accepted = await acceptedAt(rows.map((r) => r.securityId));
      return rows.map((r) => ({ ...toDraft(r), overtakenBy: (["research", "valuation"] as const).filter((kind) => (accepted[kind].get(r.securityId) ?? r.createdAt) > r.createdAt) }));
    },

    /** Proposals saved as theses since a time, newest first (so the page can show what the button did). */
    async savedSince(since: Date): Promise<ThesisDraft[]> {
      const rows = await db
        .select()
        .from(thesisDrafts)
        .where(and(eq(thesisDrafts.userId, userId), eq(thesisDrafts.status, "saved"), gte(thesisDrafts.decidedAt, since)))
        .orderBy(desc(thesisDrafts.decidedAt));
      return rows.map(toDraft);
    },

    /**
     * Saves the proposal as ollie's next thesis version. Refused when it was
     * already decided, or when ollie wrote a thesis after it was proposed (an
     * old proposal must not silently replace it).
     */
    async save(id: string, at: Date = new Date()): Promise<SaveDraftResult> {
      return db.transaction(async (tx) => {
        // Claimed first, so two presses cannot save it twice.
        const [row] = await tx.update(thesisDrafts).set({ status: "saved", decidedAt: at }).where(mine(id)).returning();
        if (!row) return { status: "decided" as const };
        const [last] = await tx
          .select({ at: max(theses.createdAt) })
          .from(theses)
          .where(and(eq(theses.userId, userId), eq(theses.securityId, row.securityId)));
        if (last?.at && last.at > row.createdAt) {
          await tx.update(thesisDrafts).set({ status: "pending", decidedAt: null }).where(and(eq(thesisDrafts.userId, userId), eq(thesisDrafts.id, id)));
          return { status: "newer_thesis" as const };
        }
        const thesis = await journalRepository(tx, userId).addThesis({
          securityId: row.securityId,
          statement: row.statement,
          wouldChangeMyMind: row.wouldChangeMyMind,
          sellConditions: row.sellConditions,
          pillars: readPillars(row.pillars),
          researchVersionId: row.researchVersionId,
        });
        await tx.update(thesisDrafts).set({ thesisId: thesis.id }).where(and(eq(thesisDrafts.userId, userId), eq(thesisDrafts.id, id)));
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "thesis_drafts", entityId: id, before: { status: "pending" }, after: { status: "saved", thesisId: thesis.id } });
        return { status: "saved" as const, thesisId: thesis.id };
      });
    },

    /** `withdrawn`: the proposer's reason, when Claude takes its own draft back instead of ollie discarding it. */
    async discard(id: string, at: Date = new Date(), withdrawn?: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [row] = await tx.update(thesisDrafts).set({ status: "discarded", decidedAt: at }).where(mine(id)).returning({ id: thesisDrafts.id });
        if (!row) return false;
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "thesis_drafts", entityId: id, before: { status: "pending" }, after: { status: "discarded", ...(withdrawn ? { withdrawnByProposer: withdrawn } : {}) } });
        return true;
      });
    },
  };
}

export type ThesisDraftsRepository = ReturnType<typeof thesisDraftsRepository>;
