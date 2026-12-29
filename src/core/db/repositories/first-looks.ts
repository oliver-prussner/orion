import { and, desc, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { plainDate, toDecimal } from "@/core/finance";
import { listingKey, type FirstLook } from "@/core/research/first-looks";
import * as schema from "../schema";
import { auditLog, firstLooks } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** Postgres: the table does not exist. */
const UNDEFINED_TABLE = "42P01";

const same = (a: FirstLook, b: FirstLook) => listingKey(a) === listingKey(b) && a.lookedOn === b.lookedOn && a.verdict === b.verdict && a.price.equals(b.price) && (a.values?.base.toString() ?? "") === (b.values?.base.toString() ?? "");

/** Claude's first looks at companies (D-155). Rows are only ever added. Every query filters by `userId`. */
export function firstLooksRepository(db: Database, userId: string) {
  /** Newest first. Empty while this database has no such table: a screen can go live before migration 0077 is run on it. */
  const all = async (listing?: { exchangeCode: string; ticker: string }): Promise<FirstLook[]> => {
    try {
      const rows = await db
        .select()
        .from(firstLooks)
        .where(and(eq(firstLooks.userId, userId), ...(listing ? [eq(firstLooks.exchangeCode, listing.exchangeCode), eq(firstLooks.ticker, listing.ticker)] : [])))
        .orderBy(desc(firstLooks.lookedOn), desc(firstLooks.createdAt), desc(firstLooks.id));
      return rows.map((r) => ({
        exchangeCode: r.exchangeCode,
        ticker: r.ticker,
        companyName: r.companyName,
        lookedOn: plainDate(r.lookedOn),
        currency: r.currency,
        price: toDecimal(r.price),
        priceDate: plainDate(r.priceDate),
        values: r.bear !== null && r.base !== null && r.bull !== null ? { bear: toDecimal(r.bear), base: toDecimal(r.base), bull: toDecimal(r.bull) } : null,
        verdict: r.verdict,
        reason: r.reason,
        lookAgainBelow: r.lookAgainBelow === null ? null : toDecimal(r.lookAgainBelow),
        lookAgainWhen: r.lookAgainWhen,
      }));
    } catch (error) {
      if (error instanceof Error && [error, error.cause].some((e) => (e as { code?: unknown } | undefined)?.code === UNDEFINED_TABLE)) return [];
      throw error;
    }
  };

  return {
    all,

    /** Adds looks, passing over any already recorded (same company, day, price, middle value and verdict). */
    async add(looks: readonly FirstLook[], context: string): Promise<{ added: number; known: number }> {
      const held = await all();
      const fresh: FirstLook[] = [];
      for (const l of looks) if (![...held, ...fresh].some((h) => same(h, l))) fresh.push(l);
      if (fresh.length > 0) {
        const now = Date.now();
        await db.transaction(async (tx) => {
          await tx.insert(firstLooks).values(
            fresh.map((l, i) => ({
              userId,
              exchangeCode: l.exchangeCode,
              ticker: l.ticker,
              companyName: l.companyName,
              lookedOn: l.lookedOn,
              currency: l.currency,
              price: l.price.toString(),
              priceDate: l.priceDate,
              bear: l.values?.bear.toString() ?? null,
              base: l.values?.base.toString() ?? null,
              bull: l.values?.bull.toString() ?? null,
              verdict: l.verdict,
              reason: l.reason,
              lookAgainBelow: l.lookAgainBelow?.toString() ?? null,
              lookAgainWhen: l.lookAgainWhen,
              // Keeps the order they were given in.
              createdAt: new Date(now + i),
            })),
          );
          await tx.insert(auditLog).values({ userId, actor: "system", action: "create", entityType: "first_looks", after: { companies: fresh.map((l) => `${listingKey(l)} ${l.verdict}`) }, context });
        });
      }
      return { added: fresh.length, known: looks.length - fresh.length };
    },
  };
}
