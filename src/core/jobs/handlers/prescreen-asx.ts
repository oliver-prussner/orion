import { addDays, computeRatios, plainDate, toDecimal, type PlainDate } from "@/core/finance";
import type { IdeasRepository } from "@/core/db/repositories/ideas";
import { ProviderError } from "@/core/marketdata";
import { prescreenCompany, prescreenValueLines } from "@/core/research/prescreen";
import { asxPrescreenSignal } from "@/core/research/signals";
import { announcementKind, CREDIT_RESERVE, financialsToPeriods, SIGNAL_CANDIDATE_CODES, type CreditStatus, type FinancialsResponse } from "@/core/sources/financial-filings";
import { PermanentJobError, type JobHandler } from "../runner";

export const PRESCREEN_ASX_JOB = "prescreen-asx";
/** Day of the month the ASX follow-up runs (after most companies' results are out, away from the US run). */
export const PRESCREEN_ASX_DAY = 20;
/** Looks at announcements from this many days back. */
export const PRESCREEN_ASX_LOOKBACK_DAYS = 35;
/** Most paid financials calls a run (40 credits each), agreed with the scoring thread (D-048). */
export const PRESCREEN_ASX_FETCHES = 2;
/** Credits one financials call costs. */
export const FINANCIALS_CREDITS = 40;
/** Most companies looked at a run, including ones whose figures are already stored (free). */
const MAX_LOOKED_AT = 10;
/** ASX companies with less revenue than this (statement currency, usually A$) are left out. */
export const MIN_ASX_PRESCREEN_REVENUE = toDecimal("50000000");

const SOURCE = "FinancialFilings standardised statements (free plan), Orion ratio library";

export interface SignalledCompany {
  readonly securityId: string;
  readonly count: number;
  readonly latestOn: PlainDate;
  /** Announcement type codes seen, e.g. DIRS. */
  readonly codes: readonly string[];
}

/** Companies with signal announcements, most announcements first, then the most recent. */
export function rankSignalled(rows: readonly { securityId: string; typeCode: string; occurredOn: PlainDate }[]): SignalledCompany[] {
  const by = new Map<string, { count: number; latestOn: PlainDate; codes: Set<string> }>();
  for (const r of rows) {
    const c = by.get(r.securityId) ?? { count: 0, latestOn: r.occurredOn, codes: new Set<string>() };
    c.count += 1;
    if (r.occurredOn > c.latestOn) c.latestOn = r.occurredOn;
    c.codes.add(r.typeCode);
    by.set(r.securityId, c);
  }
  return [...by.entries()]
    .map(([securityId, c]) => ({ securityId, count: c.count, latestOn: c.latestOn, codes: SIGNAL_CANDIDATE_CODES.filter((x) => c.codes.has(x)) }))
    .sort((a, b) => b.count - a.count || b.latestOn.localeCompare(a.latestOn) || a.securityId.localeCompare(b.securityId));
}

/** Why Orion looked, e.g. ["director's dealing (3 announcements in 35 days)"]. */
export function ledBy(c: SignalledCompany): string[] {
  const labels = c.codes.map((code) => announcementKind(code, code).label.toLowerCase());
  const count = c.count === 1 ? "1 announcement" : `${c.count} announcements`;
  return [`${labels.join(" and ")} (${count} in ${PRESCREEN_ASX_LOOKBACK_DAYS} days)`];
}

/**
 * Monthly ASX discovery follow-up (D-048): ASX companies that Orion saw in
 * director-dealing, substantial-holder or takeover announcements, and that a
 * user does not hold, watch or have as an idea, get the discovery pre-screen on
 * FinancialFilings' standardised statements. Paid calls are capped at two a
 * month and only made while the credit reserve stays whole; stored statements
 * younger than a year are reused for free. A provider failure ends the run
 * for the month (no retry), so it can never eat into the announcement budget.
 */
