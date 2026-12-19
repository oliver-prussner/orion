import type { SharedEventsRepository } from "@/core/db/repositories/events";
import type { FinancialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { dateInTimeZone } from "@/core/finance";
import { ProviderError } from "@/core/marketdata";
import {
  announcementEvents,
  CREDIT_RESERVE,
  FINANCIAL_FILINGS_PROVIDER_ID,
  selectTracked,
  syncDecision,
  sydneyClock,
  type FilingsPage,
  type ListOptions,
  type MatchedAnnouncement,
  type ResolvedCompany,
  type CreditStatus,
} from "@/core/sources/financial-filings";
import type { JobHandler } from "../runner";

export const SYNC_ASX_ANNOUNCEMENTS_JOB = "sync-asx-announcements";
/** Symbol recorded when the provider has no single matching company, so the ticker is not looked up (and paid for) again. */
export const UNMATCHED_SYMBOL = "unmatched";
/** First run, or after a long gap: look back this far. */
const FIRST_LOOKBACK_MS = 3 * 24 * 3600 * 1000;
/** Most companies resolved in one run (1 credit each). */
const RESOLVE_PER_RUN = 10;

/**
 * ASX announcements for every ASX security Orion uses (D-042), from
 * FinancialFilings. Resolves each security's provider company once (stored in
 * security_identifiers), lists AU filings released since the newest stored one
 * and records the tracked companies' ones as events. Respects the credit plan:
 * runs only in the planned Sydney hours and stops at the reserve.
 */
export function syncAsxAnnouncementsHandler(deps: {
  apiKey: () => string;
  list: (apiKey: string, options: ListOptions) => Promise<FilingsPage>;
  resolve: (apiKey: string, ticker: string, country: string) => Promise<{ company: ResolvedCompany | null; credits: CreditStatus }>;
  statements: Pick<FinancialStatementsRepository, "syncTargets" | "recordSymbol">;
  events: Pick<SharedEventsRepository, "record" | "latestPublishedAt">;
  now?: () => Date;
}): JobHandler {
  return async (ctx) => {
    const now = deps.now?.() ?? new Date();
    const decision = syncDecision(sydneyClock(now), null);
    if (!decision.run) return { status: "skipped", reason: decision.reason };
    const apiKey = deps.apiKey();
    if (!apiKey) return { status: "skipped", reason: "FINANCIAL_FILINGS_API_KEY is not set" };
    const targets = await deps.statements.syncTargets(FINANCIAL_FILINGS_PROVIDER_ID, ["ASX"]);
    if (targets.length === 0) return { status: "skipped", reason: "no ASX securities in use" };
    const today = dateInTimeZone(now, "Australia/Sydney");

    try {
      const resolved = await ctx.step("resolve-companies", async () => {
        let count = 0;
        let remaining: number | null = null;
        for (const t of targets.filter((x) => x.symbol === null).slice(0, RESOLVE_PER_RUN)) {
          if (remaining !== null && remaining <= CREDIT_RESERVE) break;
          const { company, credits } = await deps.resolve(apiKey, t.ticker, "AU");
          remaining = credits.monthlyRemaining;
          await deps.statements.recordSymbol(t.securityId, FINANCIAL_FILINGS_PROVIDER_ID, company ? String(company.id) : UNMATCHED_SYMBOL, today);
          count++;
        }
        return { count, remaining };
      });
      const after = await deps.statements.syncTargets(FINANCIAL_FILINGS_PROVIDER_ID, ["ASX"]);
      const tracked = after.filter((t) => t.symbol && /^\d+$/.test(t.symbol)).map((t) => ({ securityId: t.securityId, providerCompanyId: Number(t.symbol), isins: [] }));
      if (tracked.length === 0) return { status: "skipped", reason: "no ASX security matched to a FinancialFilings company yet", resolved: resolved.count };

      const since = (await deps.events.latestPublishedAt(FINANCIAL_FILINGS_PROVIDER_ID)) ?? new Date(now.getTime() - FIRST_LOOKBACK_MS);
      // Resume a minute early: the provider's time filter is inclusive and duplicates are dropped by provider id.
      const releasedFrom = new Date(Math.max(since.getTime() - 60_000, now.getTime() - FIRST_LOOKBACK_MS));
      return await ctx.step(`list-from-${releasedFrom.toISOString()}`, async () => {
        const matched: MatchedAnnouncement[] = [];
        let cursor: string | undefined;
        let pages = 0;
        let remaining = resolved.remaining;
        do {
          if (remaining !== null && remaining <= CREDIT_RESERVE) break;
          const page = await deps.list(apiKey, { countries: ["AU"], releasedFrom, cursor });
          pages++;
          remaining = page.credits.monthlyRemaining;
          matched.push(...selectTracked(page.announcements, tracked));
          cursor = page.nextCursor ?? undefined;
        } while (cursor && pages < decision.maxPages);
        const added = await deps.events.record(FINANCIAL_FILINGS_PROVIDER_ID, announcementEvents(matched));
        return { status: "stored", resolved: resolved.count, pages, matched: matched.length, added, creditsRemaining: remaining, complete: !cursor };
      });
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      return { status: "failed", reason: error.kind };
    }
  };
}
