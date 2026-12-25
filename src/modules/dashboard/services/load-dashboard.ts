import { corporateActionsRepository } from "@/core/db/repositories/corporate-actions";
import { dataQualityRepository } from "@/core/db/repositories/data-quality";
import { healthSummary } from "@/core/jobs/health";
import { loadJobHealth } from "@/core/jobs/health-load";
import { DAILY_JOBS } from "@/core/jobs/registry";
import { journalRepository } from "@/core/db/repositories/journal";
import { pricesRepository, type StoredClose } from "@/core/db/repositories/prices";
import { scoreDraftsRepository } from "@/core/db/repositories/score-drafts";
import { researchRepository } from "@/core/db/repositories/research";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { thesisChecksRepository } from "@/core/db/repositories/thesis-checks";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import {
  addDays,
  australianFinancialYear,
  combineValuationSummaries,
  currency,
  summariseFinancialYears,
  plainDate,
  type CurrencyCode,
  type FinancialYearSummary,
  type PlainDate,
  type ValuationSummary,
} from "@/core/finance";
import { loadPortfolioRules, portfolioSnapshot, type PortfolioDatabase, type PortfolioRules, type PortfolioSnapshot } from "@/core/portfolio";
import { currentThesisStates } from "@/core/theses/current";
import { loadDailyDigest } from "@/core/automations";
import { attentionItems, brokenThesisItems, missingEntryItems, policyItems, type AttentionItem } from "./attention";
import { loadOpportunityCards, type OpportunityCards } from "./opportunities";
import { loadPicksTrackRecord, picksTrackRecordSummary, type PicksTrackRecordSummary } from "@/core/research/picks";
import { loadCalendar } from "@/core/catalysts/load";
import type { CalendarEntry } from "@/core/catalysts/calendar";
import { researchOverview, type ResearchOverview } from "./research-overview";
import { valuationGaps, type ValuationGap } from "./valuation-gaps";
import { watchlistMoves, type WatchlistMove } from "./watchlist-moves";

export interface CurrencyTotals {
  currency: CurrencyCode;
  summary: ValuationSummary;
  /** This financial year's realised gains and income; null when there are none yet. */
  thisYear: FinancialYearSummary | null;
}

export interface DashboardData {
  asOf: PlainDate;
  financialYear: number;
  snapshot: PortfolioSnapshot;
  /** One entry per base currency across the accounts whose ledger works out (usually just AUD). */
  totals: CurrencyTotals[];
  attention: AttentionItem[];
  watchlistCount: number;
  moves: WatchlistMove[];
  research: ResearchOverview;
  /** Price against each saved intrinsic value; empty when no valuation is saved. */
  gaps: ValuationGap[];
  /** Investment policy limits against today's holdings (issue #236). */
  rules: PortfolioRules;
  /** Top companies by opportunity score (D-041). */
  opportunities: OpportunityCards;
  /** Opportunity score proposals Claude saved that ollie has not decided on; picks can only come from saved scores. */
  waitingScores: number;
  /** How past weekly picks did (D-052). */
  picksTrackRecord: PicksTrackRecordSummary;
  /** The next 30 days of the catalyst calendar for holdings and watchlists, plus market dates (issue #115). */
  upcoming: CalendarEntry[];
}

/** How far ahead the dashboard's "Coming up" looks. */
export const COMING_UP_DAYS = 30;

