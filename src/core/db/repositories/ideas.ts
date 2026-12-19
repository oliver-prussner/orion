import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { plainDate, type PlainDate } from "@/core/finance";
import { IdeaCardAnswersSchema, type IdeaCardAnswers } from "@/core/research/idea-card";
import { checkIdeaStep, currentIdeaStages, IdeaStepError, type IdeaStage, type IdeaStepInput } from "@/core/research/ideas";
import * as schema from "../schema";
import { auditLog, exchanges, ideaCards, ideaSteps, securities } from "../schema";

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
    async addStep(securityId: string, input: IdeaStepInput & { occurredOn: PlainDate }): Promise<IdeaStep> {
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
          actor: "user",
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

    /** The current step of every idea, newest first. */
    async pipeline(): Promise<IdeaStep[]> {
      const rows = await select().where(eq(ideaSteps.userId, userId)).orderBy(asc(ideaSteps.createdAt));
      return [...currentIdeaStages(rows.map(toStep)).values()].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    },
  };
}

export type IdeasRepository = ReturnType<typeof ideasRepository>;
