import { addDays, addMonths, dateInTimeZone } from "@/core/finance";
import type { FinancialStatementsRepository, StatementSyncTarget } from "@/core/db/repositories/financial-statements";
import { paddedCik, ProviderError, SEC_COMPANY_FACTS_KEY_PREFIX, SEC_LINES_CHANGED_AT, SEC_PROVIDER_ID, secTicker, type SecEdgarProvider } from "@/core/marketdata";
import type { JobHandler } from "../runner";

export const SYNC_STATEMENTS_JOB = "sync-statements";

/** US listings, whose annual statements SEC EDGAR publishes free. */
export const SEC_EXCHANGES = ["NASDAQ", "NYSE"] as const;
/** SEC allows 10 requests a second; a run stays far below that. */
export const STATEMENT_CALLS_PER_RUN = 25;
/** A 10-K is due 60 to 90 days after the year end; look from 60 days. */
export const ANNUAL_REPORT_LAG_DAYS = 60;
/** A quarterly report is due 40 to 45 days after the quarter ends, and many come sooner; look from 25 days (D-109). */
export const QUARTERLY_REPORT_LAG_DAYS = 25;
/** While a new annual report is expected but not yet filed, look again after this many days. */
export const RECHECK_DAYS = 14;
/** Re-read at least this often anyway, for restatements. */
export const BACKSTOP_DAYS = 180;

type Outcome = { status: "stored"; cik: string; statements: number } | { status: "failed"; cik: string; reason: string; detail: string };

/**
 * Whether to fetch a company's statements now. Each SEC response is several
 * megabytes and is kept in the raw store, so statements are read when a new
 * annual report is due (ARCHITECTURE §6: fundamentals refreshed after results),
 * not every day: never stored; a new year's 10-K is due (60 days after the
 * next year end) and not looked for in the last 14 days; for a company that
 * reports quarters, the same once the next quarter's report can be out
 * (D-109); Orion has learnt to read more lines since; or 180 days since.
 */
export function statementsDue(target: Pick<StatementSyncTarget, "lastRetrievedAt" | "latestAnnualPeriodEnd" | "latestQuarterEnd">, now: Date): boolean {
  if (target.lastRetrievedAt === null) return true;
  if (target.lastRetrievedAt < SEC_LINES_CHANGED_AT && now >= SEC_LINES_CHANGED_AT) return true;
  const daysSince = (now.getTime() - target.lastRetrievedAt.getTime()) / (24 * 60 * 60 * 1000);
  if (daysSince >= BACKSTOP_DAYS) return true;
  if (target.latestAnnualPeriodEnd === null) return daysSince >= RECHECK_DAYS;
  if (daysSince < RECHECK_DAYS) return false;
  const today = dateInTimeZone(now, "UTC");
  if (target.latestQuarterEnd) {
    const latest = target.latestQuarterEnd > target.latestAnnualPeriodEnd ? target.latestQuarterEnd : target.latestAnnualPeriodEnd;
    if (today >= addDays(addMonths(latest, 3), QUARTERLY_REPORT_LAG_DAYS)) return true;
  }
  return today >= addDays(addMonths(target.latestAnnualPeriodEnd, 12), ANNUAL_REPORT_LAG_DAYS);
}

/**
 * Daily job: stores US companies' annual statements and quarterly income from SEC EDGAR for every
 * security someone holds, watches, researches, values, compares, uses as a
 * peer or has as an open idea. A security's CIK comes from SEC's ticker list the first time and is
 * kept, as ten digits, as its `sec-edgar` identifier. ASX statements have no free source
 * (D-015), so ASX securities are left out.
 */
export function syncStatementsHandler(deps: {
  provider: () => Pick<SecEdgarProvider, "getFinancialStatements" | "getCikByTicker">;
  statements: Pick<FinancialStatementsRepository, "syncTargets" | "recordSymbol" | "upsert">;
  /** Stores years an earlier import of a company report wrongly skipped. */
  storeSkippedYears?: (now: Date) => Promise<{ files: number; statementsWritten: number }>;
  callsPerRun?: number;
  now?: () => Date;
}): JobHandler {
  return async (ctx) => {
    const now = deps.now?.() ?? new Date();
    const reportYearsStored = await deps.storeSkippedYears?.(now);
    const provider = deps.provider();
    const targets = await deps.statements.syncTargets(SEC_PROVIDER_ID, SEC_EXCHANGES, { rawRequestKeyPrefix: SEC_COMPANY_FACTS_KEY_PREFIX, includeIdeas: true });
    const due = targets.filter((t) => statementsDue(t, now));
    const budget = deps.callsPerRun ?? STATEMENT_CALLS_PER_RUN;

    // CIKs for securities that have none yet: one call for SEC's whole ticker list.
    const ciks = new Map(due.flatMap((t) => (t.symbol ? [[t.securityId, t.symbol] as const] : [])));
    const notListed: string[] = [];
    if (due.some((t) => !t.symbol)) {
      const list = await ctx.step("cik-list", async () => Object.fromEntries((await provider.getCikByTicker()).data));
      const today = dateInTimeZone(now, "UTC");
      for (const t of due.filter((d) => !d.symbol)) {
        const listed = list[secTicker(t.ticker)];
        const cik = listed ? paddedCik(listed) : undefined;
        if (!cik) {
          notListed.push(`${t.exchangeCode}:${t.ticker}`);
          continue;
        }
        await deps.statements.recordSymbol(t.securityId, SEC_PROVIDER_ID, cik, today);
        ciks.set(t.securityId, cik);
      }
    }

    const results: Record<string, Outcome> = {};
    let calls = 0;
    let limited = false;
    for (const target of due) {
      const cik = ciks.get(target.securityId);
      if (!cik) continue;
      if (calls >= budget || limited) break;
      calls++;
      const key = `${target.exchangeCode}:${target.ticker}`;
      results[key] = await ctx.step(target.securityId, async (): Promise<Outcome> => {
        try {
          const result = await provider.getFinancialStatements({ provider: SEC_PROVIDER_ID, symbol: cik });
          return { status: "stored", cik, statements: await deps.statements.upsert(target.securityId, result.data, result) };
        } catch (error) {
          if (!(error instanceof ProviderError)) throw error;
          return { status: "failed", cik, reason: error.kind, detail: error.message };
        }
      });
      if (results[key]?.status === "failed" && results[key].reason === "rate_limited") limited = true;
    }

    const fetched = Object.keys(results).length;
    return {
      securities: targets.length,
      upToDate: targets.length - due.length,
      fetched,
      waiting: due.length - fetched - notListed.length,
      rateLimited: limited,
      notListedBySec: notListed,
      results,
      ...(reportYearsStored?.files ? { reportYearsStored } : {}),
    };
  };
}
