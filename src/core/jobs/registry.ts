import type { DailyJob } from "./schedule";
import type { JobHandler } from "./runner";

/**
 * Every job type Orion runs, and which run daily. Empty until the first real job
 * (nightly price and FX sync, issue #18) is added. Keep handler names stable:
 * they are stored on queued jobs.
 */
export const JOB_HANDLERS: Readonly<Record<string, JobHandler>> = {};

export const DAILY_JOBS: readonly DailyJob[] = [];
