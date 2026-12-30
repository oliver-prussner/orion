import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { pricesRepository } from "@/core/db/repositories/prices";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { universeRepository } from "@/core/db/repositories/universe";
import type * as schema from "@/core/db/schema";
import { listingKey, type FirstLook, type LaterClose } from "./first-looks";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * The newest close Orion holds for companies looked at (D-156), by listing: the
 * stored price of a followed company, else SEC's late one for a US company.
 * An ASX company nobody follows has none.
 */
export async function laterCloses(db: Database, looks: readonly FirstLook[]): Promise<Map<string, LaterClose>> {
  const out = new Map<string, LaterClose>();
  const us = looks.filter((l) => l.exchangeCode === "NASDAQ" || l.exchangeCode === "NYSE");
  const rough = await universeRepository(db).closesOf([...new Set(us.map((l) => l.ticker))]);
  for (const l of us) {
    const close = rough.get(l.ticker);
    if (close) out.set(listingKey(l), close);
  }
  const ids = new Map<string, string>();
  for (const exchange of new Set(looks.map((l) => l.exchangeCode))) {
    for (const [ticker, s] of await securityMasterRepository(db).findActive(exchange, [...new Set(looks.filter((l) => l.exchangeCode === exchange).map((l) => l.ticker))])) ids.set(`${exchange}:${ticker}`, s.id);
  }
  const stored = await pricesRepository(db).latestCloses([...ids.values()]);
  for (const [key, id] of ids) {
    const s = stored.get(id);
    if (s && (out.get(key)?.on ?? "") <= s.date) out.set(key, { close: s.close, on: s.date });
  }
  return out;
}
