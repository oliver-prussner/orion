import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { followedSecurities } from "@/core/briefing/load";
import { withoutRepeats } from "@/core/events/routine";
import { coverageRepository } from "@/core/db/repositories/coverage";
import { eventsRepository } from "@/core/db/repositories/events";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { newsChecksRepository } from "@/core/db/repositories/news-checks";
import { pricesRepository } from "@/core/db/repositories/prices";
import { researchRepository } from "@/core/db/repositories/research";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import type * as schema from "@/core/db/schema";
import { addDays, dateInTimeZone, type PlainDate } from "@/core/finance";
import { isFollowedExchange } from "@/core/marketdata/exchanges";
import { judgedOn } from "./opportunity-refresh";
import { staleResearchQueue, type StaleArtefact, type StaleInput, type StaleItem } from "./staleness";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** Events and prices are read back at most this far; older work is usually past its review date anyway. */
export const STALE_LOOKBACK_DAYS = 400;

/**
 * Every company whose work could be out of date: held, watched, and those only
 * researched, valued or scored (D-112), because Orion's picks rest on their
 * work too. A company ollie turned down and does not follow is left out.
 */
async function companiesWithWork(db: Database, userId: string, today: PlainDate): Promise<StaleInput["security"][]> {
  const [followed, covered, pipeline] = await Promise.all([
    followedSecurities(db, userId, today),
    coverageRepository(db, userId).all(),
    ideasRepository(db, userId).pipeline(),
  ]);
  const skip = new Set([...followed.map((s) => s.id), ...pipeline.filter((s) => s.stage === "dropped").map((s) => s.securityId)]);
  const others = await securityMasterRepository(db).findByIds([...covered.keys()].filter((id) => !skip.has(id)));
  return [...followed, ...[...others.values()].map((s) => ({ id: s.id, code: s.ticker, name: s.name, held: false, watched: false }))];
}

/**
 * The "Needs re-research" queue for one user: the companies whose
 * published research, latest valuation or latest scores were done before
 * results, a big announcement or a 10% price move. Reads only. Shared by the
 * Research page, the daily digest and the Orion connector.
 */
export async function loadStaleResearch(db: Database, userId: string, today: PlainDate): Promise<StaleItem[]> {
  const companies = await companiesWithWork(db, userId, today);
  const ids = companies.map((s) => s.id);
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
    // The daily refresh (D-073, D-086) keeps old judgements, so it does not count as redoing the work.
    if (s?.quality) d.quality_score = judgedOn(s.quality);
    if (s?.opportunity) d.opportunity_score = judgedOn(s.opportunity);
    if (Object.keys(d).length > 0) done.set(id, d);
  }
  const withWork = [...done.keys()];
  if (withWork.length === 0) return [];
  const earliest = [...done.values()].flatMap((d) => Object.values(d)).reduce((a, b) => (a < b ? a : b));
  const from = earliest < floor ? floor : earliest;
  const [events, closes, agreed, listed] = await Promise.all([
    eventsRepository(db, userId).between(addDays(from, 1), today, withWork),
    pricesRepository(db).closesBetween(withWork, addDays(from, -10), today),
    newsChecksRepository(db, userId).agreedThrough(withWork),
    securityMasterRepository(db).findByIdsWithExchange(withWork),
  ]);
  const inputs: StaleInput[] = companies
    .filter((s) => done.has(s.id))
    .map((s) => ({
      security: s,
      done: done.get(s.id)!,
      events: withoutRepeats(events.filter((e) => e.securities.some((x) => x.id === s.id))),
      closes: closes.filter((c) => c.securityId === s.id),
      agreedThrough: agreed.get(s.id) ?? null,
      noFeedAsAt: isFollowedExchange(listed.get(s.id)?.exchangeCode ?? "ASX") ? null : today,
    }));
  return staleResearchQueue(inputs);
}
