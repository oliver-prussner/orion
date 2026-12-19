import type { ProviderEvent, SharedEventsRepository } from "@/core/db/repositories/events";
import { addDays, dateInTimeZone, type PlainDate } from "@/core/finance";
import { ProviderError, RBA_CASH_RATE_PROVIDER_ID, RBA_F1_URL, cashRateChanges, type ProviderResult, type SeriesPoint } from "@/core/marketdata";
import type { JobHandler } from "../runner";

export const SYNC_MACRO_RELEASES_JOB = "sync-macro-releases";
/** On a first run, changes older than this are not recorded. */
export const MACRO_LOOKBACK_DAYS = 400;

/** Cash rate changes since `since` as market-wide events (no security links). */
export function cashRateEvents(points: readonly SeriesPoint[], since: PlainDate): ProviderEvent[] {
  return cashRateChanges(points)
    .filter((c) => c.date >= since)
    .map((c) => {
      const up = c.to.gt(c.from);
      return {
        externalId: `cash-rate:${c.date}`,
        kind: "macro_release",
        category: "other",
        occurredOn: c.date,
        publishedAt: null,
        title: `RBA cash rate target ${up ? "raised" : "cut"} to ${c.to.toFixed(2)}% (from ${c.from.toFixed(2)}%)`,
        materiality: "material",
        url: "https://www.rba.gov.au/statistics/cash-rate/",
        details: { series: "Cash rate target", from: c.from.toString(), to: c.to.toString(), changePoints: c.to.minus(c.from).toString() },
        securityIds: [],
      };
    });
}

/**
 * Daily job (issue #199): the RBA cash rate target as macro events. One free
 * request a day; each change is stored once (by its date).
 */
export function syncMacroReleasesHandler(deps: {
  fetchCashRate: () => Promise<ProviderResult<SeriesPoint[]>>;
  events: Pick<SharedEventsRepository, "record">;
  now?: () => Date;
}): JobHandler {
  return async (ctx) =>
    ctx.step("cash-rate", async () => {
      const since = addDays(dateInTimeZone(deps.now?.() ?? new Date(), "Australia/Sydney"), -MACRO_LOOKBACK_DAYS);
      let result: ProviderResult<SeriesPoint[]>;
      try {
        result = await deps.fetchCashRate();
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        return { status: "failed", reason: error.kind, source: RBA_F1_URL };
      }
      const items = cashRateEvents(result.data, since);
      const added = await deps.events.record(RBA_CASH_RATE_PROVIDER_ID, items);
      return { status: "stored", latest: result.data.at(-1)?.date ?? null, changes: items.length, added };
    });
}
