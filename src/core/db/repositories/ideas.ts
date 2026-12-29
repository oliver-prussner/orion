import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { plainDate, type PlainDate } from "@/core/finance";
import { ideaCard, IdeaCardAnswersSchema, type IdeaCardAnswers } from "@/core/research/idea-card";
import { SIGNAL_LABELS, type Signal, type SignalKind } from "@/core/research/signals";
import { checkIdeaStep, currentIdeaStages, IdeaStepError, type IdeaStage, type IdeaStepInput } from "@/core/research/ideas";
import * as schema from "../schema";
import { auditLog, exchanges, ideaCards, ideaSignals, ideaSteps, securities } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface IdeaStep {
  readonly id: string;
  readonly securityId: string;
  readonly stage: IdeaStage;
  readonly reason: string;
  readonly source: string | null;
  readonly occurredOn: PlainDate;
  readonly createdAt: Date;
  readonly ticker: string;
  readonly securityName: string;
  readonly exchangeCode: string;
}

export interface IdeaCard {
  readonly id: string;
  readonly securityId: string;
  readonly versionNumber: number;
  readonly answers: IdeaCardAnswers;
  readonly source: string;
  readonly firstAvailableOn: PlainDate | null;
  readonly createdAt: Date;
}

const toCard = (r: typeof ideaCards.$inferSelect): IdeaCard => ({
  id: r.id,
  securityId: r.securityId,
  versionNumber: r.versionNumber,
  answers: IdeaCardAnswersSchema.parse(r.answers),
  source: r.source,
  firstAvailableOn: r.firstAvailableOn ? plainDate(r.firstAvailableOn) : null,
  createdAt: r.createdAt,
});

export interface IdeaSignal {
  readonly id: string;
  readonly securityId: string;
  readonly kind: SignalKind;
  readonly direction: "opportunity" | "warning";
  readonly reference: string;
  readonly summary: string;
  readonly firstAvailableOn: PlainDate;
  readonly createdAt: Date;
}

const toSignal = (r: typeof ideaSignals.$inferSelect): IdeaSignal => ({
  id: r.id,
  securityId: r.securityId,
  kind: r.kind as SignalKind,
  direction: r.direction as IdeaSignal["direction"],
  reference: r.reference,
  summary: r.summary,
  firstAvailableOn: plainDate(r.firstAvailableOn),
  createdAt: r.createdAt,
});

/** The Sydney day the monthly US company search (rank-universe) last recorded a company, for any user; null when it never has. */
export async function lastDiscoveryDay(db: Database): Promise<PlainDate | null> {
  const [row] = await db
    .select({ day: sql<string | null>`(max(${ideaSignals.createdAt}) at time zone 'Australia/Sydney')::date::text` })
    .from(ideaSignals)
    .where(and(eq(ideaSignals.kind, "discovery_prescreen"), sql`${ideaSignals.reference} like 'prescreen:CY%'`));
  return row?.day ? plainDate(row.day) : null;
}

