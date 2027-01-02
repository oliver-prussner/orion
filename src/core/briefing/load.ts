import { cache } from "react";
import { pickSummaries } from "@/core/research/opportunity-cards";
import { loadWaitFor } from "@/core/research/pick-price";
import { bestNewFinds, loadUnfollowed } from "@/core/research/unfollowed";
import { loadPicksTrackRecord, loadWeeklyPicks, picksTrackRecordSummary, trackRecordLine } from "@/core/research/picks";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { loadCalendar } from "@/core/catalysts/load";
import { eventsRepository } from "@/core/db/repositories/events";
import { firstLooksRepository } from "@/core/db/repositories/first-looks";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { journalRepository } from "@/core/db/repositories/journal";
import { pricesRepository } from "@/core/db/repositories/prices";
import { researchRepository } from "@/core/db/repositories/research";
import { thesisChecksRepository } from "@/core/db/repositories/thesis-checks";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import type * as schema from "@/core/db/schema";
import { addDays, plainDate, type PlainDate } from "@/core/finance";
import { accountPerformanceReport, loadPortfolioRules, loadPortfolioStress, marketBenchmarks, overLimitsHeadline, portfolioSnapshot } from "@/core/portfolio";
import { cameDown, listingKey, newestLooks } from "@/core/research/first-looks";
import { laterCloses } from "@/core/research/first-looks-load";
import { lookAgainDue } from "@/core/research/look-again-date";
import { loadSinceLastLooked } from "@/core/research/timeline-load";
import { currentThesisStates } from "@/core/theses/current";
import { BRIEFING_DAYS, dateHasComeHeadline, lookAgainHeadline, marketHeadline, weeklyBriefing, type BriefingSecurity, type WeeklyBriefing } from "./weekly";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** The securities ollie holds or watches today, each flagged. Shared by the briefing and the catalyst calendar. */
export const followedSecurities = cache(async (db: Database, userId: string, today: PlainDate): Promise<BriefingSecurity[]> => {
  const [snapshot, items] = await Promise.all([portfolioSnapshot(db, userId, today), watchlistsRepository(db, userId).listAllItems()]);
  const securities = new Map<string, BriefingSecurity>();
  const add = ({ id, ticker, name, type }: { id: string; ticker: string; name: string; type: string }, flag: "held" | "watched") => {
    const s = securities.get(id) ?? { id, code: ticker, name, held: false, watched: false, fund: type !== "stock" };
    securities.set(id, { ...s, [flag]: true });
  };
  for (const account of snapshot.accounts) {
    for (const w of account.weights) {
      const s = snapshot.securities.get(w.securityId);
      if (s) add(s, "held");
    }
  }
  for (const { security } of items) add(security, "watched");
  return [...securities.values()];
});

/**
 * Gathers the weekly briefing's inputs for one user from stored data (holdings,
 * watchlists, closes, events, theses, research review dates, ideas). Read only.
 * Shared by the briefing page and the Orion connector tool.
 */
