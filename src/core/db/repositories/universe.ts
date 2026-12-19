import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { plainDate, toDecimal } from "@/core/finance";
import type { UniverseFigure } from "@/core/research/universe";
import * as schema from "../schema";
import { universeCompanies, universeFigures } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface UniverseCompany {
  readonly cik: string;
  readonly name: string;
  readonly ticker: string | null;
  readonly exchange: string | null;
}

export interface NewUniverseFigure {
  readonly cik: string;
  readonly metric: string;
  readonly concept: string;
  readonly period: string;
  readonly periodEnd: string;
  /** Exact decimal text. */
  readonly value: string;
  readonly accession: string;
}

const BATCH = 1000;

/**
 * The discovery universe (issue #203): SEC frames figures for every US filer.
 * Reference data shared by all users, written only by the sync-universe job.
 * Figures are insert-only; a figure from a new filing is a new row.
 */
export function universeRepository(db: Database, provider = "sec-edgar") {
  return {
    /** Adds or refreshes companies' names and listings; returns how many were written. */
    async saveCompanies(companies: readonly UniverseCompany[], retrievedAt: Date): Promise<number> {
      // One row per CIK: SEC lists a company once per ticker (share classes); keep the first.
      const byCik = new Map<string, UniverseCompany>();
      for (const c of companies) if (!byCik.has(c.cik)) byCik.set(c.cik, c);
      const rows = [...byCik.values()];
      let written = 0;
      for (let i = 0; i < rows.length; i += BATCH) {
        const result = await db
          .insert(universeCompanies)
          .values(rows.slice(i, i + BATCH).map((c) => ({ provider, cik: c.cik, name: c.name, ticker: c.ticker, exchange: c.exchange, retrievedAt })))
          .onConflictDoUpdate({
            target: [universeCompanies.provider, universeCompanies.cik],
            set: { name: sql`excluded.name`, ticker: sql`excluded.ticker`, exchange: sql`excluded.exchange`, retrievedAt: sql`excluded.retrieved_at`, updatedAt: sql`now()` },
          })
          .returning({ id: universeCompanies.id });
        written += result.length;
      }
      return written;
    },

    /** Adds a company known only from a frame (no listing), keeping any listing already stored. */
    async ensureCompanies(companies: readonly { cik: string; name: string }[], retrievedAt: Date): Promise<void> {
      const byCik = new Map(companies.map((c) => [c.cik, c]));
      const rows = [...byCik.values()];
      for (let i = 0; i < rows.length; i += BATCH) {
        await db
          .insert(universeCompanies)
          .values(rows.slice(i, i + BATCH).map((c) => ({ provider, cik: c.cik, name: c.name, retrievedAt })))
          .onConflictDoNothing({ target: [universeCompanies.provider, universeCompanies.cik] });
      }
    },

    /** Inserts figures not stored yet; returns how many were new. */
    async saveFigures(figures: readonly NewUniverseFigure[], retrievedAt: Date): Promise<number> {
      let written = 0;
      for (let i = 0; i < figures.length; i += BATCH) {
        const result = await db
          .insert(universeFigures)
          .values(figures.slice(i, i + BATCH).map((f) => ({ provider, ...f, currency: "USD", retrievedAt })))
          .onConflictDoNothing({ target: [universeFigures.provider, universeFigures.cik, universeFigures.metric, universeFigures.period, universeFigures.accession] })
          .returning({ id: universeFigures.id });
        written += result.length;
      }
      return written;
    },

    /**
     * Figures for the given frame periods, the latest filing's figure for each
     * company, concept and period. `knownAt` reads what Orion knew on that date.
     */
    async figures(periods: readonly string[], knownAt?: Date): Promise<UniverseFigure[]> {
      if (periods.length === 0) return [];
      const rows = await db
        .selectDistinctOn([universeFigures.cik, universeFigures.concept, universeFigures.period], {
          cik: universeFigures.cik,
          metric: universeFigures.metric,
          concept: universeFigures.concept,
          period: universeFigures.period,
          periodEnd: universeFigures.periodEnd,
          value: universeFigures.value,
        })
        .from(universeFigures)
        .where(
          and(
            eq(universeFigures.provider, provider),
            inArray(universeFigures.period, [...periods]),
            knownAt ? sql`${universeFigures.retrievedAt} <= ${knownAt.toISOString()}` : undefined,
          ),
        )
        .orderBy(asc(universeFigures.cik), asc(universeFigures.concept), asc(universeFigures.period), sql`${universeFigures.retrievedAt} desc`, sql`${universeFigures.accession} desc`);
      return rows.map((r) => ({ ...r, periodEnd: plainDate(r.periodEnd), value: toDecimal(r.value) }));
    },

    async company(cik: string): Promise<UniverseCompany | null> {
      const [row] = await db
        .select({ cik: universeCompanies.cik, name: universeCompanies.name, ticker: universeCompanies.ticker, exchange: universeCompanies.exchange })
        .from(universeCompanies)
        .where(and(eq(universeCompanies.provider, provider), eq(universeCompanies.cik, cik)));
      return row ?? null;
    },

    async companies(): Promise<UniverseCompany[]> {
      return db
        .select({ cik: universeCompanies.cik, name: universeCompanies.name, ticker: universeCompanies.ticker, exchange: universeCompanies.exchange })
        .from(universeCompanies)
        .where(eq(universeCompanies.provider, provider))
        .orderBy(asc(universeCompanies.name));
    },

    /** When the universe was last refreshed, or null if never. */
    async lastRetrievedAt(): Promise<Date | null> {
      const [row] = await db
        .select({ at: sql<string | Date | null>`max(${universeFigures.retrievedAt})` })
        .from(universeFigures)
        .where(eq(universeFigures.provider, provider));
      return row?.at ? new Date(row.at) : null;
    },
  };
}

export type UniverseRepository = ReturnType<typeof universeRepository>;
