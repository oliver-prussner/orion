import { and, desc, eq, isNull } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { plainDate, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import { listingKey, type FirstLook } from "@/core/research/first-looks";
import * as schema from "../schema";
import { auditLog, firstLooks } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** Postgres: the table, or a column of it, does not exist. */
const NOT_MIGRATED: readonly unknown[] = ["42P01", "42703"];

const same = (a: FirstLook, b: FirstLook) => listingKey(a) === listingKey(b) && a.lookedOn === b.lookedOn && a.verdict === b.verdict && a.price.equals(b.price) && (a.values?.base.toString() ?? "") === (b.values?.base.toString() ?? "");

/** Claude's first looks at companies (D-155). Rows are only added, or marked withdrawn when saved by mistake (D-174). Every query filters by `userId`. */
export function firstLooksRepository(db: Database, userId: string) {
  /** Newest first. Empty while this database has no such table or column: a screen can go live before migrations 0077 and 0080 are run on it. */
  const all = async (listing?: { exchangeCode: string; ticker: string }): Promise<FirstLook[]> => {
    try {
      const rows = await db
        .select()
        .from(firstLooks)
        .where(and(eq(firstLooks.userId, userId), isNull(firstLooks.withdrawnAt), ...(listing ? [eq(firstLooks.exchangeCode, listing.exchangeCode), eq(firstLooks.ticker, listing.ticker)] : [])))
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
      if (error instanceof Error && [error, error.cause].some((e) => NOT_MIGRATED.includes((e as { code?: unknown } | undefined)?.code))) return [];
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

    /** Marks one look as saved by mistake. Says how many fit instead when that is not one. */
    async withdraw(which: { exchangeCode: string; ticker: string; lookedOn: PlainDate; price: Decimal; base?: Decimal }, reason: string, now: Date, context: string): Promise<{ withdrawn: boolean; fitting: number }> {
      return db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(firstLooks)
          .where(and(eq(firstLooks.userId, userId), isNull(firstLooks.withdrawnAt), eq(firstLooks.exchangeCode, which.exchangeCode), eq(firstLooks.ticker, which.ticker), eq(firstLooks.lookedOn, which.lookedOn), eq(firstLooks.price, which.price.toString())))
          .for("update");
        const fitting = rows.filter((r) => which.base === undefined || (r.base !== null && toDecimal(r.base).equals(which.base)));
        const [row] = fitting;
        if (!row || fitting.length > 1) return { withdrawn: false, fitting: fitting.length };
        await tx.update(firstLooks).set({ withdrawnAt: now, withdrawnReason: reason }).where(and(eq(firstLooks.id, row.id), eq(firstLooks.userId, userId)));
        await tx.insert(auditLog).values({ userId, actor: "system", action: "update", entityType: "first_looks", entityId: row.id, before: { look: `${which.exchangeCode}:${which.ticker} ${row.lookedOn}`, price: row.price, base: row.base, verdict: row.verdict }, after: { withdrawn: true, reason }, context });
        return { withdrawn: true, fitting: 1 };
      });
    },
  };
}
