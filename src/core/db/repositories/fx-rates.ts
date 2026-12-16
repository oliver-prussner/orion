import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { CurrencyCode, PlainDate } from "@/core/finance";
import type { FxQuote, Licence, ProviderId } from "@/core/marketdata/types";
import * as schema from "../schema";
import { fxRatesDaily } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * Daily FX rates, one row per pair, date and provider. Reference data shared by
 * all users, written only by server jobs. Rates are stored as text-exact numerics.
 */
/** One stored daily exchange rate: 1 `base` = `rate` `quote` (rate as stored text). */
export interface StoredFxRate {
  base: string;
  quote: string;
  date: string;
  rate: string;
  provider: string;
}

export function fxRatesRepository(db: Database) {
  return {
    /** Inserts new rates and corrects changed ones; returns how many rows were written. */
    async upsert(quotes: readonly FxQuote[], source: { provider: ProviderId; licence: Licence; retrievedAt: Date }): Promise<number> {
      if (quotes.length === 0) return 0;
      const rows = await db
        .insert(fxRatesDaily)
        .values(
          quotes.map((q) => ({
            base: q.base,
            quote: q.quote,
            date: q.date,
            rate: q.rate.toString(),
            provider: source.provider,
            licence: source.licence,
            retrievedAt: source.retrievedAt,
          })),
        )
        .onConflictDoUpdate({
          target: [fxRatesDaily.base, fxRatesDaily.quote, fxRatesDaily.date, fxRatesDaily.provider],
          set: { rate: sql`excluded.rate`, licence: sql`excluded.licence`, retrievedAt: sql`excluded.retrieved_at` },
          // Leave unchanged rows alone so updated_at shows real corrections only.
          setWhere: sql`${fxRatesDaily.rate} is distinct from excluded.rate or ${fxRatesDaily.licence} is distinct from excluded.licence`,
        })
        .returning({ id: fxRatesDaily.id });
      return rows.length;
    },

    /**
     * The latest rate on or before `onOrBefore` for every stored pair that
     * involves `currency`. Where providers disagree, the most recently retrieved wins.
     */
    async latestRates(currency: CurrencyCode, onOrBefore: PlainDate): Promise<StoredFxRate[]> {
      const rows = await db
        .selectDistinctOn([fxRatesDaily.base, fxRatesDaily.quote], {
          base: fxRatesDaily.base,
          quote: fxRatesDaily.quote,
          date: fxRatesDaily.date,
          rate: fxRatesDaily.rate,
          provider: fxRatesDaily.provider,
        })
        .from(fxRatesDaily)
        .where(lte(fxRatesDaily.date, onOrBefore))
        .orderBy(fxRatesDaily.base, fxRatesDaily.quote, desc(fxRatesDaily.date), desc(fxRatesDaily.retrievedAt));
      return rows.filter((r) => r.base === currency || r.quote === currency);
    },

    async latestDate(base: CurrencyCode, quote: CurrencyCode, provider: ProviderId): Promise<PlainDate | null> {
      const [row] = await db
        .select({ date: fxRatesDaily.date })
        .from(fxRatesDaily)
        .where(and(eq(fxRatesDaily.base, base), eq(fxRatesDaily.quote, quote), eq(fxRatesDaily.provider, provider)))
        .orderBy(desc(fxRatesDaily.date))
        .limit(1);
      return (row?.date as PlainDate | undefined) ?? null;
    },

    /**
     * Rates from `base` to each quote from 31 days before `from` up to `to`
     * (oldest first), so the first days can carry an earlier rate forward. Where
     * two providers have the same day, the most recently retrieved wins.
     */
    async ratesBetween(base: CurrencyCode, quotes: readonly CurrencyCode[], from: PlainDate, to: PlainDate): Promise<{ quote: CurrencyCode; date: PlainDate; rate: string }[]> {
      if (quotes.length === 0) return [];
      const lookbackFrom = sql`(${from}::date - 31)`;
      const rows = await db
        .selectDistinctOn([fxRatesDaily.quote, fxRatesDaily.date], { quote: fxRatesDaily.quote, date: fxRatesDaily.date, rate: fxRatesDaily.rate })
        .from(fxRatesDaily)
        .where(and(eq(fxRatesDaily.base, base), inArray(fxRatesDaily.quote, [...quotes]), gte(fxRatesDaily.date, lookbackFrom), lte(fxRatesDaily.date, to)))
        .orderBy(asc(fxRatesDaily.quote), asc(fxRatesDaily.date), desc(fxRatesDaily.retrievedAt));
      return rows.map((r) => ({ quote: r.quote as CurrencyCode, date: r.date as PlainDate, rate: r.rate }));
    },
  };
}

export type FxRatesRepository = ReturnType<typeof fxRatesRepository>;
