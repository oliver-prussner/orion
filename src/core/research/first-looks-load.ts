import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { firstLooksRepository } from "@/core/db/repositories/first-looks";
import { pricesRepository } from "@/core/db/repositories/prices";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { universeRepository } from "@/core/db/repositories/universe";
import type * as schema from "@/core/db/schema";
import { listingKey, newestLooks, type FirstLook, type LaterClose } from "./first-looks";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * The newest close Orion holds for companies looked at (D-156), by listing: the
 * stored price of a followed company, else SEC's late one for a US company.
 * An ASX company nobody follows is read when the morning prices leave calls
 * over (D-161), and one on another exchange EODHD covers every two weeks or so
 * (D-167). On other exchanges Orion reads none.
 */
export async function laterCloses(db: Database, looks: readonly FirstLook[]): Promise<Map<string, LaterClose>> {
  const out = new Map<string, LaterClose>();
  // SEC's file covers shares traded over the counter too, but a code can mean another company there.
  for (const [codes, secNames] of [[["NASDAQ", "NYSE"], ["Nasdaq", "NYSE"]], [["OTC"], ["OTC"]]] as const) {
    const here = looks.filter((l) => (codes as readonly string[]).includes(l.exchangeCode));
    const rough = await universeRepository(db).closesOf([...new Set(here.map((l) => l.ticker))], secNames);
    for (const l of here) {
      const close = rough.get(l.ticker);
      if (close) out.set(listingKey(l), close);
    }
  }
  const ids = new Map<string, string>();
  for (const exchange of new Set(looks.map((l) => l.exchangeCode))) {
    for (const [ticker, s] of await securityMasterRepository(db).findActive(exchange, [...new Set(looks.filter((l) => l.exchangeCode === exchange).map((l) => l.ticker))])) ids.set(`${exchange}:${ticker}`, s.id);
  }
  const here = new Map(looks.map((l) => [listingKey(l), l.currency]));
  const stored = await pricesRepository(db).latestCloses([...ids.values()]);
  for (const [key, id] of ids) {
    const s = stored.get(id);
    if (s && here.get(key) === s.currency && (out.get(key)?.on ?? "") <= s.date) out.set(key, { close: s.close, on: s.date });
  }
  return out;
}

/** Lists the US companies on hold with a look-again price, so the morning price job can read them (D-170). It follows none of them. */
export async function addUsLooks(db: Database, userIds: readonly string[]): Promise<void> {
  const master = securityMasterRepository(db);
  for (const userId of userIds) {
    const looks = [...newestLooks(await firstLooksRepository(db, userId).all()).values()].filter((l) => l.verdict === "on_hold" && l.lookAgainBelow !== null && (l.exchangeCode === "NASDAQ" || l.exchangeCode === "NYSE"));
    for (const exchangeCode of new Set(looks.map((l) => l.exchangeCode))) {
      const here = looks.filter((l) => l.exchangeCode === exchangeCode);
      const known = await master.findActive(exchangeCode, here.map((l) => l.ticker));
      for (const l of here) if (!known.has(l.ticker)) await master.ensure({ exchangeCode, ticker: l.ticker, name: l.companyName, type: "stock", currency: l.currency }, userId, "On hold after a first look; listed for its price");
    }
  }
}
