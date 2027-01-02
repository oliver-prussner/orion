import { corporateActionsRepository } from "@/core/db/repositories/corporate-actions";
import { automationsRepository } from "@/core/db/repositories/automations";
import { dataQualityRepository } from "@/core/db/repositories/data-quality";
import { eventsRepository } from "@/core/db/repositories/events";
import { inboxRepository } from "@/core/db/repositories/inbox";
import { investmentPolicyRepository } from "@/core/db/repositories/investment-policy";
import { healthSummary } from "@/core/jobs/health";
import { loadJobHealth } from "@/core/jobs/health-load";
import { DAILY_JOBS } from "@/core/jobs/registry";
import { journalRepository } from "@/core/db/repositories/journal";
import { pricesRepository } from "@/core/db/repositories/prices";
import { researchRepository } from "@/core/db/repositories/research";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { thesisChecksRepository } from "@/core/db/repositories/thesis-checks";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { addDays, combineValuationSummaries, currency, type CurrencyCode, type PlainDate, type ValuationSummary } from "@/core/finance";
import { loadPortfolioRules, portfolioChange, portfolioSnapshot, type PortfolioChange, type PortfolioDatabase, type PortfolioSnapshot } from "@/core/portfolio";
import { currentThesisStates } from "@/core/theses/current";
import { dailyDigest } from "@/core/automations";
import { followedSecurities } from "@/core/briefing/load";
import { alertItems, attentionItems, brokenThesisItems, approvalItems, belowRequiredItems, foundItems, missingEntryItems, newPickItems, policyItems, tradeItems, tradeReasonItems, type AttentionItem } from "./attention";
import { buyBelowFromExpected, loadOpportunityCards, loadPickDays, weeklyPicks, type OpportunityCards } from "./opportunities";
import { PROOF_GATE } from "@/core/research/proof-gate";
import { loadNewCompanies } from "@/core/research/new-companies-load";
import { loadWaiting, waitingParts } from "@/core/research/waiting";
import { bestNewFinds, loadUnfollowed, type NewFind } from "@/core/research/unfollowed";
import { loadPicksTrackRecord, picksTrackRecordSummary, type PicksTrackRecordSummary } from "@/core/research/picks";
import { loadCalendar } from "@/core/catalysts/load";
import type { CalendarEntry } from "@/core/catalysts/calendar";
import { researchOverview } from "./research-overview";
import { buyPrices, WEEK_DAYS, weekChanges, type BuyPrice, type WeekChange } from "./today";

export interface CurrencyTotals {
  currency: CurrencyCode;
  summary: ValuationSummary;
  /** Change over the last week; null when it cannot be worked out for every holding. */
  week: PortfolioChange | null;
}

export interface DashboardData {
  asOf: PlainDate;
  snapshot: PortfolioSnapshot;
  /** One entry per base currency across the accounts whose ledger works out (usually just AUD). */
  totals: CurrencyTotals[];
  /** What asks for ollie, most serious first, then problems with Orion's own data and jobs. */
  attention: AttentionItem[];
  /** How many companies are held or watched. */
  followed: number;
  changes: WeekChange[];
  /** Companies with a buy price, the closest to it first. */
  buyPrices: BuyPrice[];
  /** Top companies by opportunity score (D-041). */
  opportunities: OpportunityCards;
  /** Opportunity score proposals Claude saved that ollie has not decided on; picks can only come from saved scores. */
  waitingScores: number;
  /** The best companies Claude found that ollie does not follow, scored from drafts still waiting (D-096). */
  newFinds: readonly NewFind[];
  /** How past weekly picks did (D-052). */
  picksTrackRecord: PicksTrackRecordSummary;
  /** The next 30 days of the catalyst calendar for holdings and watchlists, plus market dates (issue #115). */
  upcoming: CalendarEntry[];
}


/** How far ahead "Coming up" looks. */
export const COMING_UP_DAYS = 30;

