import type { SharedEventsRepository } from "@/core/db/repositories/events";
import type { FinancialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { dateInTimeZone, type PlainDate } from "@/core/finance";
import { ProviderError } from "@/core/marketdata";
import {
  announcementEvents,
  announcementKind,
  asxCodeFromIsin,
  CREDIT_RESERVE,
  FINANCIAL_FILINGS_PROVIDER_ID,
  selectSignalCandidates,
  selectTracked,
  type Announcement,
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
/**
 * Symbol recorded when the provider has no single matching company (index
 * funds, mostly), so the ticker is not looked up and paid for again. It names
 * the ticker because a provider's symbol is stored once a day only: a shared
 * word was kept for the first fund and dropped for the rest.
 */
export const unmatchedSymbol = (ticker: string) => `unmatched:${ticker}`;
/** First run: look back this far. */
const FIRST_LOOKBACK_MS = 3 * 24 * 3600 * 1000;
/**
 * After a pause, such as when the month's credits ran out: catch up this far.
 * The provider does not say when credits renew, so it covers a whole month's
 * wait and more (D-139). About 4 pages a trading day, 1 credit each.
 */
const CATCH_UP_MS = 45 * 24 * 3600 * 1000;
/** Most companies resolved in one run (1 credit each). */
const RESOLVE_PER_RUN = 10;
/** Most untracked ASX companies added per run from signal-relevant announcements (each costs a 1-credit lookup), D-048. */
export const NEW_CANDIDATES_PER_RUN = 5;

/** Adds untracked ASX companies seen in director-dealing, substantial-holder or takeover announcements (D-048). */
export interface CandidateDeps {
  /** Current security for each FinancialFilings company id already recorded. */
  readonly known: (companyIds: readonly string[]) => Promise<Map<string, string>>;
  /** Creates or finds the ASX listing and records its company id; returns the security id. */
  readonly add: (code: string, name: string, companyId: number, today: PlainDate) => Promise<string | null>;
}

/**
 * ASX announcements for every ASX security Orion uses (D-042), from
 * FinancialFilings. Resolves each security's provider company once (stored in
 * security_identifiers), lists AU filings released since the last one it read
 * and records the tracked companies' ones as events. Respects the credit plan:
 * runs only in the planned Sydney hours and stops at the reserve.
 */
export function syncAsxAnnouncementsHandler(deps: {
  apiKey: () => string;
  list: (apiKey: string, options: ListOptions) => Promise<FilingsPage>;
  resolve: (apiKey: string, ticker: string, country: string) => Promise<{ company: ResolvedCompany | null; credits: CreditStatus }>;
  statements: Pick<FinancialStatementsRepository, "syncTargets" | "recordSymbol">;
  events: Pick<SharedEventsRepository, "record" | "latestPublishedAt">;
  /** How far the last run that listed anything had read (its `readTo`); null when none says. */
  lastReadTo: () => Promise<Date | null>;
  /** Credits left this month, free to ask; null when the provider does not say. */
  creditsRemaining: (apiKey: string) => Promise<number | null>;
  /** Discovery candidates from the same pages; left out, untracked companies are dropped as before. */
  candidates?: CandidateDeps;
  now?: () => Date;
}): JobHandler {
  return async (ctx) => {
    const now = deps.now?.() ?? new Date();
    const planned = syncDecision(sydneyClock(now), null);
    if (!planned.run) return { status: "skipped", reason: planned.reason };
    const apiKey = deps.apiKey();
    if (!apiKey) return { status: "skipped", reason: "FINANCIAL_FILINGS_API_KEY is not set" };
    const targets = await deps.statements.syncTargets(FINANCIAL_FILINGS_PROVIDER_ID, ["ASX"]);
    if (targets.length === 0) return { status: "skipped", reason: "no ASX securities in use" };
    const today = dateInTimeZone(now, "Australia/Sydney");

    try {
      const decision = syncDecision(sydneyClock(now), await deps.creditsRemaining(apiKey));
      // Not a skip: news is being missed, and job health must say so (D-127).
      if (!decision.run) return decision.outOfCredits ? { status: "failed", reason: "out_of_credits", detail: decision.reason } : { status: "skipped", reason: decision.reason };
      const resolved = await ctx.step("resolve-companies", async () => {
        let count = 0;
        let remaining: number | null = null;
        for (const t of targets.filter((x) => x.symbol === null).slice(0, RESOLVE_PER_RUN)) {
          if (remaining !== null && remaining <= CREDIT_RESERVE) break;
          const { company, credits } = await deps.resolve(apiKey, t.ticker, "AU");
          remaining = credits.monthlyRemaining;
          await deps.statements.recordSymbol(t.securityId, FINANCIAL_FILINGS_PROVIDER_ID, company ? String(company.id) : unmatchedSymbol(t.ticker), today);
          count++;
        }
        return { count, remaining };
      });
      const after = await deps.statements.syncTargets(FINANCIAL_FILINGS_PROVIDER_ID, ["ASX"]);
      const tracked = after.filter((t) => t.symbol && /^\d+$/.test(t.symbol)).map((t) => ({ securityId: t.securityId, providerCompanyId: Number(t.symbol), isins: [] }));
      if (tracked.length === 0) return { status: "skipped", reason: "no ASX security matched to a FinancialFilings company yet", resolved: resolved.count };

      // Where the last run stopped reading, not only the last announcement it kept: a run can pass
      // hundreds of other companies' filings without keeping one, and would read them again for ever.
      const known = [await deps.events.latestPublishedAt(FINANCIAL_FILINGS_PROVIDER_ID), await deps.lastReadTo()].flatMap((d) => (d ? [d.getTime()] : []));
      const since = known.length > 0 ? Math.max(...known) : null;
      // Resume a minute early: the provider's time filter is inclusive and duplicates are dropped by provider id.
      const releasedFrom = new Date(since !== null ? Math.max(since - 60_000, now.getTime() - CATCH_UP_MS) : now.getTime() - FIRST_LOOKBACK_MS);
      return await ctx.step(`list-from-${releasedFrom.toISOString()}`, async () => {
        const matched: MatchedAnnouncement[] = [];
        const candidates: Announcement[] = [];
        const trackedIds = new Set(tracked.flatMap((t) => (t.providerCompanyId ? [t.providerCompanyId] : [])));
        let cursor: string | undefined;
        let pages = 0;
        let readTo = Math.max(releasedFrom.getTime(), since ?? 0);
        let remaining = resolved.remaining;
        do {
          if (remaining !== null && remaining <= CREDIT_RESERVE) break;
          const page = await deps.list(apiKey, { countries: ["AU"], releasedFrom, cursor });
          pages++;
          for (const a of page.announcements) readTo = Math.max(readTo, a.releasedAt.getTime());
          remaining = page.credits.monthlyRemaining;
          matched.push(...selectTracked(page.announcements, tracked));
          if (deps.candidates) candidates.push(...selectSignalCandidates(page.announcements, trackedIds));
          cursor = page.nextCursor ?? undefined;
        } while (cursor && pages < decision.maxPages);
        let newCompanies = 0;
        if (deps.candidates && candidates.length > 0) {
          const known = await deps.candidates.known([...new Set(candidates.map((a) => String(a.providerCompanyId)))]);
          const rejected = new Set<number>();
          for (const a of candidates) {
            if (rejected.has(a.providerCompanyId)) continue;
            let securityId = known.get(String(a.providerCompanyId));
            if (!securityId && newCompanies < NEW_CANDIDATES_PER_RUN && (remaining === null || remaining > CREDIT_RESERVE)) {
              const code = a.isins.map(asxCodeFromIsin).find((c) => c !== null);
              if (!code) continue;
              // Confirm the code with the provider's ticker lookup (1 credit); never create a listing from the name alone.
              const { company, credits } = await deps.resolve(apiKey, code, "AU");
              remaining = credits.monthlyRemaining;
              newCompanies++;
              if (company?.id !== a.providerCompanyId) {
                rejected.add(a.providerCompanyId);
                continue;
              }
              securityId = (await deps.candidates.add(code, a.companyName, a.providerCompanyId, today)) ?? undefined;
              if (securityId) known.set(String(a.providerCompanyId), securityId);
              else rejected.add(a.providerCompanyId);
            }
            if (securityId) matched.push({ securityId, announcement: a, kind: announcementKind(a.typeCode, a.typeName) });
          }
        }
        const added = await deps.events.record(FINANCIAL_FILINGS_PROVIDER_ID, announcementEvents(matched));
        return { status: "stored", resolved: resolved.count, pages, matched: matched.length, added, newCompanies, creditsRemaining: remaining, complete: !cursor, readTo: new Date(readTo).toISOString() };
      });
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      return { status: "failed", reason: error.kind };
    }
  };
}
