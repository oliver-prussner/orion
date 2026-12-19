import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { automationsRepository } from "@/core/db/repositories/automations";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import type * as schema from "@/core/db/schema";
import { dailyDigest, type DailyDigest } from "./digest";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** The daily digest for one user, with tickers filled in. Reads only. */
export async function loadDailyDigest(db: Database, userId: string, now: Date = new Date()): Promise<DailyDigest> {
  const digest = dailyDigest(await automationsRepository(db, userId).listAlerts({ limit: 300 }), now);
  const ids = [...new Set([...digest.actNow, ...digest.reviewToday].flatMap((i) => (i.securityId ? [i.securityId] : [])))];
  const securities = ids.length > 0 ? await securityMasterRepository(db).findByIds(ids) : new Map();
  const withTicker = (i: DailyDigest["actNow"][number]) => ({ ...i, ticker: i.securityId ? (securities.get(i.securityId)?.ticker ?? null) : null });
  return { ...digest, actNow: digest.actNow.map(withTicker), reviewToday: digest.reviewToday.map(withTicker) };
}
