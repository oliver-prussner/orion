import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { automationRunDeps } from "@/core/automations/deps";
import { RUN_DUE_AUTOMATIONS_JOB, runDueAutomationsHandler } from "@/core/automations/handler";
import { automationSchedulerRepository } from "@/core/db/repositories/automations";
import { fxRatesRepository } from "@/core/db/repositories/fx-rates";
import { providerResponsesRepository } from "@/core/db/repositories/provider-responses";
import type * as schema from "@/core/db/schema";
import { RbaFxProvider } from "@/core/marketdata";
import { SYNC_FX_JOB, syncFxHandler } from "./handlers/sync-fx";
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
  // ollie's automations (C3), after the market data jobs queued above.
  { type: RUN_DUE_AUTOMATIONS_JOB, timeZone: "Australia/Sydney" },
];
