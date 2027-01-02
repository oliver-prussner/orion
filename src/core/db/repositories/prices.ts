import { LOOK_LASTS_DAYS } from "@/core/research/first-looks";
import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { currency, plainDate, toDecimal, type CurrencyCode, type Decimal, type PlainDate } from "@/core/finance";
import type { Licence, PriceBar, ProviderId } from "@/core/marketdata/types";
import * as schema from "../schema";
import { pricesDaily } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface StoredClose {
  securityId: string;
  date: PlainDate;
  close: Decimal;
  currency: CurrencyCode;
  provider: string;
  /** Shares traded that day; only `closesBetween` reads it, and a provider may not give it. */
  volume?: Decimal | null;
}

export interface PriceSyncTarget {
  securityId: string;
  ticker: string;
  exchangeCode: string;
  /** In someone's portfolio (rather than only on a watchlist). */
  held: boolean;
  /** The provider's own symbol from security_identifiers, if mapped. */
  symbol: string | null;
  latestDate: PlainDate | null;
  /** The currency its shares trade in. */
  currency: CurrencyCode;
}

type SyncTargetRow = { security_id: string; ticker: string; exchange_code: string; held: boolean; symbol: string | null; latest_date: string | null; currency: string };

type CloseRow = { security_id: string; date: string; close: string; currency: string; provider: string; volume?: string | null };
const toClose = (r: CloseRow): StoredClose => ({
  securityId: r.security_id,
  date: r.date as PlainDate,
  close: toDecimal(r.close),
  currency: r.currency as CurrencyCode,
  provider: r.provider,
  ...(r.volume === undefined ? {} : { volume: r.volume === null ? null : toDecimal(r.volume) }),
});

const toTarget = (r: SyncTargetRow): PriceSyncTarget => ({
        securityId: r.security_id,
        ticker: r.ticker,
        exchangeCode: r.exchange_code,
        held: r.held,
        symbol: r.symbol,
        latestDate: r.latest_date as PlainDate | null,
        currency: currency(r.currency),
      });

/**
 * End-of-day prices (reference data shared by all users, written only by
 * server jobs). When two providers have the same day, the most recently
 * retrieved row wins.
 */
