import type { ProviderEvent, SharedEventsRepository } from "@/core/db/repositories/events";
import { addDays, dateInTimeZone, type PlainDate } from "@/core/finance";
import {
  ABS_HEADLINE_SERIES,
  ABS_PROVIDER_ID,
  ProviderError,
  RBA_CASH_RATE_PROVIDER_ID,
  RBA_F1_URL,
  cashRateChanges,
  type AbsObservation,
  type AbsSeries,
  type ProviderResult,
  type SeriesPoint,
} from "@/core/marketdata";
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

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const QUARTER_NAMES: Record<string, string> = { Q1: "March", Q2: "June", Q3: "September", Q4: "December" };

/** "2026-10" reads "October 2026"; "2026-Q3" reads "September quarter 2026" (the ABS's own naming). */
export function absPeriodLabel(period: string): string {
  const [year, part] = period.split("-");
  if (part?.startsWith("Q")) return `${QUARTER_NAMES[part] ?? part} quarter ${year}`;
  return `${MONTH_NAMES[Number(part) - 1] ?? part} ${year}`;
}

/**
 * The newest figure of an ABS headline series as a market-wide event, stored
 * once per period. The ABS gives no release time in the data, so the event is
 * dated the day Orion first saw the figure (`today`, Sydney).
 */
export function absReleaseEvent(series: AbsSeries, observations: readonly AbsObservation[], today: PlainDate, readFrom: "abs" | "rba" = "abs"): ProviderEvent | null {
  const [latest, previous] = observations;
  if (!latest) return null;
  const shown = (o: AbsObservation) => o.value.toFixed(1);
  return {
    externalId: `abs:${series.id}:${latest.period}`,
    kind: "macro_release",
    category: "other",
    occurredOn: today,
    publishedAt: null,
    title: `${series.label} ${shown(latest)}${series.measure.startsWith("%") ? "" : " "}${series.measure}, ${absPeriodLabel(latest.period)}${previous ? ` (previous ${shown(previous)}${series.measure.startsWith("%") ? "%" : ""})` : ""}`,
    materiality: "notable",
    url: series.url,
    details: { series: series.label, flow: series.flow, dimensions: series.dimensions, period: latest.period, value: latest.value.toString(), previousPeriod: previous?.period ?? null, previousValue: previous?.value.toString() ?? null, firstSeenOn: today, ...(readFrom === "rba" ? { readFrom: "Reserve Bank of Australia, statistical tables" } : {}) },
    securityIds: [],
  };
}

/**
 * Daily job (issue #199): the RBA cash rate target and the ABS headline
 * releases (CPI, unemployment, GDP, wages) as macro events. Five free requests
 * a day; each cash rate change and each ABS period is stored once.
 */
export function syncMacroReleasesHandler(deps: {
  fetchCashRate: () => Promise<ProviderResult<SeriesPoint[]>>;
  fetchAbs?: (series: AbsSeries) => Promise<ProviderResult<AbsObservation[]>>;
  /** The same figures from the RBA's tables, asked only when the ABS fails (D-163). */
  fetchRbaCopy?: (series: AbsSeries) => Promise<ProviderResult<AbsObservation[]>>;
  events: Pick<SharedEventsRepository, "record">;
  now?: () => Date;
}): JobHandler {
  return async (ctx) => {
    const today = dateInTimeZone(deps.now?.() ?? new Date(), "Australia/Sydney");
    const cashRate = await ctx.step("cash-rate", async () => {
      const since = addDays(today, -MACRO_LOOKBACK_DAYS);
      let result: ProviderResult<SeriesPoint[]>;
      try {
        result = await deps.fetchCashRate();
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        return { status: "failed", reason: error.kind, detail: error.message, source: RBA_F1_URL };
      }
      const items = cashRateEvents(result.data, since);
      const added = await deps.events.record(RBA_CASH_RATE_PROVIDER_ID, items);
      return { status: "stored", latest: result.data.at(-1)?.date ?? null, changes: items.length, added };
    });
    const abs: Record<string, unknown> = {};
    for (const series of deps.fetchAbs ? ABS_HEADLINE_SERIES : []) {
      abs[series.id] = await ctx.step(`abs:${series.id}`, async () => {
        try {
          const result = await deps.fetchAbs!(series);
          const event = absReleaseEvent(series, result.data, today);
          const added = event ? await deps.events.record(ABS_PROVIDER_ID, [event]) : 0;
          return { status: "stored", period: result.data[0]?.period ?? null, added };
        } catch (error) {
          if (!(error instanceof ProviderError)) throw error;
          const failed = { status: "failed", reason: error.kind, detail: error.message };
          if (!deps.fetchRbaCopy) return failed;
          try {
            const copy = await deps.fetchRbaCopy(series);
            const event = absReleaseEvent(series, copy.data, today, "rba");
            // The ABS's own id for the period, so the figure is stored once whichever is read first.
            const added = event ? await deps.events.record(ABS_PROVIDER_ID, [event]) : 0;
            return { status: "stored", period: copy.data[0]?.period ?? null, added, from: "rba", abs: error.kind };
          } catch (second) {
            if (!(second instanceof ProviderError)) throw second;
            return { ...failed, rba: second.message };
          }
        }
      });
    }
    return { cashRate, abs };
  };
}
