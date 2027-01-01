import type { ProviderEvent, SharedEventsRepository } from "@/core/db/repositories/events";
import type { FinancialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { dateInTimeZone, shortInterestChange, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import { ASIC_SHORTS_CREDIT, ASIC_SHORTS_PROVIDER_ID, ProviderError, type ProviderResult, type ShortPositionReport } from "@/core/marketdata";
import { monthAgoDay, shareMoves } from "@/core/marketdata/asx-share-counts";
import type { JobHandler } from "../runner";

export const SYNC_SHORT_POSITIONS_JOB = "sync-short-positions";

function pct(value: string): string {
  return `${toDecimal(value).toFixed(2)}%`;
}

/**
 * Turns one day's ASIC report into events for the ASX securities in use:
 * a first sighting, or a change big enough under `shortInterestChange`.
 * `previous` holds the percentage last recorded for each security.
 */
export function shortPositionEvents(
  report: ShortPositionReport,
  targets: readonly { securityId: string; ticker: string }[],
  previous: ReadonlyMap<string, string>,
): ProviderEvent[] {
  const byCode = new Map(report.positions.map((p) => [p.code, p]));
  const out: ProviderEvent[] = [];
  for (const t of targets) {
    const position = byCode.get(t.ticker.toUpperCase());
    if (!position) continue;
    const before = previous.get(t.securityId) ?? null;
    const change = shortInterestChange(before, position.percent);
    if (!change) continue;
    const now = position.percent.toString();
    const title =
      change.direction === "first"
        ? `Short position ${pct(now)} of shares`
        : `Short position ${change.direction} to ${pct(now)} of shares (from ${pct(before!)})`;
    out.push({
      externalId: `${report.tradeDate}:${position.code}`,
      kind: "short_position",
      category: "ownership",
      occurredOn: report.tradeDate,
      publishedAt: null,
      title,
      materiality: change.materiality,
      url: report.url,
      details: {
        code: position.code,
        percent: now,
        previousPercent: before,
        changePoints: change.changePoints?.toString() ?? null,
        reportedShort: position.reportedShort.toString(),
        inIssue: position.inIssue.toString(),
        credit: ASIC_SHORTS_CREDIT,
      },
      securityIds: [t.securityId],
    });
  }
  return out;
}

const millionShares = (v: Decimal) => `${v.dividedBy(1_000_000).toFixed(1)} million`;

/**
 * Listed share counts that moved (D-183), from the same file: a share issue, a
 * large buy-back or a split shows here within days, also while no source of
 * ASX announcements can be read.
 */
export function shareMoveEvents(
  report: ShortPositionReport,
  older: ShortPositionReport,
  targets: readonly { securityId: string; ticker: string }[],
  told: ReadonlyMap<string, { shares: Decimal; on: PlainDate }>,
): ProviderEvent[] {
  const byTicker = new Map(targets.map((t) => [t.ticker.toUpperCase(), t.securityId]));
  return shareMoves([...byTicker.keys()], report, older, told).map((m) => {
    const up = m.change.greaterThan(0);
    const what = m.split ? `a share ${up ? "split" : "consolidation"} by the look of it` : up ? "new shares were issued" : "shares were cancelled, as after a buy-back";
    return {
      externalId: `shares:${m.ticker}:${m.shares.toString()}`,
      kind: "public_record",
      category: "capital",
      occurredOn: report.tradeDate,
      publishedAt: null,
      title: `Shares on the ASX ${up ? "up" : "down"} ${m.change.abs().times(100).toFixed(1)}% to ${millionShares(m.shares)} since ${shortDay(m.beforeOn)}: ${what}`,
      materiality: m.large ? "material" : "notable",
      url: report.url,
      details: { record: "share_count", code: m.ticker, shares: m.shares.toString(), sharesBefore: m.before.toString(), beforeOn: m.beforeOn, up, split: m.split, credit: ASIC_SHORTS_CREDIT },
      securityIds: [byTicker.get(m.ticker)!],
    };
  });
}

const SHORT_DAY = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "long", timeZone: "UTC" });
const shortDay = (day: PlainDate) => SHORT_DAY.format(new Date(`${day}T00:00:00Z`));

/**
 * Daily job (issue #199): reads ASIC's newest short position report (one free
 * file, about three business days late) and records changes for ASX
 * securities ollie holds, watches or researches. One file a day, so at most a
 * few requests per run (days not yet published return 404 and are skipped).
 */
export function syncShortPositionsHandler(deps: {
  fetchLatest: (today: PlainDate) => Promise<ProviderResult<ShortPositionReport> | null>;
  statements: Pick<FinancialStatementsRepository, "syncTargets">;
  events: Pick<SharedEventsRepository, "record" | "latestBySecurity">;
  now?: () => Date;
}): JobHandler {
  return async (ctx) => {
    const targets = await deps.statements.syncTargets(ASIC_SHORTS_PROVIDER_ID, ["ASX"]);
    if (targets.length === 0) return { status: "skipped", reason: "no ASX securities in use" };
    const today = dateInTimeZone(deps.now?.() ?? new Date(), "Australia/Sydney");
    return ctx.step("latest-report", async () => {
      let result: ProviderResult<ShortPositionReport> | null;
      try {
        result = await deps.fetchLatest(today);
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        return { status: "failed", reason: error.kind };
      }
      if (!result) return { status: "no-report", securities: targets.length };
      const last = await deps.events.latestBySecurity(
        ASIC_SHORTS_PROVIDER_ID,
        "short_position",
        targets.map((t) => t.securityId),
      );
      const previous = new Map<string, string>();
      for (const [securityId, row] of last) {
        // A report already recorded for this day (a rerun) must not count as "previous".
        if (row.occurredOn >= result.data.tradeDate) continue;
        if (typeof row.details.percent === "string") previous.set(securityId, row.details.percent);
      }
      const items = shortPositionEvents(result.data, targets, previous);
      const added = await deps.events.record(ASIC_SHORTS_PROVIDER_ID, items);
      return { status: "stored", tradeDate: result.data.tradeDate, securities: targets.length, reported: items.length, added, shareCounts: await recordShareMoves(result.data, today) };
    });

    async function recordShareMoves(report: ShortPositionReport, today: PlainDate) {
      let older: ProviderResult<ShortPositionReport> | null;
      try {
        older = await deps.fetchLatest(monthAgoDay(today));
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        return { status: "failed", reason: error.kind };
      }
      if (!older) return { status: "no-report" };
      const told = new Map<string, { shares: Decimal; on: PlainDate }>();
      const last = await deps.events.latestBySecurity(ASIC_SHORTS_PROVIDER_ID, "public_record", targets.map((t) => t.securityId));
      for (const t of targets) {
        const row = last.get(t.securityId);
        if (typeof row?.details.shares === "string") told.set(t.ticker.toUpperCase(), { shares: toDecimal(row.details.shares), on: row.occurredOn });
      }
      const moves = shareMoveEvents(report, older.data, targets, told);
      return { status: "stored", moved: moves.length, added: await deps.events.record(ASIC_SHORTS_PROVIDER_ID, moves) };
    }
  };
}
