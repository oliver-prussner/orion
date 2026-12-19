import { and, eq, inArray, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { auditLog, SECTORS, securitySectors } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export { SECTORS };
export type Sector = (typeof SECTORS)[number];
export const isSector = (value: string): value is Sector => (SECTORS as readonly string[]).includes(value);

/** Sector per security (issue #37), set by hand or filled from an import (#187); every change audited. */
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

    /**
     * Sets sectors from an imported file (for example a CommSec watchlist
     * download) for securities that have none yet. A sector already set, by
     * hand or an earlier import, is never overwritten. Returns how many were set.
     */
    async fillMissing(items: readonly { securityId: string; sector: Sector }[], source: string, actor: "user" | "system" = "user"): Promise<number> {
      const wanted = new Map<string, Sector>();
      for (const item of items) {
        if (!isSector(item.sector)) throw new RangeError(`unknown sector: ${String(item.sector)}`);
        if (!wanted.has(item.securityId)) wanted.set(item.securityId, item.sector);
      }
      if (wanted.size === 0) return 0;
      return db.transaction(async (tx) => {
        const existing = await tx
          .select({ securityId: securitySectors.securityId })
          .from(securitySectors)
          .where(and(eq(securitySectors.userId, userId), inArray(securitySectors.securityId, [...wanted.keys()])));
        const taken = new Set(existing.map((r) => r.securityId));
        const rows = [...wanted].filter(([securityId]) => !taken.has(securityId)).map(([securityId, sector]) => ({ userId, securityId, sector, source }));
        if (rows.length === 0) return 0;
        const inserted = await tx.insert(securitySectors).values(rows).onConflictDoNothing().returning();
        if (inserted.length > 0) {
          await tx.insert(auditLog).values(
            inserted.map((r) => ({ userId, actor, action: "create" as const, entityType: "security_sectors", entityId: r.id, after: { securityId: r.securityId, sector: r.sector, source } })),
          );
        }
        return inserted.length;
      });
    },
  };
}

export type SectorsRepository = ReturnType<typeof sectorsRepository>;

export interface SectorFillTarget {
  readonly userId: string;
  readonly securityId: string;
  /** The security's current identifier with the provider (for SEC, the CIK). */
  readonly symbol: string;
}

/**
 * Securities a user holds, watches, researches or values on the given
 * exchanges that have a provider identifier but no sector for that user yet
 * (issue #187: sectors from SEC industry codes). Not user-scoped: the daily
 * job reads it for every user, then writes through each user's repository.
 */
export async function sectorFillTargets(db: Database, provider: string, exchanges: readonly string[]): Promise<SectorFillTarget[]> {
  if (exchanges.length === 0) return [];
  const codes = sql.join(exchanges.map((c) => sql`${c}`), sql`, `);
  const result = await db.execute(sql`
    with used as (
      select user_id, security_id from transactions where security_id is not null
      union select user_id, related_security_id from transactions where related_security_id is not null
      union select user_id, security_id from watchlist_items
      union select user_id, security_id from research_reports
      union select user_id, security_id from valuation_versions
    )
    select u.user_id, u.security_id,
      (select si.symbol from security_identifiers si
        where si.security_id = u.security_id and si.provider = ${provider} and si.valid_to is null
        order by si.valid_from desc limit 1) as symbol
    from used u
    join securities s on s.id = u.security_id
    join exchanges e on e.id = s.exchange_id
    where s.status = 'active' and e.code in (${codes})
      and not exists (select 1 from security_sectors ss where ss.user_id = u.user_id and ss.security_id = u.security_id)
    order by u.user_id, u.security_id`);
  const rows = Array.isArray(result) ? (result as Row[]) : ((result as { rows: Row[] }).rows ?? []);
  return rows.filter((r) => r.symbol).map((r) => ({ userId: r.user_id, securityId: r.security_id, symbol: r.symbol! }));
}

type Row = { user_id: string; security_id: string; symbol: string | null };
