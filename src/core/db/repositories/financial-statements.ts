import { and, asc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { currency, plainDate, toDecimal, type PeriodLength, type PlainDate } from "@/core/finance";
import type { FinancialStatement, Licence, ProviderId, StatementType } from "@/core/marketdata/types";
import * as schema from "../schema";
import { financialLineItems, financialReports, securityIdentifiers } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface StatementSyncTarget {
  readonly securityId: string;
  readonly ticker: string;
  readonly exchangeCode: string;
  readonly held: boolean;
  /** The provider's current symbol for the security, if Orion knows it. */
  readonly symbol: string | null;
  /**
   * When statements were last stored from this provider, or its raw response
   * for the security last fetched (which also counts a response with no
   * statements in it); null when neither.
   */
  readonly lastRetrievedAt: Date | null;
  /** End of the latest annual period stored from this provider. */
  readonly latestAnnualPeriodEnd: PlainDate | null;
  /** End of the latest single quarter stored from this provider; absent or null when it has none. */
  readonly latestQuarterEnd?: PlainDate | null;
}

interface SyncTargetRow {
  security_id: string;
  ticker: string;
  exchange_code: string;
  held: boolean;
  symbol: string | null;
  last_retrieved_at: string | Date | null;
  latest_annual_period_end: string | null;
  latest_quarter_end: string | null;
}

export interface StoredFinancialStatement extends FinancialStatement {
  readonly id: string;
  readonly securityId: string;
  readonly provider: ProviderId;
  readonly licence: Licence;
  readonly retrievedAt: Date;
  /** When Orion first held these figures. */
  readonly knownAt: Date;
}

/**
 * Writes statements inside a caller's transaction (the repository's upsert, or
 * an import that also audits). Point-in-time (ARCHITECTURE §12.7): a period
 * that is new gets a report row; the same figures again only move
 * `retrieved_at`; different figures (a restatement) become a new row that
 * supersedes the current one, which keeps its lines and gets `superseded_at`.
 */
export async function writeStatements(
  tx: Database,
  securityId: string,
  statements: readonly FinancialStatement[],
  source: { provider: ProviderId; licence: Licence; retrievedAt: Date },
): Promise<number> {
  for (const s of statements) {
    const values = {
      fiscalPeriod: s.fiscalPeriod,
      periodStart: s.periodStart,
      periodEnd: s.periodEnd,
      periodLength: s.periodLength,
      accountingStandard: s.accountingStandard,
      currency: s.currency,
      unit: s.unit.toString(),
      licence: source.licence,
      retrievedAt: source.retrievedAt,
    };
    const [current] = await tx
      .select()
      .from(financialReports)
      .where(
        and(
          eq(financialReports.securityId, securityId),
          eq(financialReports.statementType, s.type),
          eq(financialReports.periodLength, s.periodLength),
          eq(financialReports.periodEnd, s.periodEnd),
          eq(financialReports.provider, source.provider),
          isNull(financialReports.supersededAt),
        ),
      )
      .for("update");

    if (current) {
      const lines = await tx.select().from(financialLineItems).where(eq(financialLineItems.reportId, current.id)).orderBy(asc(financialLineItems.position));
      if (sameFigures(current, lines, s)) {
        await tx.update(financialReports).set({ retrievedAt: source.retrievedAt, licence: source.licence, updatedAt: new Date() }).where(eq(financialReports.id, current.id));
        continue;
      }
    }

    const knownAt = current && source.retrievedAt < current.knownAt ? current.knownAt : source.retrievedAt;
    if (current) await tx.update(financialReports).set({ supersededAt: knownAt, updatedAt: new Date() }).where(eq(financialReports.id, current.id));
    const [report] = await tx
      .insert(financialReports)
      .values({ securityId, statementType: s.type, provider: source.provider, ...values, knownAt, supersedesId: current?.id ?? null })
      .returning({ id: financialReports.id });
    if (s.lineItems.length > 0) {
      await tx.insert(financialLineItems).values(
        s.lineItems.map((li, position) => ({ reportId: report!.id, code: li.code, label: li.label, value: li.value.toString(), position })),
      );
    }
  }
  return statements.length;
}

/** True when a stored report and its lines say exactly what `s` says. */
function sameFigures(
  report: typeof financialReports.$inferSelect,
  lines: readonly (typeof financialLineItems.$inferSelect)[],
  s: FinancialStatement,
): boolean {
  if (
    report.fiscalPeriod !== s.fiscalPeriod ||
    report.periodStart !== s.periodStart ||
    report.accountingStandard !== s.accountingStandard ||
    report.currency !== s.currency ||
    !toDecimal(report.unit).equals(s.unit) ||
    lines.length !== s.lineItems.length
  ) {
    return false;
  }
  return s.lineItems.every((li, i) => {
    const stored = lines[i]!;
    return stored.code === li.code && stored.label === li.label && toDecimal(stored.value).equals(li.value);
  });
}

/** Which stored statements to read; the current version of each unless `asOf` is given. */
interface StatementFilter {
  readonly periodLength?: PeriodLength;
  readonly provider?: ProviderId;
  readonly asOf?: Date;
}

/**
 * Financial statements as reported (roadmap B6, issue #38). Reference data
 * shared by all users, written only by server jobs. A restatement is a new
 * version of the period; readers get the current figures, or with `asOf` the
 * figures Orion held at that moment (point-in-time, review T5).
 */
export function financialStatementsRepository(db: Database) {
  const repo = {
    /** Stores each statement for `securityId`; returns how many statements were written. */
    async upsert(
      securityId: string,
      statements: readonly FinancialStatement[],
      source: { provider: ProviderId; licence: Licence; retrievedAt: Date },
    ): Promise<number> {
      if (statements.length === 0) return 0;
      return db.transaction((tx) => writeStatements(tx, securityId, statements, source));
    },

    /** Securities with at least one stored annual statement. */
    async securitiesWithAnnualStatements(): Promise<string[]> {
      const rows = await db
        .selectDistinct({ securityId: financialReports.securityId })
        .from(financialReports)
        .where(and(eq(financialReports.periodLength, "annual"), isNull(financialReports.supersededAt)));
      return rows.map((r) => r.securityId);
    },

    /** The latest annual period end stored for each security (its financial year end), for the catalyst calendar. */
    async latestAnnualPeriodEnds(securityIds: readonly string[]): Promise<Map<string, PlainDate>> {
      if (securityIds.length === 0) return new Map();
      const rows = await db
        .select({ securityId: financialReports.securityId, periodEnd: sql<string>`max(${financialReports.periodEnd})` })
        .from(financialReports)
        .where(and(inArray(financialReports.securityId, [...securityIds]), eq(financialReports.periodLength, "annual"), isNull(financialReports.supersededAt)))
        .groupBy(financialReports.securityId);
      return new Map(rows.map((r) => [r.securityId, plainDate(String(r.periodEnd).slice(0, 10))]));
    },

    /**
     * For each security with current annual statements: who provided them, how
     * many financial years are stored and the latest year end. Securities with
     * none are left out.
     */
    async annualCoverage(securityIds: readonly string[]): Promise<Map<string, { providers: string[]; years: number; latest: PlainDate }>> {
      if (securityIds.length === 0) return new Map();
      const rows = await db
        .select({
          securityId: financialReports.securityId,
          providers: sql<string[]>`array_agg(distinct ${financialReports.provider})`,
          years: sql<number>`count(distinct ${financialReports.periodEnd})::int`,
          latest: sql<string>`max(${financialReports.periodEnd})`,
        })
        .from(financialReports)
        .where(and(inArray(financialReports.securityId, [...securityIds]), eq(financialReports.periodLength, "annual"), isNull(financialReports.supersededAt)))
        .groupBy(financialReports.securityId);
      return new Map(
        rows.map((r) => [r.securityId, { providers: [...r.providers].sort(), years: Number(r.years), latest: plainDate(String(r.latest).slice(0, 10)) }]),
      );
    },

    /** The current version of every stored statement for a security (or the version held at `asOf`), oldest period first. */
    async listForSecurity(securityId: string, options: StatementFilter = {}): Promise<StoredFinancialStatement[]> {
      return (await repo.listForSecurities([securityId], options)).get(securityId) ?? [];
    },

    /** The same for several securities in one read. A security with none is absent. */
    async listForSecurities(securityIds: readonly string[], options: StatementFilter = {}): Promise<Map<string, StoredFinancialStatement[]>> {
      const out = new Map<string, StoredFinancialStatement[]>();
      if (securityIds.length === 0) return out;
      const conditions = [inArray(financialReports.securityId, [...securityIds])];
      if (options.asOf) {
        conditions.push(lte(financialReports.knownAt, options.asOf));
        conditions.push(or(isNull(financialReports.supersededAt), gt(financialReports.supersededAt, options.asOf))!);
      } else {
        conditions.push(isNull(financialReports.supersededAt));
      }
      if (options.periodLength) conditions.push(eq(financialReports.periodLength, options.periodLength));
      if (options.provider) conditions.push(eq(financialReports.provider, options.provider));
      const reports = await db
        .select()
        .from(financialReports)
        .where(and(...conditions))
        .orderBy(asc(financialReports.periodEnd), asc(financialReports.statementType));
      if (reports.length === 0) return out;
      const lines = await db
        .select()
        .from(financialLineItems)
        .where(inArray(financialLineItems.reportId, reports.map((r) => r.id)))
        .orderBy(asc(financialLineItems.position));
      const byReport = new Map<string, (typeof lines)[number][]>();
      for (const line of lines) {
        const kept = byReport.get(line.reportId);
        if (kept) kept.push(line);
        else byReport.set(line.reportId, [line]);
      }
      const statements = reports.map((r) => ({
        id: r.id,
        securityId: r.securityId,
        type: r.statementType as StatementType,
        fiscalPeriod: r.fiscalPeriod,
        periodStart: plainDate(r.periodStart),
        periodEnd: plainDate(r.periodEnd),
        periodLength: r.periodLength,
        accountingStandard: r.accountingStandard,
        currency: currency(r.currency),
        unit: toDecimal(r.unit),
        provider: r.provider,
        licence: r.licence,
        retrievedAt: r.retrievedAt,
        knownAt: r.knownAt,
        lineItems: (byReport.get(r.id) ?? []).map((l) => ({ code: l.code, label: l.label, value: toDecimal(l.value) })),
      }));
      for (const s of statements) out.set(s.securityId, [...(out.get(s.securityId) ?? []), s]);
      return out;
    },

    /**
     * Securities whose statements Orion needs from `provider` on `exchanges`:
     * held, watched, researched, valued, compared or chosen as a peer by any
     * user. Held first, then those longest without statements. With
     * `rawRequestKeyPrefix`, the raw response stored under prefix + symbol also
     * counts as the last fetch.
     */
    async syncTargets(
      provider: ProviderId,
      exchanges: readonly string[],
      options: {
        rawRequestKeyPrefix?: string;
        /** Only securities this user follows: a personal-use source spends its holder's credits on their companies only (D-053). */
        userId?: string;
        /**
         * Also companies in the idea pipeline that were not dropped, so a company Orion found has its accounts before
         * anyone researches it. For free sources only: there can be many ideas, and paid credits go to followed companies.
         */
        includeIdeas?: boolean;
      } = {},
    ): Promise<StatementSyncTarget[]> {
      if (exchanges.length === 0) return [];
      const codes = sql.join(exchanges.map((c) => sql`${c}`), sql`, `);
      const owner = options.userId ?? null;
      const mine = sql`(${owner}::uuid is null or user_id = ${owner}::uuid)`;
      const result = await db.execute(sql`
        with used as (
          select security_id, true as held from transactions where security_id is not null and ${mine}
          union all select related_security_id, true from transactions where related_security_id is not null and ${mine}
          union all select security_id, false from watchlist_items where ${mine}
          union all select security_id, false from research_reports where ${mine}
          union all select security_id, false from valuation_versions where ${mine}
          union all select security_id, false from comparison_set_members where ${mine}
          union all select security_id, false from peer_sets where ${mine}
          union all select security_id, false from peer_set_members where ${mine}
          ${
            options.includeIdeas
              ? sql`union all select security_id, false from (
            select distinct on (user_id, security_id) security_id, stage from idea_steps where ${mine}
            order by user_id, security_id, created_at desc) latest_step where stage <> 'dropped'`
              : sql``
          }
        ), wanted as (
          select security_id, bool_or(held) as held from used group by security_id
        )
        , targets as (
          select s.id as security_id, s.ticker, e.code as exchange_code, w.held,
            (select si.symbol from security_identifiers si
              where si.security_id = s.id and si.provider = ${provider} and si.valid_to is null
              order by si.valid_from desc limit 1) as symbol,
            (select max(r.retrieved_at) from financial_reports r where r.security_id = s.id and r.provider = ${provider}) as stored_at,
            (select max(r.period_end)::text from financial_reports r
              where r.security_id = s.id and r.provider = ${provider} and r.period_length = 'annual') as latest_annual_period_end,
            (select max(r.period_end)::text from financial_reports r
              where r.security_id = s.id and r.provider = ${provider} and r.period_length = 'quarter') as latest_quarter_end
          from wanted w
          join securities s on s.id = w.security_id
          join exchanges e on e.id = s.exchange_id
          where s.status = 'active' and e.code in (${codes})
        )
        select t.security_id, t.ticker, t.exchange_code, t.held, t.symbol, t.latest_annual_period_end, t.latest_quarter_end,
          greatest(t.stored_at, (
            select max(pr.retrieved_at) from provider_responses pr
            where ${options.rawRequestKeyPrefix ?? null}::text is not null and pr.provider = ${provider}
              and pr.request_key = ${options.rawRequestKeyPrefix ?? null}::text || t.symbol
          )) as last_retrieved_at
        from targets t
        order by t.held desc, last_retrieved_at asc nulls first, t.ticker`);
      const rows = Array.isArray(result) ? (result as SyncTargetRow[]) : ((result as { rows: SyncTargetRow[] }).rows ?? []);
      return rows.map((r) => ({
        securityId: r.security_id,
        ticker: r.ticker,
        exchangeCode: r.exchange_code,
        held: r.held,
        symbol: r.symbol,
        lastRetrievedAt: r.last_retrieved_at === null ? null : new Date(r.last_retrieved_at),
        latestAnnualPeriodEnd: r.latest_annual_period_end === null ? null : plainDate(r.latest_annual_period_end),
        latestQuarterEnd: r.latest_quarter_end === null ? null : plainDate(r.latest_quarter_end),
      }));
    },

    /** Records the provider's symbol for a security from `validFrom` (e.g. a CIK). Does nothing if already recorded. */
    async recordSymbol(securityId: string, provider: ProviderId, symbol: string, validFrom: PlainDate): Promise<void> {
      await db.execute(sql`
        insert into security_identifiers (security_id, provider, symbol, valid_from)
        select ${securityId}::uuid, ${provider}, ${symbol}, ${validFrom}::date
        where not exists (
          select 1 from security_identifiers where security_id = ${securityId}::uuid and provider = ${provider} and valid_to is null
        )
        on conflict do nothing`);
    },

    /** Current security for each provider symbol (e.g. a FinancialFilings company id); symbols with none are absent. */
    async securitiesBySymbol(provider: ProviderId, symbols: readonly string[]): Promise<Map<string, string>> {
      if (symbols.length === 0) return new Map();
      const rows = await db
        .select({ symbol: securityIdentifiers.symbol, securityId: securityIdentifiers.securityId })
        .from(securityIdentifiers)
        .where(and(eq(securityIdentifiers.provider, provider), inArray(securityIdentifiers.symbol, [...symbols]), isNull(securityIdentifiers.validTo)));
      return new Map(rows.map((r) => [r.symbol, r.securityId]));
    },

    /** Current provider symbol for each security; securities with none are absent. */
    async symbolsFor(provider: ProviderId, securityIds: readonly string[]): Promise<Map<string, string>> {
      if (securityIds.length === 0) return new Map();
      const rows = await db
        .select({ symbol: securityIdentifiers.symbol, securityId: securityIdentifiers.securityId })
        .from(securityIdentifiers)
        .where(and(eq(securityIdentifiers.provider, provider), inArray(securityIdentifiers.securityId, [...securityIds]), isNull(securityIdentifiers.validTo)));
      return new Map(rows.map((r) => [r.securityId, r.symbol]));
    },
  };
  return repo;
}

export type FinancialStatementsRepository = ReturnType<typeof financialStatementsRepository>;
