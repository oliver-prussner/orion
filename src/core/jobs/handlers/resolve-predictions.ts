import { plainDate, type Decimal } from "@/core/finance";
import type { CorporateActionsRepository } from "@/core/db/repositories/corporate-actions";
import type { PredictionsRepository } from "@/core/db/repositories/predictions";
import type { PricesRepository } from "@/core/db/repositories/prices";
import { resolvePrediction } from "@/core/predictions";
import { PermanentJobError, type JobHandler } from "../runner";

export const RESOLVE_PREDICTIONS_JOB = "resolve-predictions";

/**
 * Daily job (issue #196): for each user with valuations, adds predictions from
 * new valuation versions, records what companies have since reported for the
 * years forecast, then resolves the ones that are due from stored
 * prices, splits and dividends, or (scenario probabilities, method 2) from
 * reported results in the outcomes store. No provider calls. Each user is one step;
 * a prediction without a usable price waits for a later run.
 */
export function resolvePredictionsHandler(deps: {
  users: () => Promise<string[]>;
  predictionsFor: (userId: string) => Pick<PredictionsRepository, "syncFromValuations" | "due" | "recordResolution">;
  prices: Pick<PricesRepository, "latestCloses">;
  actions: Pick<CorporateActionsRepository, "listForSecurities" | "readWindows">;
  /** Reported results recorded for a security (method 2 scenario predictions resolve on these). */
  reportedFor?: (userId: string, securityId: string) => Promise<readonly { fiscalPeriod: string; metric: string; value: Decimal; currency: string }[]>;
  /** Records what companies reported for forecast years, from the stored accounts (D-196); gives how many figures were new. */
  recordResults?: (userId: string) => Promise<number>;
}): JobHandler {
  return async (ctx) => {
    const payload = ctx.job.payload as { day?: unknown } | null;
    if (typeof payload?.day !== "string") throw new PermanentJobError("resolve-predictions payload needs a day (YYYY-MM-DD)");
    const day = plainDate(payload.day);
    let added = 0;
    let resolved = 0;
    let waiting = 0;
    let results = 0;
    for (const userId of await deps.users()) {
      const result = await ctx.step(userId, async () => {
        const ledger = deps.predictionsFor(userId);
        const newOnes = await ledger.syncFromValuations();
        const reportedNow = (await deps.recordResults?.(userId)) ?? 0;
        let done = 0;
        let notYet = 0;
        for (const p of await ledger.due(day)) {
          const onResults = p.resolutionRule.rule === "scenario_fundamentals";
          const [closes, actions, windows, reported] = await Promise.all([
            onResults ? new Map() : deps.prices.latestCloses([p.securityId], p.resolvesOn),
            onResults ? [] : deps.actions.listForSecurities([p.securityId]),
            onResults ? undefined : deps.actions.readWindows([p.securityId]),
            onResults && deps.reportedFor ? deps.reportedFor(userId, p.securityId) : [],
          ]);
          // One action per type and ex date, in case two providers report it.
          const unique = [...new Map(actions.map((a) => [`${a.type}:${a.exDate}`, a])).values()];
          const close = closes.get(p.securityId);
          const r = resolvePrediction(p, day, {
            close: close ? { date: close.date, close: close.close, currency: close.currency } : null,
            splits: unique.flatMap((a) => (a.type === "split" ? [{ exDate: a.exDate, from: a.from, to: a.to }] : [])),
            dividends: unique.flatMap((a) => (a.type === "dividend" ? [{ exDate: a.exDate, amount: a.amount, currency: a.currency }] : [])),
            read: windows?.get(p.securityId),
            reported,
          });
          if (r.status === "waiting") {
            notYet += 1;
            continue;
          }
          await ledger.recordResolution(p.id, r);
          done += 1;
        }
        return { added: newOnes, resolved: done, waiting: notYet, results: reportedNow };
      });
      added += result.added;
      resolved += result.resolved;
      waiting += result.waiting;
      results += result.results;
    }
    return { day, added, resolved, waiting, results };
  };
}
