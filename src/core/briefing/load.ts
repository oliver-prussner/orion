import { loadOpportunityCards, pickSummaries, weeklyPicks } from "@/core/research/opportunity-cards";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { loadCalendar } from "@/core/catalysts/load";
import { eventsRepository } from "@/core/db/repositories/events";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { journalRepository } from "@/core/db/repositories/journal";
import { pricesRepository } from "@/core/db/repositories/prices";
import { researchRepository } from "@/core/db/repositories/research";
import { thesisChecksRepository } from "@/core/db/repositories/thesis-checks";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import type * as schema from "@/core/db/schema";
import { addDays, plainDate, type PlainDate } from "@/core/finance";
import { loadPortfolioStress, portfolioSnapshot } from "@/core/portfolio";
import { loadSinceLastLooked } from "@/core/research/timeline-load";
import { currentThesisStates } from "@/core/theses/current";
import { BRIEFING_DAYS, weeklyBriefing, type BriefingSecurity, type WeeklyBriefing } from "./weekly";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** The securities ollie holds or watches today, each flagged. Shared by the briefing and the catalyst calendar. */
export async function followedSecurities(db: Database, userId: string, today: PlainDate): Promise<BriefingSecurity[]> {
  const snapshot = await portfolioSnapshot(db, userId, today);
  const securities = new Map<string, BriefingSecurity>();
  const add = (id: string, code: string, name: string, flag: "held" | "watched") => {
    const s = securities.get(id) ?? { id, code, name, held: false, watched: false };
    securities.set(id, { ...s, [flag]: true });
  };
  for (const account of snapshot.accounts) {
    for (const w of account.weights) {
      const s = snapshot.securities.get(w.securityId);
      if (s) add(s.id, s.ticker, s.name, "held");
    }
  }
  const lists = watchlistsRepository(db, userId);
  for (const list of await lists.listWatchlists()) {
    for (const item of await lists.listItems(list.id)) add(item.security.id, item.security.ticker, item.security.name, "watched");
  }
  return [...securities.values()];
}

/**
 * Gathers the weekly briefing's inputs for one user from stored data (holdings,
 * watchlists, closes, events, theses, research review dates, ideas). Read only.
 * Shared by the briefing page and the Orion connector tool.
 */
export async function loadWeeklyBriefing(db: Database, userId: string, today: PlainDate): Promise<WeeklyBriefing> {
  const securities = new Map((await followedSecurities(db, userId, today)).map((s) => [s.id, s]));
  const ids = [...securities.keys()];
  const from = addDays(today, -BRIEFING_DAYS);
  const [closes, events, theses, research, ideas, upcoming, stress, sinceLastLooked] = await Promise.all([
    ids.length > 0 ? pricesRepository(db).closesBetween(ids, addDays(from, -7), today) : Promise.resolve([]),
    ids.length > 0 ? eventsRepository(db, userId).between(addDays(from, 1), today, ids) : Promise.resolve([]),
    currentThesisStates({ journal: journalRepository(db, userId), checks: thesisChecksRepository(db, userId) }, ids),
    researchRepository(db, userId).statusBySecurity(ids, today),
    ideasRepository(db, userId).pipeline(),
    loadCalendar(db, userId, today, addDays(today, 1), addDays(today, BRIEFING_DAYS)),
    loadPortfolioStress(db, userId, today),
    loadSinceLastLooked(db, userId, ids, today),
  ]);
  const reviewsDue = new Map<string, PlainDate>();
  for (const [id, status] of research) if (status.status === "review_due") reviewsDue.set(id, plainDate(status.reviewDueOn));
  const briefing = weeklyBriefing({ today, securities: [...securities.values()], closes, events, theses, reviewsDue, ideas, upcoming, stress, sinceLastLooked });
  // Orion's picks: the opportunity card's top companies that clear the cut-off, held, watched or found.
  const allTheses = await currentThesisStates({ journal: journalRepository(db, userId), checks: thesisChecksRepository(db, userId) });
  const killCriteria = new Map([...allTheses].map(([id, t]) => [id, t.state.pillars.map((p) => `${p.pillar.title}: ${p.pillar.killCriteria}`)]));
  const { cards } = await loadOpportunityCards(db, userId, today, killCriteria);
  const { picks, cutoff } = weeklyPicks(cards);
  const items = pickSummaries(picks);
  // No headline when nothing has an opportunity score yet: a quiet week stays one line.
  const pickLine =
    cards.length === 0 ? [] : [items.length === 0 ? "Orion's picks: no strong ideas this week." : `Orion's picks: ${items.map((i) => i.code).join(", ")}.`];
  return { ...briefing, headlines: [...briefing.headlines, ...pickLine], picks: { cutoff, items } };
}
