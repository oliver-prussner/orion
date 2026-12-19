import { addDays, plainDate, type PlainDate } from "@/core/finance";
import type { EventsRepository } from "@/core/db/repositories/events";
import type { ScoreRunsRepository } from "@/core/db/repositories/score-runs";
import { ASIC_SHORTS_PROVIDER_ID } from "@/core/marketdata";
import type { IdeasRepository } from "@/core/db/repositories/ideas";
import type { PricesRepository } from "@/core/db/repositories/prices";
import type { ValuationsRepository } from "@/core/db/repositories/valuations";
import { priceBelowBearCaseSignal, shortInterestSignal, SIGNAL_THRESHOLDS, type ShortPosition } from "@/core/research/signals";
import { PermanentJobError, type JobHandler } from "../runner";

export const SCAN_SIGNALS_JOB = "scan-signals";

/**
 * Daily job (intelligence design Phase 1, issue #203): runs the signal rules
 * Orion has data for and records what fires, opening an idea with a first card
 * where the security is not yet an idea. Rules with data in Orion: the last
 * stored close below the bear value of the latest valuation (once per
 * valuation version; needs a quality score of 65+ once one has been run), and
 * short interest turning (ASIC short position events, once per report date).
 * Rules on ASX notices and 4C/5B reports are in core/research/signals and get
 * wired as those sources are stored.
 * No provider calls.
 */
export function scanSignalsHandler(deps: {
  users: () => Promise<string[]>;
  valuationsFor: (userId: string) => Pick<ValuationsRepository, "latestBearValues">;
  ideasFor: (userId: string) => Pick<IdeasRepository, "recordSignal">;
  prices: Pick<PricesRepository, "latestCloses">;
  /** Latest quality score per security (score runs, D-041). */
  scoresFor?: (userId: string) => Pick<ScoreRunsRepository, "latestBySecurity">;
  /** Short position events the user can see (ASIC, issue #199). */
  eventsFor?: (userId: string) => Pick<EventsRepository, "between">;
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
        const scores = deps.scoresFor ? await deps.scoresFor(userId).latestBySecurity([...bears.keys()]) : new Map();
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
            qualityScore: qualityOf(scores.get(securityId)?.quality),
          });
          if (!signal) continue;
          const out = await ideas.recordSignal(securityId, signal, `valuation:${v.versionId}`, day);
          if (out.recorded) rec += 1;
          if (out.openedIdea) open += 1;
        }
        for (const [securityId, series] of deps.eventsFor ? await shortSeries(deps.eventsFor(userId), day) : new Map<string, ShortPosition[]>()) {
          const signal = shortInterestSignal(series);
          if (!signal) continue;
          const out = await ideas.recordSignal(securityId, signal, `asic:${series.at(-1)!.on}`, day);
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

/** A quality score run's total as a whole number, or null when none has been run or evidence was insufficient. */
function qualityOf(run: { total: { toNumber(): number } | null } | undefined): number | null {
  return run?.total ? run.total.toNumber() : null;
}

/** ASIC short position events of the look-back window, per security, oldest first. */
async function shortSeries(events: Pick<EventsRepository, "between">, day: PlainDate): Promise<Map<string, ShortPosition[]>> {
  const rows = await events.between(addDays(day, -SIGNAL_THRESHOLDS.shortLookbackDays), day);
  const out = new Map<string, ShortPosition[]>();
  for (const e of rows) {
    if (e.kind !== "short_position" || e.source !== ASIC_SHORTS_PROVIDER_ID || typeof e.details.percent !== "string") continue;
    // ASIC publishes about three business days late; Orion knew it when the row was stored.
    const point: ShortPosition = { on: e.occurredOn, percent: e.details.percent, publishedOn: plainDate(e.retrievedAt.toISOString().slice(0, 10)) };
    for (const s of e.securities) out.set(s.id, [...(out.get(s.id) ?? []), point]);
  }
  for (const series of out.values()) series.sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0));
  return out;
}
