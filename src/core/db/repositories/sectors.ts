import { and, eq, inArray } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { auditLog, SECTORS, securitySectors } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export { SECTORS };
export type Sector = (typeof SECTORS)[number];
export const isSector = (value: string): value is Sector => (SECTORS as readonly string[]).includes(value);

/** Sector per security (issue #37), set by hand; every change audited. */
export function sectorsRepository(db: Database, userId: string) {
  return {
    /** Sector by security id, for the given securities. */
    async forSecurities(securityIds: readonly string[]): Promise<Map<string, Sector>> {
      if (securityIds.length === 0) return new Map();
      const rows = await db
        .select({ securityId: securitySectors.securityId, sector: securitySectors.sector })
        .from(securitySectors)
        .where(and(eq(securitySectors.userId, userId), inArray(securitySectors.securityId, [...securityIds])));
      return new Map(rows.filter((r) => isSector(r.sector)).map((r) => [r.securityId, r.sector as Sector]));
    },

    /** Sets (or clears, with null) the sector of one security. */
    async set(securityId: string, sector: Sector | null): Promise<void> {
      if (sector !== null && !isSector(sector)) throw new RangeError(`unknown sector: ${String(sector)}`);
      await db.transaction(async (tx) => {
        const [before] = await tx.select().from(securitySectors).where(and(eq(securitySectors.userId, userId), eq(securitySectors.securityId, securityId)));
        if (sector === null) {
          if (!before) return;
          await tx.delete(securitySectors).where(eq(securitySectors.id, before.id));
          await tx.insert(auditLog).values({ userId, actor: "user", action: "delete", entityType: "security_sectors", entityId: before.id, before: { securityId, sector: before.sector } });
          return;
        }
        if (before?.sector === sector) return;
        if (before) {
          await tx.update(securitySectors).set({ sector, source: "manual" }).where(eq(securitySectors.id, before.id));
          await tx.insert(auditLog).values({
            userId,
            actor: "user",
            action: "update",
            entityType: "security_sectors",
            entityId: before.id,
            before: { securityId, sector: before.sector },
            after: { securityId, sector },
          });
          return;
        }
        const [row] = await tx.insert(securitySectors).values({ userId, securityId, sector, source: "manual" }).returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "security_sectors", entityId: row!.id, after: { securityId, sector } });
      });
    },
  };
}

export type SectorsRepository = ReturnType<typeof sectorsRepository>;
