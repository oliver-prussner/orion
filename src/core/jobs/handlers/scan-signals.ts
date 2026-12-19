import { plainDate } from "@/core/finance";
import type { IdeasRepository } from "@/core/db/repositories/ideas";
import type { PricesRepository } from "@/core/db/repositories/prices";
import type { ValuationsRepository } from "@/core/db/repositories/valuations";
import { priceBelowBearCaseSignal } from "@/core/research/signals";
import { PermanentJobError, type JobHandler } from "../runner";

export const SCAN_SIGNALS_JOB = "scan-signals";

/**
 * Daily job (intelligence design Phase 1, issue #203): runs the signal rules
 * Orion has data for and records what fires, opening an idea with a first card
 * where the security is not yet an idea. v1 has one rule with data in Orion:
 * the last stored close below the bear value of the latest valuation (once per
 * valuation version). Rules on ASX notices, 4C/5B reports and short positions
 * are in core/research/signals and get wired as those sources are stored.
 * No provider calls.
 */
export function scanSignalsHandler(deps: {
  users: () => Promise<string[]>;
  valuationsFor: (userId: string) => Pick<ValuationsRepository, "latestBearValues">;
  ideasFor: (userId: string) => Pick<IdeasRepository, "recordSignal">;
  prices: Pick<PricesRepository, "latestCloses">;
}): JobHandler {
  return async (ctx) => {
    const payload = ctx.job.payload as { day?: unknown } | null;
    if (typeof payload?.day !== "string") throw new PermanentJobError("scan-signals payload needs a day (YYYY-MM-DD)");
    const day = plainDate(payload.day);
    let recorded = 0;
    let opened = 0;
    for (const userId of await deps.users()) {
      const r = await ctx.step(userId, async () => {
        const bears = await deps.valuationsFor(userId).latestBearValues();
        const closes = await deps.prices.latestCloses([...bears.keys()], day);
        const ideas = deps.ideasFor(userId);
        let rec = 0;
        let open = 0;
        for (const [securityId, v] of bears) {
          const close = closes.get(securityId);
          // A close in another currency than the valuation is not comparable; skip rather than convert silently.
          if (!close || close.currency !== v.currency) continue;
          const signal = priceBelowBearCaseSignal({
            price: close.close,
            priceOn: close.date,
            bearValue: v.bearValue,
            currency: v.currency,
            valuationLabel: `valuation version ${v.versionNumber} (${v.asOf})`,
            qualityScore: null,
          });
          if (!signal) continue;
          const out = await ideas.recordSignal(securityId, signal, `valuation:${v.versionId}`, day);
          if (out.recorded) rec += 1;
          if (out.openedIdea) open += 1;
        }
        return { rec, open };
      });
      recorded += r.rec;
      opened += r.open;
    }
    return { day, recorded, opened };
  };
}
