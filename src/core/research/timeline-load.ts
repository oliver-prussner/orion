import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { eventsRepository } from "@/core/db/repositories/events";
import { withoutRepeats } from "@/core/events/routine";
import { pricesRepository } from "@/core/db/repositories/prices";
import { timelineRepository } from "@/core/db/repositories/timeline";
import type * as schema from "@/core/db/schema";
import { addDays, type PlainDate } from "@/core/finance";
import { buildTimeline, newSince, sinceSummary, type SinceSummary, type TimelineItem } from "./timeline";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** How far back the research page's timeline reaches. */
export const TIMELINE_DAYS = 365;
/** Without a "marked as read" date, the company page and the briefing count the last this many days as new. */
export const DEFAULT_NEW_DAYS = 7;

const startOf = (date: PlainDate) => new Date(`${date}T00:00:00Z`);

async function itemsFor(db: Database, userId: string, securityIds: readonly string[], from: PlainDate, today: PlainDate, recordedSince: Date = startOf(from)): Promise<TimelineItem[]> {
  const closesFrom = recordedSince.toISOString().slice(0, 10) as PlainDate;
  const [events, rows, closes] = await Promise.all([
    eventsRepository(db, userId).between(from, today, securityIds),
    timelineRepository(db, userId).rows(securityIds, recordedSince),
    pricesRepository(db).closesBetween(securityIds, closesFrom < from ? from : closesFrom, today),
  ]);
  // Promises are fetched by when they were recorded, and a record filled in later reaches back years.
  return buildTimeline(withoutRepeats(events), rows, securityIds, closes).filter((i) => i.kind !== "promise" || i.date >= from);
}

export interface CompanyTimeline {
  readonly items: readonly TimelineItem[];
  readonly from: PlainDate;
  /** When ollie last marked the timeline as read; null if never. */
  readonly seenAt: Date | null;
  /** Items recorded since then (the last DEFAULT_NEW_DAYS days when never marked, as in the briefing). */
  readonly fresh: readonly TimelineItem[];
}

/** One company's timeline over the last TIMELINE_DAYS days. Read only. */
export async function loadCompanyTimeline(db: Database, userId: string, securityId: string, today: PlainDate): Promise<CompanyTimeline> {
  const from = addDays(today, -TIMELINE_DAYS);
  const [items, seen] = await Promise.all([itemsFor(db, userId, [securityId], from, today), timelineRepository(db, userId).seenAt([securityId])]);
  const seenAt = seen.get(securityId) ?? null;
  return { items, from, seenAt, fresh: newSince(items, seenAt ?? startOf(addDays(today, -DEFAULT_NEW_DAYS))) };
}

export interface SinceLastLooked {
  readonly securityId: string;
  /** Null when never marked as read: then the last DEFAULT_NEW_DAYS days count as new. */
  readonly seenAt: Date | null;
  readonly summary: SinceSummary;
}

/** What is new for each of the given securities since ollie last marked it as read; only securities with something new. */
export async function loadSinceLastLooked(db: Database, userId: string, securityIds: readonly string[], today: PlainDate): Promise<SinceLastLooked[]> {
  if (securityIds.length === 0) return [];
  const seen = await timelineRepository(db, userId).seenAt(securityIds);
  const fallback = startOf(addDays(today, -DEFAULT_NEW_DAYS));
  const cutoffs = new Map(securityIds.map((id) => [id, seen.get(id) ?? fallback]));
  const earliest = [...cutoffs.values()].reduce((m, d) => (d < m ? d : m), fallback);
  // Events are fetched by the date they happened; reach back far enough for ones recorded late.
  const from = addDays(earliest.toISOString().slice(0, 10) as PlainDate, -TIMELINE_DAYS);
  const items = await itemsFor(db, userId, securityIds, from, today, earliest);
  const out: SinceLastLooked[] = [];
  for (const id of securityIds) {
    const fresh = newSince(
      items.filter((i) => i.securityId === id),
      cutoffs.get(id)!,
    );
    const summary = sinceSummary(fresh);
    if (summary.total > 0) out.push({ securityId: id, seenAt: seen.get(id) ?? null, summary });
  }
  return out;
}
