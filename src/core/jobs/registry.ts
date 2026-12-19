import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { automationRunDeps } from "@/core/automations/deps";
import { RUN_DUE_AUTOMATIONS_JOB, runDueAutomationsHandler } from "@/core/automations/handler";
import { automationSchedulerRepository } from "@/core/db/repositories/automations";
import { fxRatesRepository } from "@/core/db/repositories/fx-rates";
import { pricesRepository } from "@/core/db/repositories/prices";
import { providerResponsesRepository } from "@/core/db/repositories/provider-responses";
import type * as schema from "@/core/db/schema";
import { corporateActionsRepository } from "@/core/db/repositories/corporate-actions";
import { dataQualityRepository } from "@/core/db/repositories/data-quality";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { outcomesRepository } from "@/core/db/repositories/outcomes";
import { predictionsRepository, usersWithValuations } from "@/core/db/repositories/predictions";
import { universeRepository } from "@/core/db/repositories/universe";
import { EODHD_PROVIDER_ID, EodhdProvider, fetchSecFrame, fetchSecListings, RbaFxProvider, SecEdgarProvider } from "@/core/marketdata";
import { SYNC_FX_JOB, syncFxHandler } from "./handlers/sync-fx";
import { CHECK_DATA_QUALITY_JOB, checkDataQualityHandler } from "./handlers/check-data-quality";
import { SYNC_CORPORATE_ACTIONS_JOB, syncCorporateActionsHandler } from "./handlers/sync-corporate-actions";
import { RESOLVE_PREDICTIONS_JOB, resolvePredictionsHandler } from "./handlers/resolve-predictions";
import { SYNC_PRICES_JOB, syncPricesHandler } from "./handlers/sync-prices";
import { SYNC_STATEMENTS_JOB, syncStatementsHandler } from "./handlers/sync-statements";
import { SYNC_UNIVERSE_JOB, syncUniverseHandler } from "./handlers/sync-universe";
import type { JobHandler } from "./runner";
import type { DailyJob } from "./schedule";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** SEC asks automated clients to identify themselves (SEC_USER_AGENT, e.g. "Orion <contact email>"). */
const secUserAgent = () => process.env.SEC_USER_AGENT || "Orion (private, non-commercial research tool)";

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
    [SYNC_CORPORATE_ACTIONS_JOB]: syncCorporateActionsHandler({
      provider: () => new EodhdProvider({ apiKey: process.env.EODHD_API_KEY ?? "", store }),
      actions: corporateActionsRepository(db),
      providerId: EODHD_PROVIDER_ID,
    }),
    [SYNC_STATEMENTS_JOB]: syncStatementsHandler({
      // SEC asks automated clients to identify themselves (SEC_USER_AGENT, e.g. "Orion <contact email>").
      provider: () => new SecEdgarProvider({ store, userAgent: secUserAgent() }),
      statements: financialStatementsRepository(db),
    }),
    [SYNC_UNIVERSE_JOB]: syncUniverseHandler({
      source: () => {
        const options = { store, userAgent: secUserAgent() };
        return { listings: () => fetchSecListings(options), frame: (concept, unit, period) => fetchSecFrame(options, concept, unit, period) };
      },
      universe: universeRepository(db),
    }),
    [CHECK_DATA_QUALITY_JOB]: checkDataQualityHandler({
      quality: dataQualityRepository(db),
      prices: pricesRepository(db),
      actions: corporateActionsRepository(db),
      statements: financialStatementsRepository(db),
    }),
    [RESOLVE_PREDICTIONS_JOB]: resolvePredictionsHandler({
      users: () => usersWithValuations(db),
      predictionsFor: (userId) => predictionsRepository(db, userId),
      prices: pricesRepository(db),
      actions: corporateActionsRepository(db),
      reportedFor: (userId, securityId) => outcomesRepository(db, userId).current(securityId),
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
  // Dividends and splits of traded securities, Sundays only (EODHD free calls left over from prices).
  { type: SYNC_CORPORATE_ACTIONS_JOB, timeZone: "Australia/Sydney" },
  // US annual statements from SEC EDGAR (free), read when a new 10-K is due.
  { type: SYNC_STATEMENTS_JOB, timeZone: "Australia/Sydney" },
  // Every US filer's key figures from SEC frames (free), first Saturday of the month.
  { type: SYNC_UNIVERSE_JOB, timeZone: "Australia/Sydney" },
  // Checks on the stored prices and statements, after the syncs above.
  { type: CHECK_DATA_QUALITY_JOB, timeZone: "Australia/Sydney" },
  // Predictions ledger (#196): new predictions from valuations, then score the due ones on stored prices.
  { type: RESOLVE_PREDICTIONS_JOB, timeZone: "Australia/Sydney" },
  // ollie's automations (C3), after the market data jobs queued above.
  { type: RUN_DUE_AUTOMATIONS_JOB, timeZone: "Australia/Sydney" },
];
