import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { automationRunDeps } from "@/core/automations/deps";
import { RUN_DUE_AUTOMATIONS_JOB, runDueAutomationsHandler } from "@/core/automations/handler";
import { automationSchedulerRepository } from "@/core/db/repositories/automations";
import { fxRatesRepository } from "@/core/db/repositories/fx-rates";
import { pricesRepository } from "@/core/db/repositories/prices";
import { providerResponsesRepository } from "@/core/db/repositories/provider-responses";
import type * as schema from "@/core/db/schema";
import { EODHD_PROVIDER_ID, EodhdProvider, RbaFxProvider } from "@/core/marketdata";
import { SYNC_FX_JOB, syncFxHandler } from "./handlers/sync-fx";
import { SYNC_PRICES_JOB, syncPricesHandler } from "./handlers/sync-prices";
import type { JobHandler } from "./runner";
import type { DailyJob } from "./schedule";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * Every job type Orion runs, wired to the server database. Keep handler names
 * stable: they are stored on queued jobs.
 */
export function createJobHandlers(db: Database): Readonly<Record<string, JobHandler>> {
  const store = providerResponsesRepository(db);
  return {
    [SYNC_FX_JOB]: syncFxHandler({ provider: new RbaFxProvider({ store }), fxRates: fxRatesRepository(db) }),
    [SYNC_PRICES_JOB]: syncPricesHandler({
      // Created when the job runs, so a missing EODHD_API_KEY fails only this job, plainly.
      provider: () => new EodhdProvider({ apiKey: process.env.EODHD_API_KEY ?? "", store }),
      prices: pricesRepository(db),
      providerId: EODHD_PROVIDER_ID,
    }),
    [RUN_DUE_AUTOMATIONS_JOB]: runDueAutomationsHandler({
      enabledAutomations: () => automationSchedulerRepository(db).enabledAutomations(),
      depsFor: (userId) => automationRunDeps(db, userId),
    }),
  };
}

/**
 * Jobs queued once a day by the cron call at 22:00 UTC (09:00 Sydney). The RBA
 * publishes at about 4 pm Sydney, so each run stores the previous days' rates.
 */
export const DAILY_JOBS: readonly DailyJob[] = [
  { type: SYNC_FX_JOB, timeZone: "Australia/Sydney" },
  // Closes up to the previous trading day (ASX and US have both closed by 09:00 Sydney).
  { type: SYNC_PRICES_JOB, timeZone: "Australia/Sydney" },
  // ollie's automations (C3), after the market data jobs queued above.
  { type: RUN_DUE_AUTOMATIONS_JOB, timeZone: "Australia/Sydney" },
];
