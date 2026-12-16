import { and, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { claims, sources } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
export type SourceRow = typeof sources.$inferSelect;
export type NewSource = Omit<typeof sources.$inferInsert, "id" | "userId" | "createdAt" | "updatedAt">;
export type ClaimRow = typeof claims.$inferSelect;
export type NewClaim = Omit<typeof claims.$inferInsert, "id" | "userId" | "createdAt" | "updatedAt">;

/**
 * Sources and claims for one user. Every query filters by `userId` (CLAUDE.md §4);
 * row-level security enforces the same rule for user sessions.
 */
export function evidenceRepository(db: Database, userId: string) {
  return {
    async findSourceByHash(contentSha256: string): Promise<SourceRow | null> {
      const [row] = await db
        .select()
        .from(sources)
        .where(and(eq(sources.userId, userId), eq(sources.contentSha256, contentSha256)));
      return row ?? null;
    },

    async insertSource(source: NewSource): Promise<SourceRow> {
      const [row] = await db
        .insert(sources)
        .values({ ...source, userId })
        .returning();
      return row!;
    },

    async getSource(id: string): Promise<SourceRow | null> {
      const [row] = await db
        .select()
        .from(sources)
        .where(and(eq(sources.userId, userId), eq(sources.id, id)));
      return row ?? null;
    },

    async insertClaim(claim: NewClaim): Promise<ClaimRow> {
      const [row] = await db
        .insert(claims)
        .values({ ...claim, userId })
        .returning();
      return row!;
    },

    async claimsForSecurity(securityId: string): Promise<ClaimRow[]> {
      return db
        .select()
        .from(claims)
        .where(and(eq(claims.userId, userId), eq(claims.securityId, securityId)));
    },
  };
}

export type EvidenceRepository = ReturnType<typeof evidenceRepository>;
