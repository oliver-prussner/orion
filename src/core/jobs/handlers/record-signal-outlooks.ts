import { plainDate, type PlainDate } from "@/core/finance";
import { PermanentJobError, type JobHandler } from "../runner";

export const RECORD_SIGNAL_OUTLOOKS_JOB = "record-signal-outlooks";

/**
 * Daily job (D-054): writes the outcome estimate of every new signal, once,
 * before its result is known. Runs after the signal rules. Each user is one
 * step; no provider calls.
 */
export function recordSignalOutlooksHandler(deps: {
  users: () => Promise<string[]>;
  record: (userId: string, day: PlainDate) => Promise<{ recorded: number; waiting: number }>;
}): JobHandler {
  return async (ctx) => {
    const payload = ctx.job.payload as { day?: unknown } | null;
    if (typeof payload?.day !== "string") throw new PermanentJobError("record-signal-outlooks payload needs a day (YYYY-MM-DD)");
    const day = plainDate(payload.day);
    let recorded = 0;
    let waiting = 0;
    for (const userId of await deps.users()) {
      const r = await ctx.step(userId, () => deps.record(userId, day));
      recorded += r.recorded;
      waiting += r.waiting;
    }
    return { day, recorded, waiting };
  };
}
