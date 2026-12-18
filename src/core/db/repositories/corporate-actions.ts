import { and, asc, inArray, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { currency, plainDate, toDecimal, type PlainDate } from "@/core/finance";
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
  /** First trade in the security, by anyone: actions before it do not matter. */
  readonly firstTradeDate: PlainDate;
  readonly checkedAt: Date | null;
  readonly checkedTo: PlainDate | null;
}

type TargetRow = {
  security_id: string;
  ticker: string;
  exchange_code: string;
  symbol: string | null;
  first_trade: string;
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
    /** Inserts new actions and corrects changed ones; returns how many rows were written. */
    async upsert(securityId: string, actions: readonly CorporateAction[], source: { provider: ProviderId; licence: Licence; retrievedAt: Date }): Promise<number> {
      if (actions.length === 0) return 0;
      const rows = await db
        .insert(corporateActions)
        .values(
          actions.map((a) => ({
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
          })),
        )
        .onConflictDoUpdate({
          target: [corporateActions.securityId, corporateActions.type, corporateActions.exDate, corporateActions.provider],
          set: {
            payDate: sql`excluded.pay_date`,
            amount: sql`excluded.amount`,
            currency: sql`excluded.currency`,
            frankingPercent: sql`excluded.franking_percent`,
            splitFrom: sql`excluded.split_from`,
            splitTo: sql`excluded.split_to`,
            licence: sql`excluded.licence`,
            retrievedAt: sql`excluded.retrieved_at`,
            updatedAt: sql`now()`,
          },
          setWhere: sql`(${corporateActions.payDate}, ${corporateActions.amount}, ${corporateActions.currency}, ${corporateActions.frankingPercent}, ${corporateActions.splitFrom}, ${corporateActions.splitTo})
            is distinct from (excluded.pay_date, excluded.amount, excluded.currency, excluded.franking_percent, excluded.split_from, excluded.split_to)`,
        })
        .returning({ id: corporateActions.id });
      return rows.length;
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
     * recently checked first. Only held or once-held securities matter: the
     * actions are used to check the ledger.
     */
    async syncTargets(provider: ProviderId): Promise<CorporateActionSyncTarget[]> {
      const result = await db.execute(sql`
        with traded as (
          select security_id, min(trade_date) as first_trade from transactions where security_id is not null group by security_id
        )
        select s.id as security_id, s.ticker, e.code as exchange_code, t.first_trade::text as first_trade,
          (select si.symbol from security_identifiers si
            where si.security_id = s.id and si.provider = ${provider} and si.valid_to is null
            order by si.valid_from desc limit 1) as symbol,
          c.checked_at, c.checked_to::text as checked_to
        from traded t
        join securities s on s.id = t.security_id
        join exchanges e on e.id = s.exchange_id
        left join corporate_action_syncs c on c.security_id = s.id and c.provider = ${provider}
        where s.status = 'active'
        order by c.checked_at asc nulls first, s.ticker`);
      return rowsOf<TargetRow>(result).map((r) => ({
        securityId: r.security_id,
        ticker: r.ticker,
        exchangeCode: r.exchange_code,
        symbol: r.symbol,
        firstTradeDate: plainDate(r.first_trade),
        checkedAt: r.checked_at === null ? null : new Date(r.checked_at),
        checkedTo: r.checked_to === null ? null : plainDate(r.checked_to),
      }));
    },

    /** Stored actions for the securities, oldest ex-date first. */
    async listForSecurities(securityIds: readonly string[]): Promise<StoredCorporateAction[]> {
      if (securityIds.length === 0) return [];
      const rows = await db
        .select()
        .from(corporateActions)
        .where(and(inArray(corporateActions.securityId, [...securityIds])))
        .orderBy(asc(corporateActions.exDate));
      return rows.map((r): StoredCorporateAction => {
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
