import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { followedSecurities } from "@/core/briefing/load";
import { withoutRepeats } from "@/core/events/routine";
import { eventsRepository } from "@/core/db/repositories/events";
import { newsChecksRepository } from "@/core/db/repositories/news-checks";
import { pricesRepository } from "@/core/db/repositories/prices";
import { researchRepository } from "@/core/db/repositories/research";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import type * as schema from "@/core/db/schema";
import { addDays, dateInTimeZone, plainDate, type PlainDate } from "@/core/finance";
import { judgedOn } from "./opportunity-refresh";
import { staleResearchQueue, type StaleArtefact, type StaleInput, type StaleItem } from "./staleness";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** Events and prices are read back at most this far; older work is usually past its review date anyway. */
export const STALE_LOOKBACK_DAYS = 400;

/**
 * The "Needs re-research" queue for one user: held and watched companies whose
 * published research, latest valuation or latest scores were done before
 * results, a big announcement or a 10% price move. Reads only. Shared by the
 * Research page, the daily digest and the Orion connector.
 */
export async function loadStaleResearch(db: Database, userId: string, today: PlainDate): Promise<StaleItem[]> {
  const followed = await followedSecurities(db, userId, today);
  const ids = followed.map((s) => s.id);
  if (ids.length === 0) return [];
  const [research, valuations, scores] = await Promise.all([
    researchRepository(db, userId).statusBySecurity(ids, today),
    valuationsRepository(db, userId).latestIntrinsicValues(ids),
    scoreRunsRepository(db, userId).latestBySecurity(ids),
  ]);
  const floor = addDays(today, -STALE_LOOKBACK_DAYS);
  const done = new Map<string, Partial<Record<StaleArtefact, PlainDate>>>();
  for (const id of ids) {
    const d: Partial<Record<StaleArtefact, PlainDate>> = {};
    const r = research.get(id);
    if (r && (r.status === "published" || r.status === "review_due")) d.research = dateInTimeZone(r.publishedAt, "Australia/Sydney");
    const v = valuations.get(id);
    if (v) d.valuation = v.asOf;
    const s = scores.get(id);
    if (s?.quality) d.quality_score = plainDate(s.quality.asOf.slice(0, 10));
    if (s?.opportunity) d.opportunity_score = judgedOn(s.opportunity); // the daily refresh (D-073) keeps old judgements, so it does not count as redoing the work
    if (Object.keys(d).length > 0) done.set(id, d);
  }
  const withWork = [...done.keys()];
  if (withWork.length === 0) return [];
  const earliest = [...done.values()].flatMap((d) => Object.values(d)).reduce((a, b) => (a < b ? a : b));
  const from = earliest < floor ? floor : earliest;
  const [events, closes, agreed] = await Promise.all([
    eventsRepository(db, userId).between(addDays(from, 1), today, withWork),
    pricesRepository(db).closesBetween(withWork, addDays(from, -10), today),
    newsChecksRepository(db, userId).agreedThrough(withWork),
  ]);
  const inputs: StaleInput[] = followed
    .filter((s) => done.has(s.id))
    .map((s) => ({
      security: s,
      done: done.get(s.id)!,
      events: withoutRepeats(events.filter((e) => e.securities.some((x) => x.id === s.id))),
      closes: closes.filter((c) => c.securityId === s.id),
      agreedThrough: agreed.get(s.id) ?? null,
    }));
  return staleResearchQueue(inputs);
}
