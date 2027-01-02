import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { dataStatusRepository } from "@/core/db/repositories/data-status";
import { pricesRepository } from "@/core/db/repositories/prices";
import type * as schema from "@/core/db/schema";
import { EODHD_PROVIDER_ID, RBA_PROVIDER_ID } from "@/core/marketdata";
import { HISTORY_DAYS, jobHealth, type JobHealth, type SourceFreshness } from "./health";
import type { DailyJob } from "./schedule";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** The reference stores the daily jobs keep current, with the provider that fills each. */
const WATCHED_SOURCES = [
  { name: "Exchange rates (RBA)", store: "fx", provider: RBA_PROVIDER_ID },
  { name: "Prices (EODHD)", store: "prices", provider: EODHD_PROVIDER_ID },
] as const;

/**
 * Jobs that run outside Orion's scheduler but record each run in the jobs
 * table: the nightly database backup and its restore rehearsal (GitHub
 * Actions, .github/workflows/backup.yml).
 */
export const EXTERNAL_DAILY_JOBS = ["database-backup"] as const;

/**
 * Reads the system job history and the reference stores' latest dates and
 * works out their health. Callers pass the schedule (DAILY_JOBS) so this file
 * does not pull in every job handler. Reads only.
 */
export async function loadJobHealth(db: Database, schedule: readonly DailyJob[], now: Date = new Date()): Promise<JobHealth> {
  const status = dataStatusRepository(db);
  const since = new Date(now.getTime() - HISTORY_DAYS * 24 * 3_600_000);
  const [runs, outcomes, fx, prices, priceTargets, failing, databaseBytes] = await Promise.all([
    status.systemJobRuns(since),
    status.systemJobOutcomes(),
    status.fxRates(),
    status.prices(),
    // Prices are synced only for held, watched and picked securities: with none, an empty store is expected.
    pricesRepository(db).syncTargets(EODHD_PROVIDER_ID),
    status.failingParts(since),
    status.databaseBytes(),
  ]);
  const latest = { fx: new Map(fx.map((r) => [r.provider, r.latestDate])), prices: new Map(prices.map((r) => [r.provider, r.latestDate])) };
  const needed = { fx: true, prices: priceTargets.length > 0 };
  const sources: SourceFreshness[] = WATCHED_SOURCES.map((s) => ({ name: s.name, latestDate: latest[s.store].get(s.provider) ?? null, needed: needed[s.store] }));
  return jobHealth({ scheduled: [...new Set([...schedule.map((j) => j.type), ...EXTERNAL_DAILY_JOBS])], runs, outcomes, sources, failing, databaseBytes, now });
}