export function pricesRepository(db: Database) {
  return {
    /** Inserts new bars and corrects changed ones; returns how many rows were written. */
    async upsert(securityId: string, bars: readonly PriceBar[], source: { provider: ProviderId; licence: Licence; retrievedAt: Date }): Promise<number> {
      if (bars.length === 0) return 0;
      const text = (d: Decimal | null) => (d === null ? null : d.toString());
      const rows = await db
        .insert(pricesDaily)
        .values(
          bars.map((b) => ({
            securityId,
            date: b.date,
            open: text(b.open),
            high: text(b.high),
            low: text(b.low),
            close: b.close.toString(),
            adjustedClose: text(b.adjustedClose),
            volume: text(b.volume),
            currency: b.currency,
            provider: source.provider,
            licence: source.licence,
            retrievedAt: source.retrievedAt,
          })),
        )
        // Corrected in place, unlike statements and corporate actions (D-039): adjusted closes move at every
        // dividend and split; earlier values stay in provider_responses.
        .onConflictDoUpdate({
          target: [pricesDaily.securityId, pricesDaily.date, pricesDaily.provider],
          set: {
            open: sql`excluded.open`,
            high: sql`excluded.high`,
            low: sql`excluded.low`,
            close: sql`excluded.close`,
            adjustedClose: sql`excluded.adjusted_close`,
            volume: sql`excluded.volume`,
            currency: sql`excluded.currency`,
            licence: sql`excluded.licence`,
            retrievedAt: sql`excluded.retrieved_at`,
          },
          setWhere: sql`(${pricesDaily.close}, ${pricesDaily.open}, ${pricesDaily.high}, ${pricesDaily.low}, ${pricesDaily.adjustedClose}, ${pricesDaily.volume}, ${pricesDaily.currency})
            is distinct from (excluded.close, excluded.open, excluded.high, excluded.low, excluded.adjusted_close, excluded.volume, excluded.currency)`,
        })
        .returning({ id: pricesDaily.id });
      return rows.length;
    },

    /** The last close on or before `onOrBefore` (default: any date) for each security that has one. */
    async latestCloses(securityIds: readonly string[], onOrBefore?: PlainDate): Promise<Map<string, StoredClose>> {
      if (securityIds.length === 0) return new Map();
      const result = await db.execute<CloseRow>(sql`
        select distinct on (security_id) security_id, date::text as date, close::text as close, currency, provider
        from prices_daily
        where security_id in (${sql.join(securityIds.map((id) => sql`${id}::uuid`), sql`, `)})
          ${onOrBefore ? sql`and date <= ${onOrBefore}::date` : sql``}
        order by security_id, date desc, retrieved_at desc`);
      return new Map(rowsOf<CloseRow>(result).map((r) => [r.security_id, toClose(r)]));
    },

    /**
     * Closes from `from` to `to`, plus each security's last close before `from`
     * (so values on the first days can carry it forward). Oldest first per security.
     */
    /**
     * Securities worth pricing, across all users (server job only): anything in
     * a portfolio transaction comes first, then everything else in turn, the
     * longest without a stored close first (D-117). Delisted securities are left out.
     * `comparison` is priced like a holding as soon as anyone has a transaction.
     */
    async syncTargets(provider: ProviderId, comparisons: readonly { exchangeCode: string; ticker: string }[] = []): Promise<PriceSyncTarget[]> {
      const result = await db.execute<SyncTargetRow>(sql`
        with used as (
          select security_id, true as held from transactions where security_id is not null
          union all select related_security_id, true from transactions where related_security_id is not null
          union all select security_id, false from watchlist_items
          -- Researched or valued companies need today's price beside their value, followed or not.
          union all select security_id, false from research_reports
          union all select security_id, false from valuation_versions
          -- An open idea needs one call: a year of prices to judge it by before anyone researches it.
          union all select i.security_id, false from (
            select distinct on (user_id, security_id) security_id, stage from idea_steps
            order by user_id, security_id, created_at desc) i
            where i.stage not in ('dropped', 'decided') and not exists (select 1 from prices_daily p where p.security_id = i.security_id)
          -- Account benchmarks need daily prices like holdings (risk figures).
          union all select benchmark_security_id, true from accounts where benchmark_security_id is not null
          -- The markets every portfolio is compared with, once there is a portfolio.
          ${sql.join(comparisons.map((c) => sql`union all select s.id, true from securities s join exchanges e on e.id = s.exchange_id
            where e.code = ${c.exchangeCode} and s.ticker = ${c.ticker} and exists (select 1 from transactions)`), sql` `)}
          -- Recorded picks and their benchmarks are measured later (D-052).
          union all select security_id, false from pick_records
          union all select benchmark_security_id, false from pick_records where benchmark_security_id is not null
          union all select distinct benchmark_security_id, false from signal_outlooks where benchmark_security_id is not null
          -- Signals are measured later (D-054). Each needs only a few calls: one for its history, one for the first
          -- close after the estimate, and one after each date it is measured on (a call returns up to a year).
          union all select g.security_id, false from idea_signals g
            left join signal_outlooks o on o.signal_id = g.id
            left join lateral (select max(p.date) as latest from prices_daily p where p.security_id = g.security_id) c on true
            where (o.id is null and c.latest is null)
              or (o.id is not null and (c.latest is null
                or (current_date > o.made_on + 4 and c.latest <= o.made_on)
                or exists (select 1 from unnest(array[1, 3, 6, 12]) as m(months)
                  where current_date > (o.made_on + make_interval(months => m.months))::date + 7
                    and c.latest < (o.made_on + make_interval(months => m.months))::date + 7)))
        ), wanted as (
          select security_id, bool_or(held) as held from used group by security_id
        ), tried as (
          -- The last day the price job asked for each company, whether or not anything came back.
          select st.step_key as security_id, max(j.payload->>'day')::date as day
          from job_steps st join jobs j on j.id = st.job_id
          where j.type = 'sync-prices' and j.created_at > now() - interval '60 days' and st.result->>'reason' is distinct from 'rate_limited'
          group by st.step_key
        )
        select s.id as security_id, s.ticker, s.currency, e.code as exchange_code, w.held,
          (select si.symbol from security_identifiers si
            where si.security_id = s.id and si.provider = ${provider} and si.valid_to is null
            order by si.valid_from desc limit 1) as symbol,
          c.latest::text as latest_date
        from wanted w
        join securities s on s.id = w.security_id
        join exchanges e on e.id = s.exchange_id
        left join lateral (select max(p.date) as latest from prices_daily p where p.security_id = s.id) c on true
        left join tried t on t.security_id = s.id::text
        where s.status = 'active'
          -- A company taken over stops trading, so asking again every day only spends calls. A month covers late closes.
          and not exists (select 1 from transactions t where t.type = 'takeover' and t.security_id = s.id and t.trade_date < current_date - 30)
        -- Held first, every day. The rest take turns (D-117): a company with no price yet, which one call fills for a
        -- year, then the longest without a new one, so no company waits for good when there are more than a day's calls
        -- cover. Covered companies (researched, valued or pinned covered by any user) go first among equals; companies
        -- pinned to "universe" by every user go last. A company the provider has no prices for counts from the day it was
        -- last asked about, and gives up a holding's place for a week, or it would take a call every morning for good.
        order by (w.held and not (c.latest is null and t.day is not null and t.day > current_date - 7)) desc,
          (exists (select 1 from coverage_tiers c where c.security_id = s.id and c.tier <> 'universe')
            or not exists (select 1 from coverage_tiers c where c.security_id = s.id)) desc,
          greatest(c.latest, t.day) asc nulls first,
          (exists (select 1 from coverage_tiers c where c.security_id = s.id and c.tier = 'covered')
            or exists (select 1 from research_reports r where r.security_id = s.id)
            or exists (select 1 from valuation_versions v where v.security_id = s.id)) desc,
          s.ticker`);
      return rowsOf<SyncTargetRow>(result).map(toTarget);
    },

    /**
     * ASX companies Claude passed over with a price worth another look (D-161),
     * for the calls the morning prices leave over, across all users (server job
     * only): those not read for four weeks first, nearest to that price first.
     * With `everyDays`, only those not read for that long, in turn, companies on hold before those set aside (D-167),
     * or with `onHoldOnly` those alone.
     */
    async lookTargets(provider: ProviderId, day: PlainDate, limit: number, { exchanges: codes, everyDays, onHoldOnly = false }: { exchanges: readonly string[]; everyDays: number | null; onHoldOnly?: boolean } = { exchanges: ["ASX"], everyDays: null }): Promise<PriceSyncTarget[]> {
      if (limit <= 0) return [];
      const result = await db.execute<SyncTargetRow>(sql`
        with newest as (
          select distinct on (user_id, exchange_code, ticker) exchange_code, ticker, looked_on, verdict, price, look_again_below
          from first_looks where withdrawn_at is null and exchange_code in (${sql.join(codes.map((c) => sql`${c}`), sql`, `)})
          order by user_id, exchange_code, ticker, looked_on desc, created_at desc, id desc
        ), wanted as (
          select exchange_code, ticker, min(price / look_again_below) as above, bool_or(verdict = 'on_hold') as on_hold from newest
          where ${onHoldOnly ? sql`verdict = 'on_hold'` : sql`verdict <> 'full_case'`} and look_again_below > 0 and look_again_below < price and looked_on > ${day}::date - ${LOOK_LASTS_DAYS}::int
          group by 1, 2
        ), tried as (
          select st.step_key as security_id, max(j.payload->>'day')::date as day
          from job_steps st join jobs j on j.id = st.job_id
          where j.type = 'sync-prices' and j.created_at > now() - interval '60 days' and st.result->>'reason' is distinct from 'rate_limited'
          group by st.step_key
        )
        select s.id as security_id, s.ticker, s.currency, e.code as exchange_code, false as held,
          (select si.symbol from security_identifiers si
            where si.security_id = s.id and si.provider = ${provider} and si.valid_to is null
            order by si.valid_from desc limit 1) as symbol,
          c.latest::text as latest_date
        from wanted w
        join exchanges e on e.code = w.exchange_code
        join securities s on s.exchange_id = e.id and s.ticker = w.ticker and s.status = 'active'
        left join lateral (select max(p.date) as latest from prices_daily p where p.security_id = s.id) c on true
        left join tried t on t.security_id = s.id::text
        ${everyDays === null ? sql`` : sql`where coalesce(greatest(c.latest, t.day) <= ${day}::date - ${everyDays}::int, true)`}
        order by ${everyDays === null ? sql`coalesce(greatest(c.latest, t.day) > ${day}::date - 28, false)` : sql`w.on_hold desc, greatest(c.latest, t.day) nulls first`}, w.above, s.ticker
        limit ${limit}`);
      return rowsOf<SyncTargetRow>(result).map(toTarget);
    },

    /**
     * The newest share price someone looked up for each company, in the currency its shares trade in: from a first look, a
     * valuation or a draft of one, across all users (server job only). Checks the first close read abroad (D-167).
     */
    async lookedUpPrices(securityIds: readonly string[]): Promise<Map<string, { price: Decimal; on: PlainDate }>> {
      if (securityIds.length === 0) return new Map();
      const result = await db.execute<{ security_id: string; price: string; on: string }>(sql`
        select distinct on (s.id) s.id as security_id, x.price, x.day as on
        from securities s
        join exchanges e on e.id = s.exchange_id
        join lateral (
          select l.price::text as price, l.price_date::text as day, l.currency from first_looks l where l.exchange_code = e.code and l.ticker = s.ticker and l.withdrawn_at is null
          union all select v.inputs->>'price', v.inputs->>'priceDate', v.inputs->>'currency' from valuation_versions v where v.security_id = s.id
          union all select d.inputs->>'price', d.inputs->>'priceDate', d.inputs->>'currency' from valuation_drafts d where d.security_id = s.id
        ) x on x.currency = s.currency and x.price is not null and x.day is not null
        where s.id in (${sql.join(securityIds.map((v) => sql`${v}::uuid`), sql`, `)})
        order by s.id, x.day desc`);
      return new Map(rowsOf<{ security_id: string; price: string; on: string }>(result).map((r) => [r.security_id, { price: toDecimal(r.price), on: plainDate(r.on) }]));
    },

    /**
     * What the provider divides an old close by to make it comparable with today's (adjusted close / close), at the first
     * close from `from` to `to` that has one. Far from 1 means a split since. Null when no such close is stored.
     */
    async adjustmentFactor(securityId: string, from: PlainDate, to: PlainDate): Promise<Decimal | null> {
      const result = await db.execute<{ factor: string }>(sql`
        select (adjusted_close / close)::text as factor from prices_daily
        where security_id = ${securityId}::uuid and date between ${from}::date and ${to}::date and adjusted_close is not null and close > 0
        order by date, retrieved_at desc limit 1`);
      const [row] = rowsOf<{ factor: string }>(result);
      return row ? toDecimal(row.factor) : null;
    },

    async closesBetween(securityIds: readonly string[], from: PlainDate, to: PlainDate): Promise<StoredClose[]> {
      if (securityIds.length === 0) return [];
      const ids = sql.join(securityIds.map((id) => sql`${id}::uuid`), sql`, `);
      const result = await db.execute<CloseRow>(sql`
        with one_per_day as (
          select distinct on (security_id, date) security_id, date, close, currency, provider, volume
          from prices_daily
          where security_id in (${ids}) and date <= ${to}::date
          order by security_id, date, retrieved_at desc
        ), opening as (
          select distinct on (security_id) * from one_per_day where date < ${from}::date order by security_id, date desc
        )
        select security_id, date::text as date, close::text as close, currency, provider, volume::text as volume from (
          select * from opening union all select * from one_per_day where date >= ${from}::date
        ) p order by security_id, date`);
      return rowsOf<CloseRow>(result).map(toClose);
    },
  };
}

/** postgres.js returns an array; PGlite returns { rows }. */
function rowsOf<T>(result: unknown): T[] {
  return Array.isArray(result) ? (result as T[]) : ((result as { rows: T[] }).rows ?? []);
}

export type PricesRepository = ReturnType<typeof pricesRepository>;
