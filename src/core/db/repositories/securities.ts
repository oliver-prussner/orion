import { and, asc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { readableCompanyName } from "@/core/research/company-name";
import { matchRank } from "../match-rank";
import * as schema from "../schema";
import { auditLog, exchanges, securities } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
export type SecurityRow = typeof securities.$inferSelect;
export type NewSecurity = {
  exchangeCode: string;
  ticker: string;
  name: string;
  type: SecurityRow["type"];
  currency: string;
};

/**
 * The shared security master (one row per listing, not per user). Server code
 * only: signed-in users can read it, and only the server connection writes it.
 */
export function securityMasterRepository(db: Database) {
  async function exchangeId(code: string): Promise<string> {
    const [row] = await db.select({ id: exchanges.id }).from(exchanges).where(eq(exchanges.code, code));
    if (!row) throw new Error(`Exchange ${code} is not in the database`);
    return row.id;
  }

  return {
    /**
     * Active listings whose ticker starts with, or whose name contains, `query`
     * (case-insensitive), exact ticker matches first. At most `limit` rows.
     */
    async search(query: string, limit = 10): Promise<(SecurityRow & { exchangeCode: string })[]> {
      const q = query.trim();
      if (q.length === 0) return [];
      const escaped = q.replace(/[\\%_]/g, (c) => `\\${c}`);
      const rows = await db
        .select({ security: securities, exchangeCode: exchanges.code })
        .from(securities)
        .innerJoin(exchanges, eq(securities.exchangeId, exchanges.id))
        .where(and(eq(securities.status, "active"), or(ilike(securities.ticker, `${escaped}%`), ilike(securities.name, `%${escaped}%`))))
        .orderBy(matchRank(securities.ticker, securities.name, q, escaped, escaped), asc(securities.ticker))
        .limit(limit);
      return rows.map((r) => ({ ...r.security, exchangeCode: r.exchangeCode }));
    },

    /** Active listings on one exchange for the given tickers, keyed by ticker. */
    async findActive(exchangeCode: string, tickers: readonly string[]): Promise<Map<string, SecurityRow>> {
      if (tickers.length === 0) return new Map();
      const rows = await db
        .select({ security: securities })
        .from(securities)
        .innerJoin(exchanges, eq(securities.exchangeId, exchanges.id))
        .where(and(eq(exchanges.code, exchangeCode), eq(securities.status, "active"), inArray(securities.ticker, [...tickers])));
      return new Map(rows.map((r) => [r.security.ticker, r.security]));
    },

    /** Securities by id, keyed by id. */
    async findByIds(ids: readonly string[]): Promise<Map<string, SecurityRow>> {
      if (ids.length === 0) return new Map();
      const rows = await db.select().from(securities).where(inArray(securities.id, [...ids]));
      return new Map(rows.map((r) => [r.id, r]));
    },

    /** Securities by id with their exchange code, keyed by id. */
    async findByIdsWithExchange(ids: readonly string[]): Promise<Map<string, SecurityRow & { exchangeCode: string }>> {
      if (ids.length === 0) return new Map();
      const rows = await db
        .select({ security: securities, exchangeCode: exchanges.code })
        .from(securities)
        .innerJoin(exchanges, eq(securities.exchangeId, exchanges.id))
        .where(inArray(securities.id, [...ids]));
      return new Map(rows.map((r) => [r.security.id, { ...r.security, exchangeCode: r.exchangeCode }]));
    },

    /**
     * Active listings with their exchange code, by ticker (the discovery universe).
     * The cap is a guard against a runaway master, set well above every ASX
     * listing plus the US companies Orion tracks; ids are later passed to
     * `inArray`, so keep it under Postgres's 65,535 parameter limit.
     */
    async listActive(limit = 20_000): Promise<(SecurityRow & { exchangeCode: string })[]> {
      const rows = await db
        .select({ security: securities, exchangeCode: exchanges.code })
        .from(securities)
        .innerJoin(exchanges, eq(securities.exchangeId, exchanges.id))
        .where(eq(securities.status, "active"))
        .orderBy(asc(securities.ticker), asc(exchanges.code))
        .limit(limit);
      return rows.map((r) => ({ ...r.security, exchangeCode: r.exchangeCode }));
    },

    /**
     * Adds the listings of an exchange-wide list (for example ASX's listed
     * companies) that the master does not hold yet, as active stocks. Existing
     * listings are left as they are, names included. Reference data written by
     * a job, so not audited per user. Returns the ids of every listing in the
     * list, keyed by ticker.
     */
    async addListings(exchangeCode: string, currency: string, items: readonly { ticker: string; name: string }[]): Promise<{ added: number; ids: Map<string, string> }> {
      const exchange = await exchangeId(exchangeCode);
      let added = 0;
      const ids = new Map<string, string>();
      for (let i = 0; i < items.length; i += 500) {
        const chunk = items.slice(i, i + 500);
        const inserted = await db
          .insert(securities)
          .values(chunk.map((c) => ({ exchangeId: exchange, ticker: c.ticker, name: readableCompanyName(c.name), type: "stock" as const, currency })))
          .onConflictDoNothing({ target: [securities.exchangeId, securities.ticker], where: sql`status = 'active'` })
          .returning({ id: securities.id });
        added += inserted.length;
        const rows = await db
          .select({ id: securities.id, ticker: securities.ticker })
          .from(securities)
          .where(and(eq(securities.exchangeId, exchange), eq(securities.status, "active"), inArray(securities.ticker, chunk.map((c) => c.ticker))));
        for (const r of rows) ids.set(r.ticker, r.id);
      }
      return { added, ids };
    },

    /**
     * Rewrites stored names that are all capitals the way people write them.
     * Only capitals change, so it is reference data tidied by a job, not
     * audited per user. Returns how many changed.
     */
    async tidyNames(): Promise<number> {
      const shouting = await db
        .select({ id: securities.id, name: securities.name })
        .from(securities)
        .where(sql`${securities.name} = upper(${securities.name}) and ${securities.name} ~ '[A-Z]{2}'`);
      const changed = shouting.flatMap((s) => {
        const name = readableCompanyName(s.name);
        return name === s.name ? [] : [{ id: s.id, name }];
      });
      for (let i = 0; i < changed.length; i += 1000) {
        const part = JSON.stringify(changed.slice(i, i + 1000));
        await db.execute(sql`update ${securities} set name = tidy.name from jsonb_to_recordset(${part}::jsonb) as tidy(id uuid, name text) where ${securities.id} = tidy.id`);
      }
      return changed.length;
    },

    /**
     * Returns the active listing, creating it when it does not exist yet. The
     * creation is audited with the user whose import caused it.
     */
    async ensure(input: NewSecurity, causedByUserId: string, context: string): Promise<SecurityRow> {
      const id = await exchangeId(input.exchangeCode);
      return db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(securities)
          .where(and(eq(securities.exchangeId, id), eq(securities.ticker, input.ticker), eq(securities.status, "active")));
        if (existing) return existing;
        const [row] = await tx
          .insert(securities)
          .values({ exchangeId: id, ticker: input.ticker, name: readableCompanyName(input.name), type: input.type, currency: input.currency })
          .returning();
        await tx.insert(auditLog).values({
          userId: causedByUserId,
          actor: "system",
          action: "create",
          entityType: "securities",
          entityId: row!.id,
          after: JSON.parse(JSON.stringify(row)) as Record<string, unknown>,
          context,
        });
        return row!;
      });
    },

    /**
     * Records that a security became another after a rename, ticker change,
     * takeover or merger (issue #257), delisting it on that date if it is still
     * active. Audited with the user whose action caused it. Refuses a link that
     * would make a loop.
     */
    async recordSuccessor(securityId: string, successorId: string, on: string, causedByUserId: string, context: string): Promise<void> {
      if (securityId === successorId) throw new RangeError("a security cannot succeed itself");
      await db.transaction(async (tx) => {
        const chain = await successorChain(tx, successorId);
        if (chain.includes(securityId)) throw new RangeError("that successor link would make a loop");
        const [before] = await tx.select().from(securities).where(eq(securities.id, securityId)).for("update");
        if (!before) throw new Error(`security ${securityId} not found`);
        if (before.successorId === successorId) return;
        const [after] = await tx
          .update(securities)
          .set({ successorId, ...(before.status === "active" ? { status: "delisted" as const, delistedOn: on } : {}) })
          .where(eq(securities.id, securityId))
          .returning();
        await tx.insert(auditLog).values({
          userId: causedByUserId,
          actor: "system",
          action: "update",
          entityType: "securities",
          entityId: securityId,
          before: { successorId: before.successorId, status: before.status, delistedOn: before.delistedOn },
          after: { successorId: after!.successorId, status: after!.status, delistedOn: after!.delistedOn },
          context,
        });
      });
    },

    /** The listing a security is now, following successor links; itself when it has none. */
    async currentListing(securityId: string): Promise<string> {
      const chain = await successorChain(db, securityId);
      return chain[chain.length - 1] ?? securityId;
    },
  };
}

/** The security and every successor after it, in order (at most 50 steps). */
async function successorChain(db: Database, securityId: string): Promise<string[]> {
  const result = await db.execute(sql`
    with recursive chain(id, successor_id, depth) as (
      select id, successor_id, 0 from securities where id = ${securityId}
      union all
      select s.id, s.successor_id, c.depth + 1 from securities s join chain c on s.id = c.successor_id where c.depth < 50
    )
    select id from chain order by depth`);
  const rows = Array.isArray(result) ? (result as { id: string }[]) : ((result as { rows: { id: string }[] }).rows ?? []);
  return rows.map((r) => r.id);
}

export type SecurityMasterRepository = ReturnType<typeof securityMasterRepository>;
