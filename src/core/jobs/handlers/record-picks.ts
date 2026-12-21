import { plainDate } from "@/core/finance";
import { PermanentJobError, type JobHandler } from "../runner";

export const RECORD_PICKS_JOB = "record-picks";

/**
 * Daily job (D-052): records each user's weekly picks once a week, the first
 * time it runs in a week (Monday evening, Sydney, after the day's prices,
 * scores and signals), so their track record can be measured later. Weeks with
 * no picks record nothing. Each user is one step; no provider calls.
 */
export function recordPicksHandler(deps: { users: () => Promise<string[]>; record: (userId: string, day: ReturnType<typeof plainDate>) => Promise<number> }): JobHandler {
  return async (ctx) => {
    const payload = ctx.job.payload as { day?: unknown } | null;
    if (typeof payload?.day !== "string") throw new PermanentJobError("record-picks payload needs a day (YYYY-MM-DD)");
    const day = plainDate(payload.day);
    let recorded = 0;
    for (const userId of await deps.users()) {
      recorded += await ctx.step(userId, () => deps.record(userId, day));
    }
    return { recorded };
  };
}
