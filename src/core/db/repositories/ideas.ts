import { and, asc, desc, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { plainDate, type PlainDate } from "@/core/finance";
import { checkIdeaStep, currentIdeaStages, IdeaStepError, type IdeaStage, type IdeaStepInput } from "@/core/research/ideas";
import * as schema from "../schema";
import { auditLog, exchanges, ideaSteps, securities } from "../schema";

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

    /** The current step of every idea, newest first. */
    async pipeline(): Promise<IdeaStep[]> {
      const rows = await select().where(eq(ideaSteps.userId, userId)).orderBy(asc(ideaSteps.createdAt));
      return [...currentIdeaStages(rows.map(toStep)).values()].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    },
  };
}

export type IdeasRepository = ReturnType<typeof ideasRepository>;
