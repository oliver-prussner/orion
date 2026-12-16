import type { AutomationRow } from "@/core/db/repositories/automations";
import { dateInTimeZone, plainDate, type PlainDate } from "@/core/finance";
import { PermanentJobError, type JobHandler } from "@/core/jobs/runner";
import { runAutomation, type AutomationRunDeps } from "./run";
import { isDue } from "./schedule";

export const RUN_DUE_AUTOMATIONS_JOB = "automations.run-due";
export const AUTOMATIONS_TIME_ZONE = "Australia/Sydney";

/** Today's date for automations (ollie's local date). */
export function automationsToday(now: Date = new Date()): PlainDate {
  return dateInTimeZone(now, AUTOMATIONS_TIME_ZONE);
}

/**
 * Daily job: runs every enabled automation that is due on the payload's day,
 * each as its own step. A scheduled run is unique per automation per day in
 * the database, so a retried job never runs one twice.
 */
export function runDueAutomationsHandler(deps: {
  enabledAutomations: () => Promise<AutomationRow[]>;
  depsFor: (userId: string) => AutomationRunDeps;
}): JobHandler {
  return async (ctx) => {
    const payload = ctx.job.payload as { day?: unknown } | null;
    if (typeof payload?.day !== "string") throw new PermanentJobError(`${RUN_DUE_AUTOMATIONS_JOB} payload needs a day (YYYY-MM-DD)`);
    const day = plainDate(payload.day);
    const due = (await deps.enabledAutomations()).filter((a) => isDue(a, day));
    const outcomes: Record<string, string> = {};
    for (const automation of due) {
      outcomes[automation.id] = await ctx.step(`automation:${automation.id}`, async () => {
        const outcome = await runAutomation(deps.depsFor(automation.userId), automation, { trigger: "schedule", runDate: day, jobId: ctx.job.id });
        return outcome.status === "skipped" ? "skipped" : `${outcome.status}, ${outcome.alertsRaised} alerts`;
      });
    }
    return { day, due: due.length, outcomes };
  };
}