/** Idea pipeline (issue #203): permanent, audited steps per security. */
export function ideasRepository(db: Database, userId: string) {
  const select = () =>
    db
      .select({ step: ideaSteps, ticker: securities.ticker, name: securities.name, exchangeCode: exchanges.code })
      .from(ideaSteps)
      .innerJoin(securities, eq(ideaSteps.securityId, securities.id))
      .innerJoin(exchanges, eq(securities.exchangeId, exchanges.id));
  type Row = Awaited<ReturnType<ReturnType<typeof select>["where"]>>[number];
  const toStep = (r: Row): IdeaStep => ({
    id: r.step.id,
    securityId: r.step.securityId,
    stage: r.step.stage,
    reason: r.step.reason,
    source: r.step.source,
    occurredOn: plainDate(r.step.occurredOn),
    createdAt: r.step.createdAt,
    ticker: r.ticker,
    securityName: r.name,
    exchangeCode: r.exchangeCode,
  });

  return {
    /** Records the next step for a security; refused when the move, reason or date does not fit. */
    async addStep(securityId: string, input: IdeaStepInput & { occurredOn: PlainDate }, actor: "user" | "system" = "user"): Promise<IdeaStep> {
      const id = await db.transaction(async (tx) => {
        const [latest] = await tx
          .select()
          .from(ideaSteps)
          .where(and(eq(ideaSteps.userId, userId), eq(ideaSteps.securityId, securityId)))
          .orderBy(desc(ideaSteps.createdAt))
          .limit(1)
          .for("update");
        const step = checkIdeaStep(latest?.stage ?? null, input);
        if (latest && input.occurredOn < latest.occurredOn) throw new IdeaStepError(`The date cannot be before the previous step (${latest.occurredOn}).`);
        const [row] = await tx.insert(ideaSteps).values({ userId, securityId, ...step, occurredOn: input.occurredOn }).returning();
        await tx.insert(auditLog).values({
          userId,
          actor,
          action: "create",
          entityType: "idea_steps",
          entityId: row!.id,
          after: { securityId, stage: row!.stage, reason: row!.reason, source: row!.source, occurredOn: row!.occurredOn },
        });
        return row!.id;
      });
      const [row] = await select().where(and(eq(ideaSteps.userId, userId), eq(ideaSteps.id, id)));
      return toStep(row!);
    },

    /** Every step for one security, oldest first. */
    async history(securityId: string): Promise<IdeaStep[]> {
      const rows = await select()
        .where(and(eq(ideaSteps.userId, userId), eq(ideaSteps.securityId, securityId)))
        .orderBy(asc(ideaSteps.createdAt));
      return rows.map(toStep);
    },

    /** Saves a new version of a security's opportunity card; earlier versions stay as they were. */
    async saveCard(securityId: string, input: { answers: IdeaCardAnswers; source: string; firstAvailableOn?: PlainDate | null }): Promise<IdeaCard> {
      const answers = IdeaCardAnswersSchema.parse(input.answers);
      return db.transaction(async (tx) => {
        // Serialise versions per security for this user.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`idea_cards:${userId}:${securityId}`}))`);
        const [last] = await tx
          .select({ v: sql<number>`max(${ideaCards.versionNumber})` })
          .from(ideaCards)
          .where(and(eq(ideaCards.userId, userId), eq(ideaCards.securityId, securityId)));
        const [row] = await tx
          .insert(ideaCards)
          .values({ userId, securityId, versionNumber: Number(last?.v ?? 0) + 1, answers, source: input.source, firstAvailableOn: input.firstAvailableOn ?? null })
          .returning();
        await tx.insert(auditLog).values({
          userId,
          actor: input.source === "ollie" ? "user" : "system",
          action: "create",
          entityType: "idea_cards",
          entityId: row!.id,
          after: { securityId, versionNumber: row!.versionNumber, source: row!.source },
        });
        return toCard(row!);
      });
    },

    /** The latest card of each given security (all when no ids are given). */
    async latestCards(securityIds?: readonly string[]): Promise<Map<string, IdeaCard>> {
      if (securityIds && securityIds.length === 0) return new Map();
      const rows = await db
        .selectDistinctOn([ideaCards.securityId])
        .from(ideaCards)
        .where(and(eq(ideaCards.userId, userId), securityIds ? inArray(ideaCards.securityId, [...securityIds]) : undefined))
        .orderBy(asc(ideaCards.securityId), desc(ideaCards.versionNumber));
      return new Map(rows.map((r) => [r.securityId, toCard(r)]));
    },

    /** Every card version of one security, newest first. */
    async cardHistory(securityId: string): Promise<IdeaCard[]> {
      const rows = await db
        .select()
        .from(ideaCards)
        .where(and(eq(ideaCards.userId, userId), eq(ideaCards.securityId, securityId)))
        .orderBy(desc(ideaCards.versionNumber));
      return rows.map(toCard);
    },

    /**
     * Records a signal once per security, kind and source item. A new
     * opportunity signal on a security that has never been an idea opens one
     * ("spotted", source "Orion signal: ...") and writes its first card from
     * what the data supports; an existing idea or card is left for ollie.
     */
    async recordSignal(securityId: string, signal: Signal, reference: string, today: PlainDate): Promise<{ recorded: boolean; openedIdea: boolean; wroteCard: boolean }> {
      const [row] = await db
        .insert(ideaSignals)
        .values({ userId, securityId, kind: signal.kind, direction: signal.direction, reference, summary: signal.summary.slice(0, 1000), firstAvailableOn: signal.firstAvailableOn })
        .onConflictDoNothing()
        .returning();
      if (!row) return { recorded: false, openedIdea: false, wroteCard: false };
      await db.insert(auditLog).values({
        userId,
        actor: "system",
        action: "create",
        entityType: "idea_signals",
        entityId: row.id,
        after: { securityId, kind: row.kind, reference, firstAvailableOn: row.firstAvailableOn },
      });
      if (signal.direction !== "opportunity") return { recorded: true, openedIdea: false, wroteCard: false };
      const [step] = await db.select({ id: ideaSteps.id }).from(ideaSteps).where(and(eq(ideaSteps.userId, userId), eq(ideaSteps.securityId, securityId))).limit(1);
      let openedIdea = false;
      if (!step) {
        await this.addStep(securityId, { stage: "spotted", reason: signal.summary.slice(0, 1000), source: `Orion signal: ${SIGNAL_LABELS[signal.kind]}`, occurredOn: today }, "system");
        openedIdea = true;
      }
      const [card] = await db.select({ id: ideaCards.id }).from(ideaCards).where(and(eq(ideaCards.userId, userId), eq(ideaCards.securityId, securityId))).limit(1);
      if (card) return { recorded: true, openedIdea, wroteCard: false };
      await this.saveCard(securityId, { answers: ideaCard(signal.card), source: signal.kind, firstAvailableOn: signal.firstAvailableOn });
      return { recorded: true, openedIdea, wroteCard: true };
    },

    /** Signals recorded for one security, newest first (all securities when none is given). */
    async signals(securityId?: string): Promise<IdeaSignal[]> {
      const rows = await db
        .select()
        .from(ideaSignals)
        .where(and(eq(ideaSignals.userId, userId), securityId ? eq(ideaSignals.securityId, securityId) : undefined))
        .orderBy(desc(ideaSignals.createdAt));
      return rows.map(toSignal);
    },

    /** The current step of every idea, newest first. */
    async pipeline(): Promise<IdeaStep[]> {
      const rows = await select().where(eq(ideaSteps.userId, userId)).orderBy(asc(ideaSteps.createdAt));
      return [...currentIdeaStages(rows.map(toStep)).values()].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    },
  };
}

export type IdeasRepository = ReturnType<typeof ideasRepository>;
