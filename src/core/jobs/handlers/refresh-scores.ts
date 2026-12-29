import { plainDate, type PlainDate } from "@/core/finance";
import { PermanentJobError, type JobHandler } from "../runner";

export const REFRESH_SCORES_JOB = "refresh-scores";

/**
 * Daily job (D-073, D-086): works out each saved quality score again from the
 * accounts stored since, then each opportunity score at the latest close,
 * valuation and quality score, keeping the user's own judgements. A run
 * is added only when the score says something new. Each user is one step; no
 * provider calls.
 */
export function refreshScoresHandler(deps: { users: () => Promise<string[]>; refresh: (userId: string, day: PlainDate) => Promise<{ checked: number; updated: number }> }): JobHandler {
  return async (ctx) => {
    const payload = ctx.job.payload as { day?: unknown } | null;
    if (typeof payload?.day !== "string") throw new PermanentJobError("refresh-scores payload needs a day (YYYY-MM-DD)");
    const day = plainDate(payload.day);
    let checked = 0;
    let updated = 0;
    for (const userId of await deps.users()) {
      const done = await ctx.step(userId, () => deps.refresh(userId, day));
      checked += done.checked;
      updated += done.updated;
    }
    return { checked, updated };
  };
}
