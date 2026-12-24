import { z } from "zod";
import type { EventsRepository, OrionEvent, ProviderEvent, SharedEventsRepository } from "@/core/db/repositories/events";
import { addDays, dateInTimeZone, toDecimal } from "@/core/finance";
import { ProviderError } from "@/core/marketdata";
import { normaliseCompanyName } from "@/core/research/company-match";
import {
  CREDIT_COST,
  CREDIT_RESERVE,
  FINANCIAL_FILINGS_PROVIDER_ID,
  isPassiveHolder,
  noticeKind,
  readDirectorNotices,
  readHolderNotice,
  type CreditStatus,
  type NoticeKind,
} from "@/core/sources/financial-filings";
import type { JobHandler } from "../runner";

export const READ_ASX_NOTICES_JOB = "read-asx-notices";
/** Event source of the readings: the notice's text from FinancialFilings, read by Orion. Personal use only (D-053). */
export const ASX_NOTICES_SOURCE = "asx-notices";
/** Notices released within this many days are read. */
export const NOTICE_LOOKBACK_DAYS = 14;
/** Notices read a run, at 6 credits each. */
export const NOTICES_PER_RUN = 4;

const Percent = z.string().regex(/^\d{1,3}(\.\d+)?$/);
const Unread = z.object({ status: z.literal("unreadable"), reason: z.string() });

/** What the reader found, as kept on the event. */
export const NoticeDetails = z.object({
  directors: z
    .array(
      z.discriminatedUnion("status", [
        z.object({ status: z.literal("read"), director: z.string(), side: z.enum(["buy", "sell", "other"]), valueAud: z.string().regex(/^\d+\.\d{2}$/).nullable(), nature: z.string() }),
        Unread,
      ]),
    )
    .optional(),
  holding: z
    .discriminatedUnion("status", [
      z.object({ status: z.literal("read"), company: z.string(), holder: z.string(), beforePercent: Percent, afterPercent: Percent, passive: z.boolean(), sameCompany: z.boolean() }),
      Unread,
    ])
    .optional(),
});
export type NoticeDetails = z.infer<typeof NoticeDetails>;

const aud = (value: string) => `A$${toDecimal(value).toDecimalPlaces(0).toNumber().toLocaleString("en-AU")}`;

const withoutBrackets = (name: string) => normaliseCompanyName(name.replace(/\([^)]*\)/g, " "));
/** "MADE-UP MINING LTD (MUM)" and "Made-up Mining Limited" are the same company. */
const isSameCompany = (a: string, b: string) => withoutBrackets(a) === withoutBrackets(b);

export function readNotice(kind: NoticeKind, markdown: string, companyName: string): NoticeDetails {
  if (kind === "director") return { directors: readDirectorNotices(markdown) };
  const n = readHolderNotice(markdown, kind === "new_holder");
  if (n.status === "unreadable") return { holding: n };
  return { holding: { ...n, passive: isPassiveHolder(n.holder), sameCompany: isSameCompany(n.company, companyName) } };
}

function headline(d: NoticeDetails): { title: string; notable: boolean } {
  if (d.holding) {
    const h = d.holding;
    if (h.status === "unreadable") return { title: `Substantial holder notice not read: ${h.reason}`, notable: false };
    const title = h.beforePercent === "0" ? `${h.holder} holds ${h.afterPercent}% (new substantial holder)` : `${h.holder} moved from ${h.beforePercent}% to ${h.afterPercent}%`;
    return { title: h.sameCompany ? title : `${title} of ${h.company}`, notable: h.sameCompany && !h.passive };
  }
  const all = d.directors ?? [];
  const trades = all.flatMap((t) => (t.status === "read" && t.side !== "other" ? [t] : []));
  if (trades.length > 0) {
    const each = trades.map((t) => `${t.director} ${t.side === "buy" ? "bought" : "sold"} ${t.valueAud ? `${aud(t.valueAud)} of shares` : "shares (value not stated plainly)"} on market`);
    return { title: each.join("; "), notable: true };
  }
  const unread = all.find((t) => t.status === "unreadable");
  return { title: unread ? `Director's interest notice not read: ${unread.reason}` : "Director's interest changed without a trade on market", notable: false };
}

