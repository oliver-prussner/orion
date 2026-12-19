import { and, asc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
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
        .orderBy(sql`upper(${securities.ticker}) = upper(${q}) desc`, asc(securities.ticker))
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
          .values({ exchangeId: id, ticker: input.ticker, name: input.name, type: input.type, currency: input.currency })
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
  };
}

export type SecurityMasterRepository = ReturnType<typeof securityMasterRepository>;
