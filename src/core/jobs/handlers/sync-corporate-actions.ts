import { addDays, isBefore, plainDate, type PlainDate } from "@/core/finance";
import type { CorporateActionsRepository, CorporateActionSyncTarget } from "@/core/db/repositories/corporate-actions";
import { ProviderError, type CorporateActionsProvider } from "@/core/marketdata";
import { MARKET_FUNDS } from "@/core/portfolio";
import { PermanentJobError, type JobHandler } from "../runner";
import { isFollowedExchange } from "@/core/marketdata/exchanges";
import { eodhdSymbol, isSunday } from "./sync-prices";

export const SYNC_CORPORATE_ACTIONS_JOB = "sync-corporate-actions";

/**
 * EODHD's free plan allows 20 calls a day and the price sync uses up to 18 on
 * weekdays. On Sunday mornings (Sydney) the price sync has nothing new to
 * fetch, so this job runs then: two calls (dividends, splits) per security.
 */
export const CORPORATE_ACTION_CALLS_PER_RUN = 14;
/** Days re-read before the last checked day, so late or corrected entries are picked up. */
export const CORPORATE_ACTION_OVERLAP_DAYS = 30;
/** A security checked this recently is skipped. */
export const CORPORATE_ACTION_RECHECK_DAYS = 6;

/** The days to read: from the first trade (first time) or 30 days before the last check, to yesterday. */
export function corporateActionRange(target: Pick<CorporateActionSyncTarget, "firstTradeDate" | "checkedTo">, day: PlainDate): { from: PlainDate; to: PlainDate } {
  const from = target.checkedTo ? addDays(target.checkedTo, -CORPORATE_ACTION_OVERLAP_DAYS) : target.firstTradeDate;
  return { from, to: addDays(day, -1) };
}

type Outcome = { status: "stored"; symbol: string; from: PlainDate; actions: number; written: number } | { status: "failed"; symbol: string; reason: string };

/**
 * Weekly job (issue #170): stores dividends and splits for every security
 * anyone has traded, least recently checked first, then for those with an
 * unexplained price jump (D-119) or something to measure (D-120, D-121),
 * within the call budget. Used to flag ledger
 * entries that look missing and to measure returns across a split; never
 * changes the ledger.
 */
export function syncCorporateActionsHandler(deps: {
  provider: () => CorporateActionsProvider;
  actions: Pick<CorporateActionsRepository, "syncTargets" | "upsert" | "markChecked">;
  providerId: string;
  callsPerRun?: number;
  /** Run on any day (tests and hand-run checks); otherwise Sundays only. */
  anyDay?: boolean;
  now?: () => Date;
}): JobHandler {
  return async (ctx) => {
    const payload = ctx.job.payload as { day?: unknown } | null;
    if (typeof payload?.day !== "string") throw new PermanentJobError("sync-corporate-actions payload needs a day (YYYY-MM-DD)");
    const day = plainDate(payload.day);
    if (!deps.anyDay && !isSunday(day)) return { day, skipped: "Runs on Sundays, when the price sync leaves the provider's daily calls free." };

    let provider: CorporateActionsProvider;
    try {
      provider = deps.provider();
    } catch (error) {
      if (error instanceof ProviderError && error.kind === "unauthorised") throw new PermanentJobError(error.message);
      throw error;
    }
    const now = deps.now?.() ?? new Date();
    const targets = await deps.actions.syncTargets(deps.providerId, MARKET_FUNDS);
    const recheckFrom = addDays(day, -CORPORATE_ACTION_RECHECK_DAYS);
    const due = targets.filter((t) => t.checkedTo === null || !isBefore(recheckFrom, t.checkedTo));
    const budget = deps.callsPerRun ?? CORPORATE_ACTION_CALLS_PER_RUN;
    const results: Record<string, Outcome> = {};
    const noSymbol: string[] = [];
    let calls = 0;
    let limited = false;

    for (const target of due) {
      const symbol = isFollowedExchange(target.exchangeCode) ? eodhdSymbol(target) : null;
      if (!symbol) {
        noSymbol.push(`${target.exchangeCode}:${target.ticker}`);
        continue;
      }
      if (calls + 2 > budget || limited) break;
      calls += 2;
      const range = corporateActionRange(target, day);
      results[symbol] = await ctx.step(target.securityId, async (): Promise<Outcome> => {
        try {
          const result = await provider.getCorporateActions({ provider: deps.providerId, symbol }, range);
          const written = await deps.actions.upsert(target.securityId, result.data, result);
          // Not marked for an untraded one: it is read again while there is a reason to, and from its first trade if it is ever bought.
          if (target.traded) await deps.actions.markChecked(target.securityId, deps.providerId, range.to, now);
          return { status: "stored", symbol, from: range.from, actions: result.data.length, written };
        } catch (error) {
          if (!(error instanceof ProviderError)) throw error;
          return { status: "failed", symbol, reason: error.kind };
        }
      });
      const outcome = results[symbol];
      if (outcome?.status === "failed" && outcome.reason === "rate_limited") limited = true;
    }

    const fetched = Object.keys(results).length;
    return { day, securities: targets.length, upToDate: targets.length - due.length, fetched, waiting: due.length - fetched - noSymbol.length, rateLimited: limited, noSymbol, results };
  };
}