/** The reading as an event, stored whatever it says so a notice is paid for once. */
export function noticeEvent(e: OrionEvent, filingId: string, details: NoticeDetails): ProviderEvent {
  const { title, notable } = headline(details);
  return {
    externalId: filingId,
    kind: details.directors ? "insider_trade" : "announcement",
    category: "ownership",
    occurredOn: e.occurredOn,
    publishedAt: e.publishedAt,
    title: title.slice(0, 300),
    materiality: notable ? "notable" : "info",
    url: e.url,
    details: { ...details },
    securityIds: e.securities.map((s) => s.id),
  };
}

/** The provider's filing id, which ends the address of the announcement's page. */
const filingIdOf = (url: string | null) => /\/(\d{1,15})\/?$/.exec(url ?? "")?.[1] ?? null;

type Outcome = { status: "read"; remaining: number | null } | { status: "failed"; reason: string };

/**
 * Daily job (D-058): reads the director's interest and substantial holder
 * notices of ASX companies the licence holder follows, a few a day within the
 * free credits, and stores what they say. scan-signals turns directors buying
 * on market and new or growing holders into signals.
 */
export function readAsxNoticesHandler(deps: {
  apiKey: () => string;
  holder: () => Promise<string | null>;
  /** Securities the holder follows; notices of discovery candidates are not worth the credits. */
  followed: (userId: string) => Promise<readonly string[]>;
  eventsFor: (userId: string) => Pick<EventsRepository, "between">;
  events: Pick<SharedEventsRepository, "record" | "known">;
  creditsRemaining: (apiKey: string) => Promise<number | null>;
  read: (apiKey: string, filingId: string) => Promise<{ markdown: string; credits: CreditStatus }>;
  now?: () => Date;
}): JobHandler {
  return async (ctx) => {
    const apiKey = deps.apiKey();
    if (!apiKey) return { status: "skipped", reason: "FINANCIAL_FILINGS_API_KEY is not set" };
    const holder = await deps.holder();
    if (!holder) return { status: "skipped", reason: "no account yet" };
    const today = dateInTimeZone(deps.now?.() ?? new Date(), "Australia/Sydney");
    const recent = await deps.eventsFor(holder).between(addDays(today, -NOTICE_LOOKBACK_DAYS), today, await deps.followed(holder));
    const notices = recent.flatMap((event) => {
      const { typeCode, exchangeHeading } = event.details;
      const id = filingIdOf(event.url);
      if (event.source !== FINANCIAL_FILINGS_PROVIDER_ID || typeof typeCode !== "string" || !id) return [];
      const kind = noticeKind(typeCode, event.title, typeof exchangeHeading === "string" ? exchangeHeading : null);
      return kind ? [{ event, id, kind }] : [];
    });
    const known = await deps.events.known(ASX_NOTICES_SOURCE, notices.map((n) => n.id));
    const waiting = notices.filter((n) => !known.has(n.id));
    if (waiting.length === 0) return { status: "done", waiting: 0, read: 0 };

    let remaining: number | null;
    try {
      remaining = await deps.creditsRemaining(apiKey);
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      return { status: "failed", reason: error.kind };
    }
    const results: Record<string, Outcome> = {};
    for (const n of waiting.slice(0, NOTICES_PER_RUN)) {
      if (remaining !== null && remaining - CREDIT_COST.markdown < CREDIT_RESERVE) break;
      const out = await ctx.step(n.id, async (): Promise<Outcome> => {
        try {
          const { markdown, credits } = await deps.read(apiKey, n.id);
          await deps.events.record(ASX_NOTICES_SOURCE, [noticeEvent(n.event, n.id, readNotice(n.kind, markdown, n.event.securities[0]?.name ?? ""))]);
          return { status: "read", remaining: credits.monthlyRemaining };
        } catch (error) {
          if (!(error instanceof ProviderError)) throw error;
          return { status: "failed", reason: error.kind };
        }
      });
      results[n.id] = out;
      if (out.status === "read") remaining = out.remaining;
      else if (out.reason === "rate_limited" || out.reason === "unauthorised") break;
    }
    return { status: "done", waiting: waiting.length, read: Object.values(results).filter((r) => r.status === "read").length, creditsRemaining: remaining, results };
  };
}
