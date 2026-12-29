import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { automationsRepository } from "@/core/db/repositories/automations";
import { loadCalendar } from "@/core/catalysts/load";
import { catalystsRepository } from "@/core/db/repositories/catalysts";
import { eventsRepository } from "@/core/db/repositories/events";
import { journalRepository } from "@/core/db/repositories/journal";
import { thesisChecksRepository } from "@/core/db/repositories/thesis-checks";
import { fxRatesRepository } from "@/core/db/repositories/fx-rates";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { pushSubscriptionsRepository } from "@/core/db/repositories/push-subscriptions";
import { pricesRepository } from "@/core/db/repositories/prices";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { investmentPolicyRepository } from "@/core/db/repositories/investment-policy";
import { newsAfterValuations } from "@/core/research/opportunity-facts";
import { loadNewPicks } from "@/core/research/picks";
import { buyBelowFromExpected } from "@/core/research/opportunity-cards";
import { followedSecurityIds, watchlistsRepository } from "@/core/db/repositories/watchlists";
import { relationshipsRepository } from "@/core/db/repositories/relationships";
import type * as schema from "@/core/db/schema";
import { holdingsFromParcels } from "@/core/finance";
import { portfolioSnapshot } from "@/core/portfolio";
import { currentThesisStates } from "@/core/theses/current";
import { biasFlagsFor, concentrationContext } from "@/core/research/bias-inputs";
import { pushAlerts, vapidConfigFromEnv, webPushSender } from "@/core/notifications/push";
import type { AutomationRunDeps } from "./run";
import { alertsToPush } from "./levels";
import { researchRepository } from "@/core/db/repositories/research";
import { dateInTimeZone, type PlainDate } from "@/core/finance";
import { ideasRepository } from "@/core/db/repositories/ideas";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** Wires an automation run for one user to the database. */
export function automationRunDeps(db: Database, userId: string): AutomationRunDeps {
  const watchlists = watchlistsRepository(db, userId);
  const securities = securityMasterRepository(db);
  const prices = pricesRepository(db);
  const portfolio = portfolioRepository(db, userId);
  const fxRates = fxRatesRepository(db);
  const vapid = vapidConfigFromEnv();
  const newsSince = async (id: string, valuedOn: PlainDate, today: PlainDate) => (await newsAfterValuations(db, userId, new Map([[id, valuedOn]]), today)).get(id) ?? null;
  return {
    catalysts: catalystsRepository(db, userId),
    calendar: (today, to, ids) => loadCalendar(db, userId, today, today, to, { securityIds: ids }),
    events: eventsRepository(db, userId),
    async interest(today) {
      const snapshot = await portfolioSnapshot(db, userId, today);
      const held = new Set<string>();
      for (const a of snapshot.accounts) for (const h of holdingsFromParcels(a.ledger?.parcels ?? [])) held.add(h.securityId);
      const watched = new Set((await watchlists.listAllItems()).map((i) => i.security.id));
      return { held, watched };
    },
    theses: (ids) => currentThesisStates({ journal: journalRepository(db, userId), checks: thesisChecksRepository(db, userId) }, ids),
    bias: {
      securities: () => journalRepository(db, userId).securitiesWithRecords(),
      flags: (securityId, today, context) => biasFlagsFor(db, userId, securityId, today, context),
      context: (today) => concentrationContext(db, userId, today),
    },
    // Only act-now alerts are pushed, at most WEEKLY_PUSH_CAP in seven days (D-041); the rest wait in the digest.
    notify: vapid
      ? async (alerts) => {
          const repo = automationsRepository(db, userId);
          const now = new Date();
          const chosen = alertsToPush(alerts, await repo.pushedSince(new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)));
          if (chosen.length === 0) return;
          await repo.markPushed(
            chosen.map((a) => a.id),
            now,
          );
          await pushAlerts({ devices: pushSubscriptionsRepository(db, userId), send: webPushSender(vapid) }, chosen);
        }
      : undefined,
    async reviews(securityIds) {
      const reports = await researchRepository(db, userId).listReports();
      return reports.flatMap((r) => {
        if (securityIds && !securityIds.includes(r.security.id)) return [];
        const published = r.versions.find((v) => v.status === "published");
        return published?.reviewDueOn ? [{ securityId: r.security.id, versionId: published.id, versionNumber: published.versionNumber, reviewDueOn: published.reviewDueOn as PlainDate }] : [];
      });
    },
    async agedClaims(cutoff, securityIds) {
      const rows = await researchRepository(db, userId).agedClaims(cutoff, securityIds);
      return rows.map((r) => ({ ...r, oldestSourceOn: r.oldestSourceOn as PlainDate }));
    },
    async heldSecurities(today) {
      const snapshot = await portfolioSnapshot(db, userId, today);
      return new Set(snapshot.accounts.flatMap((a) => (a.valuation?.holdings ?? []).map((h) => h.securityId)));
    },
    async scanWarnings(since) {
      const [followed, signals] = await Promise.all([followedSecurityIds(db, userId), ideasRepository(db, userId).signals()]);
      return signals
        .filter((s) => s.direction === "warning" && followed.has(s.securityId) && dateInTimeZone(s.createdAt, "Australia/Sydney") >= since)
        .map((s) => ({ signalId: s.id, securityId: s.securityId, kind: s.kind, summary: s.summary }));
    },
    newPicks: (today) => loadNewPicks(db, userId, today),
    async linkedCompanies() {
      const relationships = relationshipsRepository(db, userId);
      const followed = [...(await followedSecurityIds(db, userId))];
      const links = await Promise.all(followed.map(async (securityId) => (await relationships.relatedSecurities(securityId)).map((r) => ({ securityId, relatedId: r.securityId, relatedLabel: r.label, via: r.via }))));
      return links.flat();
    },
    automations: automationsRepository(db, userId),
    prices,
    async watchlistSecurities(watchlistId) {
      return [...new Set((await watchlists.listItems(watchlistId)).map((i) => i.security.id))];
    },
    async securityLabels(ids) {
      const rows = await securities.findByIds(ids);
      return new Map([...rows].map(([id, s]) => [id, { id, ticker: s.ticker, name: s.name }]));
    },
    // Base-case value per share from the security's latest published valuation version.
    async intrinsicValue(securityId, runDate) {
      const v = (await valuationsRepository(db, userId).latestIntrinsicValues([securityId])).get(securityId);
      return v ? { perShare: v.valuePerShare, currency: v.currency, valuationVersionId: v.versionId, valuedOn: v.asOf, newsSince: await newsSince(securityId, v.asOf, runDate) } : null;
    },
    async buyBelowValue(securityId, runDate) {
      const [expected, policy] = await Promise.all([valuationsRepository(db, userId).latestExpectedReturns([securityId]), investmentPolicyRepository(db, userId).effective()]);
      const e = expected.get(securityId);
      const b = e ? buyBelowFromExpected(e, policy.requiredReturnPercent) : null;
      return e && b ? { perShare: b.price, currency: b.currency, valuationVersionId: e.versionId, valuedOn: e.asOf, newsSince: await newsSince(securityId, e.asOf, runDate) } : null;
    },
    portfolio: {
      account: (accountId) => portfolio.getAccount(accountId),
      transactions: (accountId) => portfolio.listTransactions(accountId),
      closesBetween: (ids, from, to) => prices.closesBetween(ids, from, to),
      ratesBetween: (base, quotes, from, to) => fxRates.ratesBetween(base, quotes, from, to),
      async securityTickers(ids) {
        const rows = await securities.findByIds(ids);
        return new Map([...rows].map(([id, s]) => [id, s.ticker]));
      },
    },
  };
}
