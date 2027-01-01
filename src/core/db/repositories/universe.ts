import { and, asc, eq, ilike, inArray, isNotNull, like, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { plainDate, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import type { PricedCompany } from "@/core/research/cheap-list";
import type { UniverseFigure } from "@/core/research/universe";
import { readableCompanyName } from "@/core/research/company-name";
import { matchRank } from "../match-rank";
import * as schema from "../schema";
import { providerResponses, universeCompanies, universeFigures } from "../schema";

/** SEC's list gives a third of its names in capitals; they are stored as received and read the way people write them. */
const readable = <T extends { name: string }>(row: T): T => ({ ...row, name: readableCompanyName(row.name) });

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

export interface FiledUniverseFigure extends NewUniverseFigure {
  /** Date SEC received the filing (YYYY-MM-DD). */
  readonly filedOn: string;
}

/**
 * When a figure became known: the day after its filing date when known (a
 * filing made on a day is counted from the next, to stay on the safe side),
 * otherwise when Orion read it.
 */
const knownFrom = sql`coalesce((${universeFigures.filedOn} + 1)::timestamp at time zone 'UTC', ${universeFigures.retrievedAt})`;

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
          .onConflictDoNothing({ target: [universeFigures.provider, universeFigures.cik, universeFigures.metric, universeFigures.concept, universeFigures.period, universeFigures.accession] })
          .returning({ id: universeFigures.id });
        written += result.length;
      }
      return written;
    },

    /**
     * Saves figures with their filing dates (SEC's quarterly data sets, #241).
     * A figure already stored from the frames API keeps its value and gains
     * its filing date; nothing else about a stored figure changes.
     */
    async saveFiledFigures(figures: readonly FiledUniverseFigure[], retrievedAt: Date): Promise<{ inserted: number; dated: number }> {
      let inserted = 0;
      let dated = 0;
      for (let i = 0; i < figures.length; i += BATCH) {
        const result = await db
          .insert(universeFigures)
          .values(figures.slice(i, i + BATCH).map((f) => ({ provider, ...f, currency: "USD", retrievedAt })))
          .onConflictDoUpdate({
            target: [universeFigures.provider, universeFigures.cik, universeFigures.metric, universeFigures.concept, universeFigures.period, universeFigures.accession],
            set: { filedOn: sql`excluded.filed_on`, updatedAt: sql`now()` },
            setWhere: sql`${universeFigures.filedOn} is null`,
          })
          .returning({ inserted: sql<boolean>`(xmax = 0)` });
        for (const r of result) {
          if (r.inserted) inserted += 1;
          else dated += 1;
        }
      }
      return { inserted, dated };
    },

    /** How many figures carry a filing date, and the latest such date (for the import log). */
    async filedSummary(): Promise<{ figures: number; latestFiledOn: string | null }> {
      const [row] = await db
        .select({ figures: sql<number>`count(*)::int`, latest: sql<string | null>`max(${universeFigures.filedOn})::text` })
        .from(universeFigures)
        .where(and(eq(universeFigures.provider, provider), sql`${universeFigures.filedOn} is not null`));
      return { figures: Number(row?.figures ?? 0), latestFiledOn: row?.latest ?? null };
    },

    /**
     * Figures for the given frame periods, the latest filing's figure for each
     * company, concept and period. `knownAt` reads what was known on that
     * date: by filing date where SEC's data sets gave one, else by when Orion
     * read the figure. "Latest" is by the same date. `only` keeps the answer
     * small: the whole market is about 200,000 rows.
     */
    async figures(periods: readonly string[], knownAt?: Date, only: { ciks?: readonly string[]; metrics?: readonly string[] } = {}): Promise<UniverseFigure[]> {
      if (periods.length === 0 || only.ciks?.length === 0 || only.metrics?.length === 0) return [];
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
            only.ciks ? inArray(universeFigures.cik, [...only.ciks]) : undefined,
            only.metrics ? inArray(universeFigures.metric, [...only.metrics]) : undefined,
            knownAt ? sql`${knownFrom} <= ${knownAt.toISOString()}` : undefined,
          ),
        )
        .orderBy(asc(universeFigures.cik), asc(universeFigures.concept), asc(universeFigures.period), sql`${knownFrom} desc`, sql`${universeFigures.accession} desc`);
      return rows.map((r) => ({ ...r, periodEnd: plainDate(r.periodEnd), value: toDecimal(r.value) }));
    },

    /**
     * Newest full-year revenue of some companies, in US dollars. A company can
     * report revenue under several concepts: the largest is used, so a share of
     * revenue worked out from it is never overstated.
     */
    async latestRevenue(ciks: readonly string[]): Promise<Map<string, { period: string; periodEnd: PlainDate; value: Decimal }>> {
      if (ciks.length === 0) return new Map();
      const rows = await db
        .selectDistinctOn([universeFigures.cik], { cik: universeFigures.cik, period: universeFigures.period, periodEnd: universeFigures.periodEnd, value: universeFigures.value })
        .from(universeFigures)
        .where(and(eq(universeFigures.provider, provider), eq(universeFigures.metric, "revenue"), eq(universeFigures.currency, "USD"), inArray(universeFigures.cik, [...ciks]), sql`${universeFigures.period} ~ '^CY[0-9]{4}$'`))
        .orderBy(asc(universeFigures.cik), sql`${universeFigures.periodEnd} desc`, sql`${universeFigures.value} desc`);
      return new Map(rows.map((r) => [r.cik, { period: r.period, periodEnd: plainDate(r.periodEnd), value: toDecimal(r.value) }]));
    },

    /** Listed companies whose ticker starts with, or whose name holds, `query`; an exact ticker first. */
    async searchListed(query: string, limit = 10): Promise<UniverseCompany[]> {
      const q = query.trim();
      if (q === "") return [];
      const escaped = q.replace(/[\\%_]/g, (c) => `\\${c}`);
      // SEC writes share classes with a dash (BRK-B), Orion with a dot.
      const ticker = q.replace(".", "-");
      const rows = await db
        .select({ cik: universeCompanies.cik, name: universeCompanies.name, ticker: universeCompanies.ticker, exchange: universeCompanies.exchange })
        .from(universeCompanies)
        .where(and(eq(universeCompanies.provider, provider), inArray(universeCompanies.exchange, ["Nasdaq", "NYSE"]), isNotNull(universeCompanies.ticker), or(ilike(universeCompanies.ticker, `${escaped.replace(".", "-")}%`), ilike(universeCompanies.name, `%${escaped}%`))))
        .orderBy(matchRank(universeCompanies.ticker, universeCompanies.name, ticker, escaped.replace(".", "-"), escaped), asc(universeCompanies.ticker))
        .limit(limit);
      return rows.map(readable);
    },

    /** The newest day a close is stored for, over all companies; null before the first. */
    async latestCloseDay(): Promise<PlainDate | null> {
      const [row] = await db.select({ day: sql<string | null>`max(${universeCompanies.closeOn})::text` }).from(universeCompanies).where(eq(universeCompanies.provider, provider));
      return row?.day ? plainDate(row.day) : null;
    },

    /** Stores closes by ticker, letters and digits only (BRKB); an older close never replaces a newer one. Returns how many companies got one. */
    async saveCloses(closes: ReadonlyMap<string, { close: string; on: string }>): Promise<number> {
      const rows = [...closes];
      let written = 0;
      for (let i = 0; i < rows.length; i += BATCH) {
        const values = sql.join(rows.slice(i, i + BATCH).map(([symbol, c]) => sql`(${symbol}, ${c.close}::numeric, ${c.on}::date)`), sql`, `);
        const result = await db
          .update(universeCompanies)
          .set({ close: sql`v.close`, closeOn: sql`v.close_on`, updatedAt: sql`now()` })
          .from(sql`(values ${values}) as v(symbol, close, close_on)`)
          .where(and(eq(universeCompanies.provider, provider), sql`regexp_replace(upper(${universeCompanies.ticker}), '[^A-Z0-9]', '', 'g') = v.symbol`, sql`(${universeCompanies.closeOn} is null or ${universeCompanies.closeOn} < v.close_on)`))
          .returning({ id: universeCompanies.id });
        written += result.length;
      }
      return written;
    },

    /** Every company on NASDAQ or NYSE with a stored close. */
    async priced(): Promise<PricedCompany[]> {
      const rows = await db
        .select({ cik: universeCompanies.cik, name: universeCompanies.name, ticker: universeCompanies.ticker, exchange: universeCompanies.exchange, close: universeCompanies.close, closeOn: universeCompanies.closeOn })
        .from(universeCompanies)
        .where(and(eq(universeCompanies.provider, provider), inArray(universeCompanies.exchange, ["Nasdaq", "NYSE"]), isNotNull(universeCompanies.ticker), isNotNull(universeCompanies.close), isNotNull(universeCompanies.closeOn)));
      return rows.map((r) => ({ cik: r.cik, name: readableCompanyName(r.name), ticker: r.ticker!, exchange: r.exchange!, close: toDecimal(r.close!), closeOn: plainDate(r.closeOn!) }));
    },

    /** The stored closes of companies on the given exchanges, as SEC names them, by ticker as Orion writes it (BRK.B). */
    async closesOf(tickers: readonly string[], exchanges: readonly string[] = ["Nasdaq", "NYSE"]): Promise<Map<string, { close: Decimal; on: PlainDate }>> {
      if (tickers.length === 0) return new Map();
      const rows = await db
        .select({ ticker: universeCompanies.ticker, close: universeCompanies.close, on: universeCompanies.closeOn })
        .from(universeCompanies)
        .where(and(eq(universeCompanies.provider, provider), inArray(universeCompanies.exchange, [...exchanges]), inArray(universeCompanies.ticker, tickers.map((t) => t.replaceAll(".", "-"))), isNotNull(universeCompanies.close), isNotNull(universeCompanies.closeOn)));
      return new Map(rows.map((r) => [r.ticker!.replaceAll("-", "."), { close: toDecimal(r.close!), on: plainDate(r.on!) }]));
    },

    /** Newest full-year diluted share count by ticker, as SEC writes it, of companies on NASDAQ or NYSE. */
    async latestDilutedShares(tickers: readonly string[]): Promise<Map<string, { periodEnd: PlainDate; value: Decimal }>> {
      if (tickers.length === 0) return new Map();
      const rows = await db
        .selectDistinctOn([universeCompanies.ticker], { ticker: universeCompanies.ticker, periodEnd: universeFigures.periodEnd, value: universeFigures.value })
        .from(universeFigures)
        .innerJoin(universeCompanies, and(eq(universeCompanies.provider, universeFigures.provider), eq(universeCompanies.cik, universeFigures.cik)))
        .where(
          and(
            eq(universeFigures.provider, provider),
            eq(universeFigures.metric, "diluted_shares"),
            inArray(universeCompanies.ticker, [...tickers]),
            inArray(universeCompanies.exchange, ["Nasdaq", "NYSE"]),
            sql`${universeFigures.period} ~ '^CY[0-9]{4}$'`,
          ),
        )
        .orderBy(asc(universeCompanies.ticker), sql`${universeFigures.periodEnd} desc`, sql`${universeFigures.filedOn} desc nulls last`);
      return new Map(rows.map((r) => [r.ticker!, { periodEnd: plainDate(r.periodEnd), value: toDecimal(r.value) }]));
    },

    /** Whether any company has a ticker and exchange yet (figures can arrive before SEC's ticker list). */
    async hasListings(): Promise<boolean> {
      const [row] = await db
        .select({ id: universeCompanies.id })
        .from(universeCompanies)
        .where(and(eq(universeCompanies.provider, provider), isNotNull(universeCompanies.ticker), isNotNull(universeCompanies.exchange)))
        .limit(1);
      return row !== undefined;
    },

    /**
     * The frames read from SEC's frames API so far, as raw-store keys (secFrameKey). Figures from the quarterly data
     * sets do not count: those hold one tag per filing and few older years, so a frame is still worth reading.
     */
    async framesRead(): Promise<Set<string>> {
      const rows = await db
        .selectDistinct({ key: providerResponses.requestKey })
        .from(providerResponses)
        .where(and(eq(providerResponses.provider, provider), like(providerResponses.requestKey, "frames/us-gaap/%")));
      return new Set(rows.map((r) => r.key));
    },

    async company(cik: string): Promise<UniverseCompany | null> {
      const [row] = await db
        .select({ cik: universeCompanies.cik, name: universeCompanies.name, ticker: universeCompanies.ticker, exchange: universeCompanies.exchange })
        .from(universeCompanies)
        .where(and(eq(universeCompanies.provider, provider), eq(universeCompanies.cik, cik)));
      return row ? readable(row) : null;
    },

    async companies(): Promise<UniverseCompany[]> {
      const rows = await db
        .select({ cik: universeCompanies.cik, name: universeCompanies.name, ticker: universeCompanies.ticker, exchange: universeCompanies.exchange })
        .from(universeCompanies)
        .where(eq(universeCompanies.provider, provider))
        .orderBy(asc(universeCompanies.name));
      return rows.map(readable);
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
