import { z } from "zod";
import { CashFlowReportError, type CashFlowReportsRepository } from "@/core/db/repositories/cash-flows";
import type { EventsRepository, ProviderEvent, SharedEventsRepository } from "@/core/db/repositories/events";
import { addDays, cashRunway, currency, dateInTimeZone, plainDate, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import { ProviderError } from "@/core/marketdata";
import { CashFlowReportReadError, readCashFlowReportMarkdown, type CashFlowReportDraft } from "@/core/sources/cash-flow-report";
import { ASX_CASH_SOURCE, CREDIT_COST, CREDIT_RESERVE, FINANCIAL_FILINGS_PROVIDER_ID, type CreditStatus, type FilingsPage, type ListOptions } from "@/core/sources/financial-filings";
import type { JobHandler } from "../runner";

export const READ_ASX_CASH_JOB = "read-asx-cash";
/** Reports released within this many days are read. */
export const CASH_LOOKBACK_DAYS = 45;
/** Reports read a run, at 6 credits each. */
export const CASH_REPORTS_PER_RUN = 5;
/** Quarters read for a company Orion holds none of, so one lumpy quarter does not set the pace. */
export const FIRST_QUARTERS = 4;
/** A company found to have no reports is not asked about again for this long. */
const ASK_AGAIN_DAYS = 90;
/** Companies ollie does not own are only caught up on while this many credits are left. */
export const SPARE_CREDITS = 250;
/** Under this many quarters of cash is worth a look; under LOW_CASH_URGENT the exchange itself asks the company how it will go on. */
export const LOW_CASH_QUARTERS = 4;
export const LOW_CASH_URGENT = 2;

const CASH_FLOW_HEADING = /cash\s*flow report|appendix\s*(4c|5b)/i;

interface Filing {
  readonly id: string;
  readonly securityId: string;
  readonly occurredOn: PlainDate;
  readonly publishedAt: Date | null;
  readonly url: string | null;
}

/** The provider's filing id, which ends the address of the announcement's page. */
const filingIdOf = (url: string | null) => /\/(\d{1,15})\/?$/.exec(url ?? "")?.[1] ?? null;

/**
 * Quarters of cash left: the lower of the company's own estimate, which leaves
 * out some spending, and Orion's. Null when it is not using up cash.
 */
export function quartersLeft(draft: CashFlowReportDraft): Decimal | null {
  const own = cashRunway({ cash: toDecimal(draft.cash), operating: toDecimal(draft.operating), investing: toDecimal(draft.investing), unusedFacilities: toDecimal(draft.unusedFacilities) }).quarters;
  const said = draft.reportedQuarters && /^\d+(\.\d+)?$/.test(draft.reportedQuarters) ? toDecimal(draft.reportedQuarters) : null;
  if (!own || !said) return own ?? said;
  return said.lessThan(own) ? said : own;
}

/** The reading as an event, stored whatever it says so a report is paid for once. */
export function cashEvent(f: Filing, draft: CashFlowReportDraft | { unreadable: string }): ProviderEvent {
  const base = { externalId: f.id, kind: "public_record", category: "periodic_report", occurredOn: f.occurredOn, publishedAt: f.publishedAt, url: f.url, securityIds: [f.securityId] } as const;
  if ("unreadable" in draft) return { ...base, title: `Cash figures not read: ${draft.unreadable}`.slice(0, 300), materiality: "info", details: { record: "cash_runway", unreadable: draft.unreadable } };
  const quarters = quartersLeft(draft);
  const title = quarters === null ? "It added to its cash last quarter" : quarters.greaterThan(40) ? "Cash for more than ten years at last quarter's spending" : `Cash for about ${quarters.toFixed(1)} more quarters at last quarter's spending`;
  return {
    ...base,
    title,
    materiality: quarters === null || quarters.greaterThanOrEqualTo(LOW_CASH_QUARTERS) ? "info" : quarters.lessThan(LOW_CASH_URGENT) ? "material" : "notable",
    details: { record: "cash_runway", form: draft.form, quarterEnded: draft.quarterEnded, quarters: quarters?.toFixed(2) ?? null },
  };
}

type Outcome = { status: "read" | "already_saved" | "unreadable"; remaining: number | null } | { status: "failed"; reason: string };
const EarlierResult = z.object({ asked: z.array(z.string()) });

/**
 * Daily job (D-191): reads the quarterly cash flow reports (Appendix 4C and 5B)
 * of ASX companies the licence holder follows and saves their figures, so cash
 * runway no longer waits for someone to type them in. New reports come from the
 * stored announcements; a mining company with none saved has its last four looked up.
 */
export function readAsxCashHandler(deps: {
  apiKey: () => string;
  holder: () => Promise<string | null>;
  followed: (userId: string) => Promise<readonly { securityId: string; held: boolean; companyId: number | null; miner: boolean; hasReports: boolean }[]>;
  eventsFor: (userId: string) => Pick<EventsRepository, "between">;
  events: Pick<SharedEventsRepository, "record" | "known">;
  reportsFor: (userId: string) => Pick<CashFlowReportsRepository, "add">;
  /** What this job returned since a time: which companies were asked about. */
  earlierResults: (since: Date) => Promise<readonly unknown[]>;
  creditsRemaining: (apiKey: string) => Promise<number | null>;
  list: (apiKey: string, options: ListOptions) => Promise<FilingsPage>;
  read: (apiKey: string, filingId: string) => Promise<{ markdown: string; credits: CreditStatus }>;
  now?: () => Date;
}): JobHandler {
  return async (ctx) => {
    const apiKey = deps.apiKey();
    if (!apiKey) return { status: "skipped", reason: "FINANCIAL_FILINGS_API_KEY is not set" };
    const holder = await deps.holder();
    if (!holder) return { status: "skipped", reason: "no account yet" };
    const now = deps.now?.() ?? new Date();
    const today = dateInTimeZone(now, "Australia/Sydney");
    const followed = await deps.followed(holder);
    const isFollowed = new Set(followed.map((f) => f.securityId));

    const recent = await deps.eventsFor(holder).between(addDays(today, -CASH_LOOKBACK_DAYS), today, [...isFollowed]);
    const filings: Filing[] = recent.flatMap((e) => {
      const id = filingIdOf(e.url);
      const security = e.securities.find((s) => isFollowed.has(s.id));
      const heading = typeof e.details.exchangeHeading === "string" ? e.details.exchangeHeading : "";
      if (e.source !== FINANCIAL_FILINGS_PROVIDER_ID || !id || !security || !CASH_FLOW_HEADING.test(`${e.title} ${heading}`)) return [];
      return [{ id, securityId: security.id, occurredOn: e.occurredOn, publishedAt: e.publishedAt, url: e.url }];
    });
    const unread = async (list: readonly Filing[]) => {
      const known = await deps.events.known(ASX_CASH_SOURCE, list.map((f) => f.id));
      return list.filter((f) => !known.has(f.id));
    };
    let waiting = await unread(filings);

    const asked = new Set((await deps.earlierResults(new Date(now.getTime() - ASK_AGAIN_DAYS * 86_400_000))).flatMap((r) => EarlierResult.safeParse(r).data?.asked ?? []));
    const behind = followed.filter((f) => f.miner && !f.hasReports && f.companyId !== null && !asked.has(f.securityId)).sort((a, b) => Number(b.held) - Number(a.held));
    if (waiting.length === 0 && behind.length === 0) return { status: "done", waiting: 0, read: 0, asked: [] };

    let remaining: number | null;
    try {
      remaining = await deps.creditsRemaining(apiKey);
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      return { status: "failed", reason: error.kind, asked: [] };
    }

    const askedNow: string[] = [];
    const next = behind[0];
    const cost = CREDIT_COST.listPage + FIRST_QUARTERS * CREDIT_COST.markdown;
    // One company a day, and only when today's new reports leave room for its quarters.
    if (next && waiting.length + FIRST_QUARTERS <= CASH_REPORTS_PER_RUN && (remaining === null || remaining - cost >= (next.held ? CREDIT_RESERVE : SPARE_CREDITS))) {
      try {
        const page = await ctx.step(`list:${next.securityId}`, async () => {
          const found = await deps.list(apiKey, { companyId: next.companyId!, search: "quarterly", releasedFrom: new Date(now.getTime() - 400 * 86_400_000), pageSize: 50 });
          return {
            remaining: found.credits.monthlyRemaining,
            filings: found.announcements
              .filter((a) => CASH_FLOW_HEADING.test(`${a.title} ${a.sourceFilingType ?? ""}`))
              .map((a) => ({ id: a.providerId, releasedAt: a.releasedAt.toISOString(), url: a.viewerUrl })),
          };
        });
        askedNow.push(next.securityId);
        remaining = page.remaining ?? remaining;
        const newest = [...page.filings].sort((a, b) => b.releasedAt.localeCompare(a.releasedAt)).slice(0, FIRST_QUARTERS);
        const earlier = newest.map((a) => ({ id: a.id, securityId: next.securityId, occurredOn: dateInTimeZone(new Date(a.releasedAt), "Australia/Sydney"), publishedAt: new Date(a.releasedAt), url: a.url }));
        waiting = [...waiting, ...(await unread(earlier.filter((f) => !waiting.some((w) => w.id === f.id))))];
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        if (waiting.length === 0) return { status: "failed", reason: error.kind, asked: [] };
      }
    }

    const results: Record<string, Outcome> = {};
    for (const f of waiting.slice(0, CASH_REPORTS_PER_RUN)) {
      if (remaining !== null && remaining - CREDIT_COST.markdown < CREDIT_RESERVE) break;
      const out = await ctx.step(f.id, async (): Promise<Outcome> => {
        let text;
        try {
          text = await deps.read(apiKey, f.id);
        } catch (error) {
          if (!(error instanceof ProviderError)) throw error;
          return { status: "failed", reason: error.kind };
        }
        const left = text.credits.monthlyRemaining;
        let draft: CashFlowReportDraft;
        try {
          draft = readCashFlowReportMarkdown(text.markdown);
        } catch (error) {
          if (!(error instanceof CashFlowReportReadError)) throw error;
          await deps.events.record(ASX_CASH_SOURCE, [cashEvent(f, { unreadable: error.message })]);
          return { status: "unreadable", remaining: left };
        }
        const unit = toDecimal(draft.unit);
        const whole = (v: string) => toDecimal(v).times(unit);
        let status: "read" | "already_saved" = "read";
        try {
          await deps.reportsFor(holder).add(
            {
              securityId: f.securityId,
              form: draft.form,
              quarterEnded: plainDate(draft.quarterEnded),
              currency: currency(draft.currency),
              cash: whole(draft.cash),
              operating: whole(draft.operating),
              investing: whole(draft.investing),
              financing: whole(draft.financing),
              unusedFacilities: whole(draft.unusedFacilities),
              sharesOnIssue: null,
              sourceDescription: `Appendix ${draft.form}, released ${f.occurredOn}, read by Orion`,
              sourceUrl: f.url,
            },
            "automation",
          );
        } catch (error) {
          // Typed in by hand before, or a corrected copy: what is saved stays.
          if (!(error instanceof CashFlowReportError)) throw error;
          status = "already_saved";
        }
        await deps.events.record(ASX_CASH_SOURCE, [cashEvent(f, draft)]);
        return { status, remaining: left };
      });
      results[f.id] = out;
      if (out.status !== "failed") remaining = out.remaining;
      else if (out.reason === "rate_limited" || out.reason === "unauthorised") break;
    }
    return { status: "done", waiting: waiting.length, read: Object.values(results).filter((r) => r.status === "read").length, asked: askedNow, creditsRemaining: remaining, results };
  };
}
