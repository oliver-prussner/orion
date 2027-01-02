import { and, asc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { currency, plainDate, toDecimal, type PlainDate, type ReadWindow } from "@/core/finance";
import type { CorporateAction, Licence, ProviderId } from "@/core/marketdata/types";
import * as schema from "../schema";
import { corporateActions, corporateActionSyncs } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export type StoredCorporateAction = CorporateAction & { readonly securityId: string; readonly provider: ProviderId };

export interface CorporateActionSyncTarget {
  readonly securityId: string;
  readonly ticker: string;
  readonly exchangeCode: string;
  /** The provider's own symbol from security_identifiers, if mapped. */
  readonly symbol: string | null;
  /** First trade in the security, by anyone: actions before it do not matter. For an untraded one, the first forecast, pick or decision, or a week before its unexplained price jump. */
  readonly firstTradeDate: PlainDate;
  /** False when it is read only to explain a price jump (D-119) or to measure a forecast, pick or decision (D-120). */
  readonly traded: boolean;
  readonly checkedAt: Date | null;
  readonly checkedTo: PlainDate | null;
}

type TargetRow = {
  security_id: string;
  ticker: string;
  exchange_code: string;
  symbol: string | null;
  first_trade: string;
  traded: boolean;
  checked_at: string | Date | null;
  checked_to: string | null;
};

const rowsOf = <T>(result: unknown): T[] => (Array.isArray(result) ? (result as T[]) : ((result as { rows: T[] }).rows ?? []));

/**
 * Dividends and splits as providers reported them (issue #170). Reference data
 * shared by all users, written only by server jobs; used to check the ledger,
 * never to change it.
 */
export function corporateActionsRepository(db: Database) {
  return {
    /**
     * Inserts new actions; a changed action (the provider corrected it) becomes
     * a new row that supersedes the current one (point-in-time, review T5).
     * Unchanged actions are left alone. Returns how many rows were written.
     */
    async upsert(securityId: string, actions: readonly CorporateAction[], source: { provider: ProviderId; licence: Licence; retrievedAt: Date }): Promise<number> {
      if (actions.length === 0) return 0;
      return db.transaction(async (tx) => {
        let written = 0;
        for (const a of actions) {
          const values = {
            securityId,
            type: a.type,
            exDate: a.exDate,
            payDate: a.type === "dividend" ? a.payDate : null,
            amount: a.type === "dividend" ? a.amount.toString() : null,
            currency: a.type === "dividend" ? a.currency : null,
            frankingPercent: a.type === "dividend" && a.frankingPercent !== null ? a.frankingPercent.toString() : null,
            splitFrom: a.type === "split" ? a.from.toString() : null,
            splitTo: a.type === "split" ? a.to.toString() : null,
            provider: source.provider,
            licence: source.licence,
            retrievedAt: source.retrievedAt,
          };
          const [current] = await tx
            .select()
            .from(corporateActions)
            .where(
              and(
                eq(corporateActions.securityId, securityId),
                eq(corporateActions.type, a.type),
                eq(corporateActions.exDate, a.exDate),
                eq(corporateActions.provider, source.provider),
                isNull(corporateActions.supersededAt),
              ),
            )
            .for("update");
          if (current && sameAction(current, values)) continue;
          const knownAt = current && source.retrievedAt < current.knownAt ? current.knownAt : source.retrievedAt;
          if (current) await tx.update(corporateActions).set({ supersededAt: knownAt, updatedAt: new Date() }).where(eq(corporateActions.id, current.id));
          await tx.insert(corporateActions).values({ ...values, knownAt, supersedesId: current?.id ?? null });
          written++;
        }
        return written;
      });
    },

    /** Records that a security's actions were read from `provider` up to `checkedTo`. */
    async markChecked(securityId: string, provider: ProviderId, checkedTo: PlainDate, checkedAt: Date): Promise<void> {
      await db
        .insert(corporateActionSyncs)
        .values({ securityId, provider, checkedTo, checkedAt })
        .onConflictDoUpdate({ target: [corporateActionSyncs.securityId, corporateActionSyncs.provider], set: { checkedTo, checkedAt } });
    },

    /**
     * Securities anyone has traded (server job only), active ones only, least
     * recently checked first: the actions are used to check the ledger. After
     * them, securities whose price jumped with nothing to explain it (D-119),
     * because a split Orion does not know of would spoil every comparison
     * with an older price; then those with a forecast or pick to measure
     * (D-120), the longest since they were last asked about first.
     */
    async syncTargets(provider: ProviderId, comparisons: readonly { exchangeCode: string; ticker: string }[] = []): Promise<CorporateActionSyncTarget[]> {
      const result = await db.execute(sql`
        with traded as (
          -- Shares received in a takeover or demerger are held from that day, though never bought.
          select h.security_id, min(h.trade_date) as first_trade, true as traded from (
            select security_id, trade_date from transactions union all select related_security_id, trade_date from transactions) h
          where h.security_id is not null group by h.security_id
        ), jumped as (
          select security_id, min(subject_date) - 7 as since from data_quality_issues
          where "check" = 'price_jump' and resolved_at is null group by security_id
        ), funds as (
          -- Index funds a portfolio is compared with, from the day before its first trade (D-121).
          select a.benchmark_security_id as security_id, t.trade_date - 1 as since from accounts a join transactions t on t.account_id = a.id
          where a.benchmark_security_id is not null
          ${sql.join(comparisons.map((c) => sql`union all select s.id, t.trade_date - 1 from securities s join exchanges e on e.id = s.exchange_id cross join transactions t
            where e.code = ${c.exchangeCode} and s.ticker = ${c.ticker}`), sql` `)}
        ), measured as (
          select m.security_id, min(m.since) as since from (
            select security_id, made_on as since from predictions
            union all select security_id, price_date from pick_records
            union all select benchmark_security_id, price_date from pick_records
            -- Decisions count too, mostly those not to buy, with the index fund they are held against.
            union all select security_id, decided_on from investment_decisions
            union all select a.benchmark_security_id, d.decided_on from accounts a join investment_decisions d on d.user_id = a.user_id
            union all select security_id, since from funds) m
          where m.security_id is not null group by m.security_id
        ), wanted as (
          select security_id, first_trade, traded, false as jumped from traded
          union all
          -- least() skips a null, so a company that is only one of the two still has its day.
          select coalesce(j.security_id, m.security_id), least(j.since, m.since), false, j.security_id is not null
          from jumped j full join measured m on m.security_id = j.security_id
          where coalesce(j.security_id, m.security_id) not in (select security_id from traded)
        ), asked as (
          select st.step_key as security_id, max(j.created_at) as at from job_steps st join jobs j on j.id = st.job_id
          where j.type = 'sync-corporate-actions' group by st.step_key
        )
        select s.id as security_id, s.ticker, e.code as exchange_code, t.first_trade::text as first_trade, t.traded,
          (select si.symbol from security_identifiers si
            where si.security_id = s.id and si.provider = ${provider} and si.valid_to is null
            order by si.valid_from desc limit 1) as symbol,
          c.checked_at, c.checked_to::text as checked_to
        from wanted t
        join securities s on s.id = t.security_id
        join exchanges e on e.id = s.exchange_id
        -- Whichever source read it last: US shares moved from one to another (D-197).
        left join lateral (select max(checked_at) as checked_at, max(checked_to) as checked_to from corporate_action_syncs where security_id = s.id) c on true
        left join asked a on a.security_id = s.id::text
        where s.status = 'active'
        order by t.traded desc, c.checked_at asc nulls first, t.jumped desc,
          -- An index fund pays about every three months, so it goes first once three weeks have passed.
          (s.id in (select security_id from funds) and coalesce(a.at < now() - interval '21 days', true)) desc, a.at asc nulls first, s.ticker`);
      return rowsOf<TargetRow>(result).map((r) => ({
        securityId: r.security_id,
        ticker: r.ticker,
        exchangeCode: r.exchange_code,
        symbol: r.symbol,
        firstTradeDate: plainDate(r.first_trade),
        traded: r.traded,
        checkedAt: r.checked_at === null ? null : new Date(r.checked_at),
        checkedTo: r.checked_to === null ? null : plainDate(r.checked_to),
      }));
    },

    /** The days each security's dividends and splits have been read for, from the job's own record; absent when never read. */
    async readWindows(securityIds: readonly string[]): Promise<Map<string, ReadWindow>> {
      if (securityIds.length === 0) return new Map();
      const result = await db.execute<{ security_id: string; from: string; to: string }>(sql`
        select st.step_key as security_id, min(st.result->>'from') as "from", max(j.payload->>'day') as "to" from job_steps st join jobs j on j.id = st.job_id
        where j.type = 'sync-corporate-actions' and st.result->>'status' = 'stored' and st.result->>'from' is not null
          and st.step_key in (${sql.join(securityIds.map((id) => sql`${id}`), sql`, `)})
        group by st.step_key`);
      return new Map(rowsOf<{ security_id: string; from: string; to: string }>(result).map((r) => [r.security_id, { from: plainDate(r.from), to: plainDate(r.to) }]));
    },

    /** Which of the securities have had their actions read from any provider at least once. */
    async checkedAmong(securityIds: readonly string[]): Promise<Set<string>> {
      if (securityIds.length === 0) return new Set();
      const rows = await db
        .select({ securityId: corporateActionSyncs.securityId })
        .from(corporateActionSyncs)
        .where(inArray(corporateActionSyncs.securityId, [...securityIds]));
      return new Set(rows.map((r) => r.securityId));
    },

    /** Current actions for the securities (or those held at `asOf`), oldest ex-date first; one that two sources report counts once. */
    async listForSecurities(securityIds: readonly string[], options: { asOf?: Date } = {}): Promise<StoredCorporateAction[]> {
      if (securityIds.length === 0) return [];
      const asOf = options.asOf;
      const rows = await db
        .select()
        .from(corporateActions)
        .where(
          and(
            inArray(corporateActions.securityId, [...securityIds]),
            asOf
              ? and(lte(corporateActions.knownAt, asOf), or(isNull(corporateActions.supersededAt), gt(corporateActions.supersededAt, asOf)))
              : isNull(corporateActions.supersededAt),
          ),
        )
        .orderBy(asc(corporateActions.exDate), asc(corporateActions.provider), asc(corporateActions.knownAt));
      // A split counted twice would spoil every comparison across it.
      const seen = new Set<string>();
      const once = rows.filter((r) => {
        const key = `${r.securityId}/${r.type}/${r.exDate}`;
        return seen.has(key) ? false : seen.add(key);
      });
      return once.map((r): StoredCorporateAction => {
        const base = { securityId: r.securityId, provider: r.provider, exDate: plainDate(r.exDate) };
        return r.type === "dividend"
          ? {
              ...base,
              type: "dividend",
              payDate: r.payDate ? plainDate(r.payDate) : null,
              amount: toDecimal(r.amount!),
              currency: currency(r.currency!),
              frankingPercent: r.frankingPercent === null ? null : toDecimal(r.frankingPercent),
            }
          : { ...base, type: "split", from: toDecimal(r.splitFrom!), to: toDecimal(r.splitTo!) };
      });
    },
  };
}

export type CorporateActionsRepository = ReturnType<typeof corporateActionsRepository>;

const sameNumber = (a: string | null, b: string | null) => (a === null || b === null ? a === b : toDecimal(a).equals(toDecimal(b)));

/** True when the stored action says exactly what the provider says now. */
function sameAction(
  stored: typeof corporateActions.$inferSelect,
  next: { payDate: string | null; amount: string | null; currency: string | null; frankingPercent: string | null; splitFrom: string | null; splitTo: string | null },
): boolean {
  return (
    stored.payDate === next.payDate &&
    stored.currency === next.currency &&
    sameNumber(stored.amount, next.amount) &&
    sameNumber(stored.frankingPercent, next.frankingPercent) &&
    sameNumber(stored.splitFrom, next.splitFrom) &&
    sameNumber(stored.splitTo, next.splitTo)
  );
}