export async function loadWeeklyBriefing(db: Database, userId: string, today: PlainDate): Promise<WeeklyBriefing> {
  const securities = new Map((await followedSecurities(db, userId, today)).map((s) => [s.id, s]));
  const ids = [...securities.keys()];
  const from = addDays(today, -BRIEFING_DAYS);
  const [closes, events, theses, research, ideas, upcoming, stress, sinceLastLooked, { cards, picks, cutoff }, record, unfollowed, { lookAgain, dateHasCome }, market, rules] = await Promise.all([
    ids.length > 0 ? pricesRepository(db).closesBetween(ids, addDays(from, -7), today) : Promise.resolve([]),
    ids.length > 0 ? eventsRepository(db, userId).between(addDays(from, 1), today, ids) : Promise.resolve([]),
    currentThesisStates({ journal: journalRepository(db, userId), checks: thesisChecksRepository(db, userId) }, ids),
    researchRepository(db, userId).statusBySecurity(ids, today),
    ideasRepository(db, userId).pipeline(),
    loadCalendar(db, userId, today, addDays(today, 1), addDays(today, BRIEFING_DAYS)),
    loadPortfolioStress(db, userId, today),
    loadSinceLastLooked(db, userId, ids, today),
    // Orion's picks: the opportunity card's top companies that clear the cut-off, held, watched or found.
    loadWeeklyPicks(db, userId, today),
    loadPicksTrackRecord(db, userId, today),
    loadUnfollowed(db, userId, today, researchRepository(db, userId).listReports()),
    loadLookAgain(db, userId, today),
    loadMarketLines(db, userId, today),
    loadPortfolioRules(db, userId, today),
  ]);
  const reviewsDue = new Map<string, PlainDate>();
  for (const [id, status] of research) if (status.status === "review_due") reviewsDue.set(id, plainDate(status.reviewDueOn));
  const researched = new Set([...research].filter(([, s]) => s.status !== "none").map(([id]) => id));
  const briefing = weeklyBriefing({ today, securities: [...securities.values()], closes, events, theses, reviewsDue, ideas, upcoming, stress, sinceLastLooked, researched, overLimits: overLimitsHeadline(rules) });
  const items = pickSummaries(picks);
  const waitFor = items.length === 0 && cards.length > 0 ? await loadWaitFor(db, userId, cards, today) : undefined;
  const trackRecord = picksTrackRecordSummary(record);
  // No headline when nothing has an opportunity score yet: a quiet week stays one line.
  const pickLine =
    cards.length === 0 ? [] : [items.length === 0 ? "Orion's picks: no strong ideas this week." : `Orion's picks: ${items.map((i) => i.code).join(", ")}.`];
  const newFinds = bestNewFinds(unfollowed.companies);
  if (newFinds[0]) pickLine.push(`Best new find: ${newFinds[0].name}, draft score ${newFinds[0].draftScore} out of 100, ${newFinds[0].reachesCutoff ? `waiting for you (a pick needs ${newFinds[0].pickNeeds} or more)` : `below the ${newFinds[0].pickNeeds} a pick needs`}.`);
  const again = lookAgainHeadline(lookAgain);
  if (again) pickLine.push(again);
  const dated = dateHasComeHeadline(dateHasCome);
  if (dated) pickLine.push(dated);
  const recordLine = trackRecordLine(trackRecord);
  if (recordLine) pickLine.push(recordLine);
  return { ...briefing, headlines: [...briefing.headlines, ...market, ...pickLine], picks: { cutoff, items, waitFor }, newFinds, lookAgain, dateHasCome, picksTrackRecord: trackRecord };
}

/** One line per account on the past year against the same money in an index fund; an account that cannot be measured has none. */
async function loadMarketLines(db: Database, userId: string, today: PlainDate): Promise<string[]> {
  const [{ accounts }, extraBenchmarks] = await Promise.all([portfolioSnapshot(db, userId, today), marketBenchmarks(db)]);
  const healthy = accounts.filter((a) => !a.problem);
  const lines = await Promise.all(
    healthy.map(async ({ account }) => {
      const { attribution } = await accountPerformanceReport(db, userId, account.id, today, { from: addDays(today, -364), extraBenchmarks, benchmarkLabel: "fund you compare with" });
      return marketHeadline(attribution, account.baseCurrency, today, healthy.length > 1 ? account.name : null);
    }),
  );
  return lines.filter((l) => l !== null);
}

/** Companies passed over that have come down to their look-again price, by code, and those whose awaited date went by this week. */
async function loadLookAgain(db: Database, userId: string, today: PlainDate): Promise<Required<Pick<WeeklyBriefing, "lookAgain" | "dateHasCome">>> {
  const newest = [...newestLooks(await firstLooksRepository(db, userId).all()).values()];
  const dateHasCome = lookAgainDue(newest, today)
    .filter((d) => d.due >= addDays(today, -BRIEFING_DAYS))
    .map((d) => ({ code: listingKey(d.look), name: d.look.companyName, waitedFor: d.look.lookAgainWhen!, by: d.due }));
  const looks = newest.filter((l) => l.verdict !== "full_case" && l.lookAgainBelow !== null);
  if (looks.length === 0) return { lookAgain: [], dateHasCome };
  const closes = await laterCloses(db, looks);
  const lookAgain = looks
    .flatMap((l) => {
      const later = closes.get(listingKey(l));
      return later && cameDown(l, later) ? [{ code: listingKey(l), name: l.companyName, currency: l.currency, close: later.close.toString(), on: later.on, below: l.lookAgainBelow!.toString() }] : [];
    })
    .sort((a, b) => a.code.localeCompare(b.code));
  return { lookAgain, dateHasCome };
}