/** Everything the dashboard shows, read-only, for one user. */
export async function loadDashboard(db: PortfolioDatabase, userId: string, asOf: PlainDate): Promise<DashboardData> {
  const watchlists = watchlistsRepository(db, userId);
  const [snapshot, lists, reports, values] = await Promise.all([
    portfolioSnapshot(db, userId, asOf),
    watchlists.listWatchlists(),
    researchRepository(db, userId).listReports(),
    valuationsRepository(db, userId).latestIntrinsicValues(),
  ]);
  const listItems = await Promise.all(lists.map(async (l) => ({ id: l.id, name: l.name, items: await watchlists.listItems(l.id) })));
  const items = listItems.flatMap((l) => l.items);
  const prices = pricesRepository(db);
  const latestWatched = await prices.latestCloses([...new Set(items.map((v) => v.security.id))], asOf);
  // One price lookup per distinct "added on" date, not per item.
  const whenAdded = new Map<string, StoredClose>();
  for (const date of new Set(items.map((v) => v.item.addedOn))) {
    const group = items.filter((v) => v.item.addedOn === date);
    const closes = await prices.latestCloses([...new Set(group.map((v) => v.security.id))], plainDate(date));
    for (const v of group) {
      const c = closes.get(v.security.id);
      if (c) whenAdded.set(v.item.id, c);
    }
  }

  const financialYear = australianFinancialYear(asOf);
  const byCurrency = new Map<CurrencyCode, PortfolioSnapshot["accounts"]>();
  for (const a of snapshot.accounts) {
    if (!a.summary) continue;
    const c = currency(a.account.baseCurrency);
    byCurrency.set(c, [...(byCurrency.get(c) ?? []), a]);
  }
  const totals = [...byCurrency].map(([c, accounts]): CurrencyTotals => {
    const years = summariseFinancialYears(
      accounts.flatMap((a) => a.ledger!.realisedGains),
      accounts.flatMap((a) => a.ledger!.income),
    );
    return {
      currency: c,
      summary: combineValuationSummaries(
        c,
        accounts.map((a) => a.summary!),
      ),
      thisYear: years.find((y) => y.financialYear === financialYear) ?? null,
    };
  });

  const held = snapshot.accounts.flatMap((a) => (a.valuation?.holdings ?? []).map((h) => h.securityId));
  const research = researchOverview(reports, asOf, held);
  const valuedIds = [...values.keys()];
  const [valuedCloses, valuedSecurities] = await Promise.all([prices.latestCloses(valuedIds, asOf), securityMasterRepository(db).findByIds(valuedIds)]);
  const gaps = valuationGaps(values, valuedCloses, valuedSecurities, new Set(held), new Set(items.map((v) => v.security.id)));

  const traded = [...new Set(snapshot.accounts.flatMap((a) => a.events.flatMap((e) => ("securityId" in e && e.securityId ? [e.securityId] : []))))];
  const actions = await corporateActionsRepository(db).listForSecurities(traded);
  const theses = await currentThesisStates({ journal: journalRepository(db, userId), checks: thesisChecksRepository(db, userId) });
  const brokenIds = [...theses].filter(([, t]) => t.state.health === "broken").map(([id]) => id);
  const brokenSecurities = await securityMasterRepository(db).findByIds(brokenIds);
  const broken = brokenThesisItems(
    brokenIds.map((id) => ({
      securityId: id,
      ticker: brokenSecurities.get(id)?.ticker ?? "Unknown",
      pillars: theses.get(id)!.state.pillars.filter((p) => p.health === "broken").map((p) => p.pillar.title),
    })),
  );
  const rules = await loadPortfolioRules(db, userId, asOf, snapshot);
  // Ledger problems first, then broken theses and broken policy limits, then entries that look missing, then prices.
  const portfolioItems = attentionItems(snapshot);
  const attention = [
    ...portfolioItems.filter((i) => i.kind === "ledger"),
    ...broken,
    ...policyItems(rules),
    ...missingEntryItems(snapshot, actions),
    ...portfolioItems.filter((i) => i.kind !== "ledger"),
  ];
  const dataProblems = await dataQualityRepository(db).openIssues([...new Set(held)]);
  if (dataProblems.length > 0) {
    const tickers = [...new Set(dataProblems.map((p) => p.ticker))].join(", ");
    attention.push({
      kind: "data-quality",
      text: `${dataProblems.length} possible problem${dataProblems.length === 1 ? "" : "s"} in the stored market data for ${tickers}.`,
      href: "/settings#data-quality",
    });
  }
  // Scheduled jobs failing or overdue and data gone stale: one line linking to Settings > Data sources.
  const health = await loadJobHealth(db, DAILY_JOBS);
  const healthLine = healthSummary(health.problems);
  if (healthLine) attention.push({ kind: "job-health", text: healthLine, href: "/settings#job-health" });
  // Alerts that ask for ollie today (D-041): one line linking to the daily digest (job health has its own line above).
  const digest = await loadDailyDigest(db, userId);
  if (digest.actNow.length + digest.reviewToday.length > 0) {
    attention.push({ kind: "digest", text: `Daily digest: ${digest.headline}`, href: "/digest" });
  }
  if (research.dueForReview.length > 0) {
    const tickers = research.dueForReview.map((e) => e.ticker).join(", ");
    attention.push({ kind: "review-due", text: `Research due for review: ${tickers}.`, href: "/research" });
  }

  const killCriteria = new Map([...theses].map(([id, t]) => [id, t.state.pillars.map((p) => `${p.pillar.title}: ${p.pillar.killCriteria}`)]));
  const opportunities = await loadOpportunityCards(db, userId, asOf, killCriteria);
  const waitingScores = (await scoreDraftsRepository(db, userId).pending()).filter((d) => d.kind === "opportunity").length;
  const picksTrackRecord = picksTrackRecordSummary(await loadPicksTrackRecord(db, userId, asOf));
  const followed = [...new Set([...held, ...items.map((v) => v.security.id)])];
  const upcoming = await loadCalendar(db, userId, asOf, asOf, addDays(asOf, COMING_UP_DAYS), { securityIds: followed, market: true });

  return {
    asOf,
    financialYear,
    snapshot,
    totals,
    attention,
    watchlistCount: lists.length,
    moves: watchlistMoves(listItems, latestWatched, whenAdded),
    research,
    gaps,
    rules,
    opportunities,
    waitingScores,
    picksTrackRecord,
    upcoming,
  };
}
