import { and, eq, gte, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { aiRuns } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
export type AiRunRow = typeof aiRuns.$inferSelect;
export type NewAiRun = Omit<typeof aiRuns.$inferInsert, "id" | "userId" | "createdAt">;

/** AI run log for one user. Append-only; every query filters by `userId`. */
export function aiRunsRepository(db: Database, userId: string) {
  return {
    async record(run: NewAiRun): Promise<AiRunRow> {
      const [row] = await db
        .insert(aiRuns)
        .values({ ...run, userId })
        .returning();
      return row!;
    },

    /** Total API cost in USD since `since`, as an exact decimal string. */
    async spendSince(since: Date): Promise<string> {
      const [row] = await db
        .select({ total: sql<string>`coalesce(sum(${aiRuns.costUsd}), 0)::text` })
        .from(aiRuns)
        .where(and(eq(aiRuns.userId, userId), gte(aiRuns.startedAt, since)));
      return row?.total ?? "0";
    },

    async get(id: string): Promise<AiRunRow | null> {
      const [row] = await db
        .select()
        .from(aiRuns)
        .where(and(eq(aiRuns.userId, userId), eq(aiRuns.id, id)));
      return row ?? null;
    },
  };
}

export type AiRunsRepository = ReturnType<typeof aiRunsRepository>;
