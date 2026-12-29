import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { corporateActionsRepository } from "@/core/db/repositories/corporate-actions";
import { pricesRepository } from "@/core/db/repositories/prices";
import type * as schema from "@/core/db/schema";
import type { Decimal, PickPriceFacts, PlainDate } from "@/core/finance";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** Stored closes, splits and cash dividends of some securities, as the track records measure them. */
export async function loadPriceFacts(db: Database, ids: readonly string[], from: PlainDate, today: PlainDate): Promise<PickPriceFacts> {
  const repo = corporateActionsRepository(db);
  const [closes, actions, read] = await Promise.all([pricesRepository(db).closesBetween(ids, from, today), repo.listForSecurities(ids), repo.readWindows(ids)]);
  const splits = new Map<string, { exDate: PlainDate; from: Decimal; to: Decimal }[]>();
  const dividends = new Map<string, Map<string, { exDate: PlainDate; amount: Decimal; currency: string }>>();
  for (const a of actions) {
    if (a.type === "split") splits.set(a.securityId, [...(splits.get(a.securityId) ?? []), { exDate: a.exDate, from: a.from, to: a.to }]);
    // One dividend per ex date, in case two providers report it.
    if (a.type === "dividend") dividends.set(a.securityId, (dividends.get(a.securityId) ?? new Map()).set(a.exDate, { exDate: a.exDate, amount: a.amount, currency: a.currency }));
  }
  return {
    closes: groupBy(closes, (c) => c.securityId, (c) => ({ date: c.date, close: c.close, currency: c.currency })),
    splits,
    dividends: new Map([...dividends].map(([id, byDate]) => [id, [...byDate.values()]])),
    read,
  };
}

function groupBy<T, V>(items: readonly T[], key: (t: T) => string, value: (t: T) => V): Map<string, V[]> {
  const out = new Map<string, V[]>();
  for (const item of items) {
    const k = key(item);
    out.set(k, [...(out.get(k) ?? []), value(item)]);
  }
  return out;
}