export function prescreenAsxHandler(deps: {
  apiKey: () => string;
  /** Signal announcements on or after the day, one row per security. */
  signalled: (since: PlainDate) => Promise<{ securityId: string; typeCode: string; occurredOn: PlainDate }[]>;
  /** FinancialFilings company id per security. */
  companyIds: (securityIds: readonly string[]) => Promise<Map<string, string>>;
  /** Statements stored within the last year, or null. */
  stored: (companyId: number) => Promise<FinancialsResponse | null>;
  /** Fetches (and stores) statements: 40 credits. */
  fetch: (apiKey: string, companyId: number, fiscalYearFrom: number) => Promise<{ financials: FinancialsResponse; credits: CreditStatus }>;
  /** Reads the credit balance (1 credit). */
  creditCheck: (apiKey: string, companyId: number) => Promise<CreditStatus>;
  users: () => Promise<string[]>;
  ideasFor: (userId: string) => Pick<IdeasRepository, "recordSignal" | "pipeline">;
  followed: (userId: string) => Promise<Set<string>>;
  anyDay?: boolean;
}): JobHandler {
  return async (ctx) => {
    const payload = ctx.job.payload as { day?: unknown } | null;
    if (typeof payload?.day !== "string") throw new PermanentJobError("prescreen-asx payload needs a day (YYYY-MM-DD)");
    const day = plainDate(payload.day);
    if (!deps.anyDay && Number(day.slice(8, 10)) !== PRESCREEN_ASX_DAY) return { day, skipped: `Runs on day ${PRESCREEN_ASX_DAY} of each month.` };
    const apiKey = deps.apiKey();
    if (!apiKey) return { day, skipped: "FINANCIAL_FILINGS_API_KEY is not set" };

    const userIds = await deps.users();
    const skipFor = new Map<string, Set<string>>();
    for (const userId of userIds) {
      skipFor.set(userId, new Set([...(await deps.followed(userId)), ...(await deps.ideasFor(userId).pipeline()).map((s) => s.securityId)]));
    }
    const ranked = rankSignalled(await deps.signalled(addDays(day, -PRESCREEN_ASX_LOOKBACK_DAYS))).filter((c) => userIds.some((u) => !skipFor.get(u)!.has(c.securityId)));
    if (ranked.length === 0) return { day, candidates: 0, fetched: 0, prescreened: 0, recorded: 0, opened: 0 };
    const ids = await deps.companyIds(ranked.map((c) => c.securityId));
    const fromYear = Number(day.slice(0, 4)) - 3;

    return ctx.step(`prescreen-asx-${day}`, async () => {
      let fetched = 0;
      let prescreened = 0;
      let recorded = 0;
      let opened = 0;
      let remaining: number | null = null;
      let stopped: string | null = null;
      for (const c of ranked.slice(0, MAX_LOOKED_AT)) {
        const companyId = Number(ids.get(c.securityId));
        if (!Number.isInteger(companyId) || companyId <= 0) continue;
        let financials = await deps.stored(companyId);
        if (!financials) {
          if (stopped || fetched >= PRESCREEN_ASX_FETCHES) continue;
          try {
            if (remaining === null) remaining = (await deps.creditCheck(apiKey, companyId)).monthlyRemaining;
            if (remaining === null || remaining <= CREDIT_RESERVE + PRESCREEN_ASX_FETCHES * FINANCIALS_CREDITS) {
              stopped = "credit reserve";
              continue;
            }
            const out = await deps.fetch(apiKey, companyId, fromYear);
            fetched += 1;
            remaining = out.credits.monthlyRemaining;
            financials = out.financials;
          } catch (error) {
            if (!(error instanceof ProviderError)) throw error;
            stopped = error.kind;
            continue;
          }
        }
        const { periods, knownAt, lowestAccuracy } = financialsToPeriods(financials);
        const latest = periods.at(-1);
        if (!latest) continue;
        const p = prescreenCompany({ cik: String(companyId), periods, ratios: computeRatios(periods) }, day, SOURCE, {
          minRevenue: MIN_ASX_PRESCREEN_REVENUE,
          category: 7,
          knownAt: knownAt ?? latest.periodEnd,
        });
        if (!p) continue;
        prescreened += 1;
        const signal = asxPrescreenSignal({
          total: p.result.total!,
          grade: p.result.grade,
          measured: p.measured,
          factors: p.factors,
          period: latest.fiscalPeriod,
          knownAt: knownAt ?? latest.periodEnd,
          valueLines: prescreenValueLines(p),
          strongest: p.result.strongest,
          weakest: p.result.weakest,
          ledBy: ledBy(c),
          accuracy: lowestAccuracy,
        });
        for (const userId of userIds) {
          if (skipFor.get(userId)!.has(c.securityId)) continue;
          const out = await deps.ideasFor(userId).recordSignal(c.securityId, signal, `prescreen-asx:${latest.fiscalPeriod}`, day);
          if (out.recorded) recorded += 1;
          if (out.openedIdea) opened += 1;
        }
      }
      return { day, candidates: ranked.length, fetched, prescreened, recorded, opened, creditsRemaining: remaining, ...(stopped ? { stopped } : {}) };
    });
  };
}
