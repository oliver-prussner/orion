import type { EventCategory, EventsRepository } from "@/core/db/repositories/events";
import type { Materiality, PlainDate } from "@/core/finance";
import type { JobHandler } from "../runner";

export const CONVERT_INBOX_EMAILS_JOB = "convert-inbox-emails";

/** The parts of a stored alert email this job reads (inbox_emails, issue #250). */
export interface PendingEmail {
  readonly id: string;
  readonly from: string;
  readonly sentAt: Date;
  readonly sentOn: PlainDate;
  readonly kind: "announcement" | "price" | "volume" | "ex_dividend" | "ir_email" | "unknown";
  readonly code: string | null;
  readonly securityId: string | null;
  readonly headline: string;
  readonly link: string | null;
}

export interface InboxEmailSource {
  pending(limit?: number): Promise<readonly PendingEmail[]>;
  markConverted(converted: readonly { id: string; eventId: string }[]): Promise<void>;
  ignore(ids: readonly string[], actor?: "user" | "system"): Promise<void>;
}

export type EmailDecision =
  | { action: "event"; category: EventCategory; materiality: Materiality; title: string; sourceDescription: string; url: string | null }
  | { action: "ignore"; reason: string }
  | { action: "wait"; reason: string };

const CATEGORY_WORDS: readonly [RegExp, EventCategory][] = [
  [/\b(takeover|scheme|bidder'?s statement|target'?s statement|offer)\b/i, "takeover"],
  [/\b(placement|capital raising|entitlement|share purchase plan|spp|cleansing|appendix 2a|appendix 3b|proposed issue)\b/i, "capital"],
  [/\b(guidance|outlook|forecast)\b/i, "guidance"],
  [/\b(results?|appendix 4[de]|half[- ]year|full[- ]year|annual report)\b/i, "results"],
  [/\b(quarterly|appendix 4c|appendix 5b|activities report)\b/i, "periodic_report"],
  [/\b(dividend|distribution)\b/i, "dividend"],
  [/\b(substantial hold(?:er|ing)|change in director'?s interest|appendix 3y|becoming a substantial)\b/i, "ownership"],
  [/\b(director|chair|ceo|cfo|agm|general meeting|constitution|resignation|appointment)\b/i, "governance"],
];

/** Category from the headline's words; "other" when nothing matches. */
export function categoryFromHeadline(headline: string): EventCategory {
  return CATEGORY_WORDS.find(([re]) => re.test(headline))?.[1] ?? "other";
}

/** Kinds of news that can change what a company is worth. */
export const BIG_NEWS: ReadonlySet<EventCategory> = new Set(["takeover", "capital", "guidance", "results"]);

/** The sender's domain only (no personal address is copied into the event). */
function senderDomain(from: string): string {
  const m = /@([A-Za-z0-9.-]+)/.exec(from);
  return m ? m[1]!.toLowerCase() : "an unknown sender";
}

/**
 * What to do with one alert email (issue #250). CommSec alert data is a
 * trigger to read the announcement itself, never the record, so the event
 * keeps only the headline and link. Price and volume alerts are ignored
 * (Orion stores prices itself); emails that cannot be tied to one listed
 * security wait for ollie on the Portfolio inbox.
 */
export function decideEmail(e: PendingEmail): EmailDecision {
  if (e.kind === "price" || e.kind === "volume") return { action: "ignore", reason: "Price and volume alerts are covered by Orion's own prices." };
  if (e.kind === "unknown") return { action: "wait", reason: "Orion could not read what kind of email this is." };
  if (!e.securityId) return { action: "wait", reason: e.code ? `No listed security with the ASX code ${e.code}.` : "The email names no ASX code." };
  const category = e.kind === "ex_dividend" ? "dividend" : categoryFromHeadline(e.headline);
  const via = e.kind === "ir_email" ? `Investor relations email from ${senderDomain(e.from)}` : "CommSec alert email";
  return {
    action: "event",
    category,
    materiality: BIG_NEWS.has(category) ? "material" : "notable",
    title: e.headline.slice(0, 300),
    sourceDescription: `${via}, ${e.sentOn}. Read the announcement itself before relying on it.`,
    url: e.link && e.link.startsWith("https://") ? e.link : null,
  };
}

/**
 * Turns waiting alert emails into owned events (issue #250), for every user
 * with any. Each user is its own step. Price and volume alerts are set aside;
 * emails Orion cannot tie to a security stay waiting.
 */
export function convertInboxEmailsHandler(deps: {
  users: () => Promise<readonly string[]>;
  inboxFor: (userId: string) => InboxEmailSource;
  eventsFor: (userId: string) => Pick<EventsRepository, "addOwned">;
}): JobHandler {
  return async (ctx) => {
    let converted = 0;
    let ignored = 0;
    let waiting = 0;
    for (const userId of await deps.users()) {
      const r = await ctx.step(userId, async () => {
        const inbox = deps.inboxFor(userId);
        const events = deps.eventsFor(userId);
        const done: { id: string; eventId: string }[] = [];
        const skip: string[] = [];
        let wait = 0;
        for (const e of await inbox.pending()) {
          const d = decideEmail(e);
          if (d.action === "ignore") skip.push(e.id);
          else if (d.action === "wait") wait++;
          else {
            const event = await events.addOwned(
              { securityIds: [e.securityId!], kind: "announcement", category: d.category, occurredOn: e.sentOn, title: d.title, materiality: d.materiality, sourceDescription: d.sourceDescription, url: d.url },
              { actor: "system", publishedAt: e.sentAt, details: { via: "email", inboxEmailId: e.id, emailKind: e.kind } },
            );
            // Marked one by one, so a failure part-way never makes the same event twice on a retry.
            await inbox.markConverted([{ id: e.id, eventId: event.id }]);
            done.push({ id: e.id, eventId: event.id });
          }
        }
        await inbox.ignore(skip, "system");
        return { converted: done.length, ignored: skip.length, waiting: wait };
      });
      converted += r.converted;
      ignored += r.ignored;
      waiting += r.waiting;
    }
    return { converted, ignored, waiting };
  };
}