/** Everything the Today screen shows, read-only, for one user. */
export async function loadDashboard(db: PortfolioDatabase, userId: string, asOf: PlainDate, now: Date = new Date()): Promise<DashboardData> {
  const securityMaster = securityMasterRepository(db);
  const reading = { reports: researchRepository(db, userId).listReports(), newCompanies: loadNewCompanies(db, userId, now) };
  const [snapshot, followed, reports, theses, alerts, policy, health, inbox, newCompanies, waiting, { companies: finds }, unexplained] = await Promise.all([
    portfolioSnapshot(db, userId, asOf),
    followedSecurities(db, userId, asOf),
    reading.reports,
    currentThesisStates({ journal: journalRepository(db, userId), checks: thesisChecksRepository(db, userId) }),
    automationsRepository(db, userId).listAlerts({ limit: 300 }),
    investmentPolicyRepository(db, userId).effective(),
    loadJobHealth(db, DAILY_JOBS),
    inboxRepository(db, userId).waiting(),
    reading.newCompanies,
    loadWaiting(db, userId, now, reading),
    loadUnfollowed(db, userId, asOf, reading.reports),
    journalRepository(db, userId).tradesWithoutDecision(PROOF_GATE.start),
  ]);
  const held = [...new Set(snapshot.accounts.flatMap((a) => (a.valuation?.holdings ?? []).map((h) => h.securityId)))];
  const traded = [...new Set(snapshot.accounts.flatMap((a) => a.events.flatMap((e) => ("securityId" in e && e.securityId ? [e.securityId] : []))))];
  const ids = followed.map((s) => s.id);
  const brokenIds = [...theses].filter(([, t]) => t.state.health === "broken").map(([id]) => id);
  const killCriteria = new Map([...theses].map(([id, t]) => [id, t.state.pillars.map((p) => `${p.pillar.title}: ${p.pillar.killCriteria}`)]));
  const weekAgo = addDays(asOf, -WEEK_DAYS);

  const [weeks, actions, named, rules, dataProblems, closes, latest, events, expected, opportunities, trackRecord, upcoming] = await Promise.all([
    portfolioChange(db, snapshot, WEEK_DAYS),
    corporateActionsRepository(db).listForSecurities(traded),
    securityMaster.findByIds(brokenIds),
    loadPortfolioRules(db, userId, asOf, snapshot),
    dataQualityRepository(db).openIssues(held),
    ids.length > 0 ? pricesRepository(db).closesBetween(ids, addDays(weekAgo, -7), asOf) : [],
    pricesRepository(db).latestCloses(ids, asOf),
    ids.length > 0 ? eventsRepository(db, userId).between(addDays(weekAgo, 1), asOf, ids) : [],
    valuationsRepository(db, userId).latestExpectedReturns(ids),
    loadOpportunityCards(db, userId, asOf, killCriteria),
    loadPicksTrackRecord(db, userId, asOf),
    loadCalendar(db, userId, asOf, asOf, addDays(asOf, COMING_UP_DAYS), { securityIds: ids, market: true }),
  ]);

  const byCurrency = new Map<CurrencyCode, PortfolioSnapshot["accounts"]>();
  for (const a of snapshot.accounts) {
    if (!a.summary) continue;
    const c = currency(a.account.baseCurrency);
    byCurrency.set(c, [...(byCurrency.get(c) ?? []), a]);
  }
  const totals = [...byCurrency].map(([c, accounts]): CurrencyTotals => ({
    currency: c,
    summary: combineValuationSummaries(
      c,
      accounts.map((a) => a.summary!),
    ),
    week: weeks.find((w) => w.currency === c) ?? null,
  }));

  const ticker = (id: string) => named.get(id)?.ticker ?? "Unknown";
  const broken = brokenThesisItems(brokenIds.map((id) => ({ securityId: id, ticker: ticker(id), pillars: theses.get(id)!.state.pillars.filter((p) => p.health === "broken").map((p) => p.pillar.title) })));
  const research = researchOverview(reports, asOf, held);
  const portfolioItems = attentionItems(snapshot);
  // A trade that breaks the holdings comes first, then decisions, then reading and records, then Orion's own data and jobs.
  const alertRows = alertItems(dailyDigest(alerts, now));
  const { picks } = weeklyPicks(opportunities.cards);
  const pickDays = await loadPickDays(db, userId, picks);
  const attention: AttentionItem[] = [
    ...portfolioItems.filter((i) => i.kind === "ledger"),
    ...alertRows.filter((i) => i.kind === "act-now"),
    ...broken,
    ...policyItems(rules),
    ...belowRequiredItems(rules, asOf),
    ...newPickItems(picks.map((p) => ({ securityId: p.securityId, name: p.name, score: p.score, since: pickDays.get(p.securityId) ?? null })), asOf),
    ...approvalItems(waitingParts(waiting)),
    ...foundItems(newCompanies, asOf),
    ...tradeItems(inbox.length),
    ...tradeReasonItems(unexplained, asOf),
    ...missingEntryItems(snapshot, actions),
    ...alertRows.filter((i) => i.kind !== "act-now"),
  ];
  if (research.dueForReview.length > 0) {
    attention.push({
      kind: "review-due",
      tag: "Read",
      title: research.dueForReview.length === 1 ? `Research on ${research.dueForReview[0]!.ticker} is due for another look` : `${research.dueForReview.length} research reports are due for another look`,
      detail: `${research.dueForReview.map((e) => e.ticker).join(", ")}. The review date has passed.`,
      href: "/research",
    });
  }
  attention.push(...portfolioItems.filter((i) => i.kind !== "ledger"));
  if (dataProblems.length > 0) {
    attention.push({
      kind: "data-quality",
      tag: "Check",
      title: `Prices for ${[...new Set(dataProblems.map((p) => p.ticker))].join(", ")} look odd`,
      detail: `${dataProblems.length} possible ${dataProblems.length === 1 ? "problem" : "problems"} in the stored data, so check before relying on ${dataProblems.length === 1 ? "it" : "them"}.`,
      href: "/settings?show=data#data-quality",
    });
  }
  const healthLine = healthSummary(health.problems);
  if (healthLine) attention.push({ kind: "job-health", tag: "Check", title: "Some of Orion's data is late", detail: healthLine, href: "/settings?show=data#job-health" });

  const buyBelow = new Map(
    [...expected].flatMap(([id, e]) => {
      const b = buyBelowFromExpected(e, policy.requiredReturnPercent);
      return b ? [[id, b] as const] : [];
    }),
  );
  return {
    asOf,
    snapshot,
    totals,
    attention,
    followed: followed.length,
    changes: weekChanges(followed, closes, events, asOf),
    buyPrices: buyPrices(followed, buyBelow, latest),
    opportunities,
    waitingScores: waiting.scores.filter((d) => d.kind === "opportunity").length,
    newFinds: bestNewFinds(finds),
    picksTrackRecord: picksTrackRecordSummary(trackRecord),
    upcoming,
  };
}
