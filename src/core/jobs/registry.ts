import { jobsRepository } from "@/core/db/repositories/jobs";
import { toDecimal } from "@/core/finance";
import { credibilityRepository } from "@/core/db/repositories/credibility";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { automationRunDeps } from "@/core/automations/deps";
import { RUN_DUE_AUTOMATIONS_JOB, runDueAutomationsHandler } from "@/core/automations/handler";
import { automationSchedulerRepository } from "@/core/db/repositories/automations";
import { fxRatesRepository } from "@/core/db/repositories/fx-rates";
import { pricesRepository } from "@/core/db/repositories/prices";
import { compressOldProviderResponses, providerResponsesRepository } from "@/core/db/repositories/provider-responses";
import type * as schema from "@/core/db/schema";
import { corporateActionsRepository } from "@/core/db/repositories/corporate-actions";
import { dataQualityRepository } from "@/core/db/repositories/data-quality";
import { dataStatusRepository } from "@/core/db/repositories/data-status";
import { eventsRepository, sharedEventsRepository } from "@/core/db/repositories/events";
import { storeSkippedYears } from "@/core/db/repositories/company-statements";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { sectorFillTargets, sharedSectorsRepository } from "@/core/db/repositories/sectors";
import { cashFlowReportsRepository } from "@/core/db/repositories/cash-flows";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { isMiner } from "@/core/catalysts/calendar";
import { outcomesRepository } from "@/core/db/repositories/outcomes";
import { thesisChecksRepository, thesisEvaluationTargets } from "@/core/db/repositories/thesis-checks";
import { predictionsRepository, usersWithValuations } from "@/core/db/repositories/predictions";
import { inboxEmailsRepository, usersWithPendingEmails } from "@/core/db/repositories/inbox-emails";
import { CONVERT_INBOX_EMAILS_JOB, convertInboxEmailsHandler } from "./handlers/convert-inbox-emails";
import { firstLooksRepository } from "@/core/db/repositories/first-looks";
import { isPassedOver, newestLooks } from "@/core/research/first-looks";
import { loadNewCompanies } from "@/core/research/new-companies-load";
import { ideasRepository, lastDiscoveryDay } from "@/core/db/repositories/ideas";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { universeRepository } from "@/core/db/repositories/universe";
import { allUserIds, licenceHolderId } from "@/core/db/repositories/users";
import { followedSecurityIds } from "@/core/db/repositories/watchlists";
import { EODHD_PROVIDER_ID, EodhdProvider, ProviderError, fetchAbsSeries, fetchRbaCopy, fetchForm4, fetchRbaCashRate, fetchForm4Submission, fetchSchedule13d, fetchFailsCloses, fetchSecDailyIndex, fetchSecDocument, fetchSecFilings, InMemoryRawResponseStore, fetchSecFrame, fetchSecIndustry, fetchSecListings, SEC_LINES_CHANGED_AT, SEC_PROVIDER_ID, latestAsicShortPositions, RbaFxProvider, SecEdgarProvider, TiingoProvider } from "@/core/marketdata";
import { SYNC_FX_JOB, syncFxHandler } from "./handlers/sync-fx";
import { CHECK_DATA_QUALITY_JOB, checkDataQualityHandler } from "./handlers/check-data-quality";
import { SYNC_CORPORATE_ACTIONS_JOB, syncCorporateActionsHandler } from "./handlers/sync-corporate-actions";
import { recordForecastResults } from "@/core/predictions/record-results";
import { RESOLVE_PREDICTIONS_JOB, resolvePredictionsHandler } from "./handlers/resolve-predictions";
import { SCAN_SIGNALS_JOB, scanSignalsHandler } from "./handlers/scan-signals";
import { SYNC_PRICES_JOB, syncPricesHandler } from "./handlers/sync-prices";
import { SYNC_STATEMENTS_JOB, syncStatementsHandler } from "./handlers/sync-statements";
import { SYNC_UNIVERSE_JOB, syncUniverseHandler } from "./handlers/sync-universe";
import { RANK_UNIVERSE_JOB, rankUniverseHandler } from "./handlers/rank-universe";
import { SYNC_SEC_FILINGS_JOB, syncSecFilingsHandler } from "./handlers/sync-sec-filings";
import { COMPRESS_RAW_RESPONSES_JOB, compressRawResponsesHandler } from "./handlers/compress-raw-responses";
import { SYNC_ASX_LISTINGS_JOB, syncAsxListingsHandler } from "./handlers/sync-asx-listings";
import { SYNC_SEC_SECTORS_JOB, syncSecSectorsHandler } from "./handlers/sync-sec-sectors";
import { SEC_EXCHANGES } from "./handlers/sync-statements";
import { SYNC_SHORT_POSITIONS_JOB, syncShortPositionsHandler } from "./handlers/sync-short-positions";
import { SYNC_ASX_ANNOUNCEMENTS_JOB, syncAsxAnnouncementsHandler } from "./handlers/sync-asx-announcements";
import { creditCheck, creditsRemaining, fetchFinancials, filingMarkdown, FINANCIAL_FILINGS_PROVIDER_ID, WHOLE_REPORT_WINDOW, listFilings, parseFinancials, resolveCompany, SIGNAL_CANDIDATE_CODES } from "@/core/sources/financial-filings";
import { PRESCREEN_ASX_JOB, prescreenAsxHandler } from "./handlers/prescreen-asx";
import { READ_ASX_CASH_JOB, readAsxCashHandler } from "./handlers/read-asx-cash";
import { READ_ASX_NOTICES_JOB, readAsxNoticesHandler } from "./handlers/read-asx-notices";
import { HISTORY_DAYS } from "./health";
import { SYNC_GOVERNMENT_CONTRACTS_JOB, syncGovernmentContractsHandler } from "./handlers/sync-government-contracts";
import { AUSTENDER_PROVIDER_ID, fetchAustender, fetchUsaspending } from "@/core/sources/public-records/government-contracts";
import { daysReadIn, SCAN_INSIDER_BUYING_JOB, scanInsiderBuyingHandler } from "./handlers/scan-insider-buying";
import { COMPARE_FILING_WORDING_JOB, compareFilingWordingHandler } from "./handlers/compare-filing-wording";
import { SYNC_MACRO_RELEASES_JOB, syncMacroReleasesHandler } from "./handlers/sync-macro-releases";
import { EVALUATE_THESES_JOB, evaluateThesesHandler } from "./handlers/evaluate-theses";
import { RECORD_PICKS_JOB, recordPicksHandler } from "./handlers/record-picks";
import { REFRESH_SCORES_JOB, refreshScoresHandler } from "./handlers/refresh-scores";
import { refreshScores } from "@/core/research/opportunity-refresh";
import { RECORD_SIGNAL_OUTLOOKS_JOB, recordSignalOutlooksHandler } from "./handlers/record-signal-outlooks";
import { recordSignalOutlooks } from "@/core/research/signal-outlooks";
import { recordWeeklyPicks } from "@/core/research/picks";
import { SYNC_PUBLIC_RECORDS_JOB, syncPublicRecordsHandler } from "./handlers/sync-public-records";
import { fetchTrialUpdates } from "@/core/sources/public-records/clinical-trials";
import { fetchRecalls } from "@/core/sources/public-records/openfda-recalls";
import { fetchTenements } from "@/core/sources/public-records/wa-tenements";
import { FIND_FILING_MENTIONS_JOB, findFilingMentionsHandler } from "./handlers/find-filing-mentions";
import { searchFilings } from "@/core/sources/filing-search";
import { readWebPage } from "@/core/sources/web-page";
import { SYNC_ROUGH_PRICES_JOB, syncRoughPricesHandler } from "./handlers/sync-rough-prices";
import { addUsLooks, laterCloses } from "@/core/research/first-looks-load";
import type { JobHandler } from "./runner";
import type { DailyJob } from "./schedule";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** SEC asks automated clients to identify themselves (SEC_USER_AGENT, e.g. "Orion <contact email>"). */
const secUserAgent = () => process.env.SEC_USER_AGENT || "Orion (private, non-commercial research tool)";

/**
 * Every job type Orion runs, wired to the server database. Keep handler names
 * stable: they are stored on queued jobs.
 */
export function createJobHandlers(db: Database): Readonly<Record<string, JobHandler>> {
  const store = providerResponsesRepository(db);
  return {
    [SYNC_FX_JOB]: syncFxHandler({ provider: new RbaFxProvider({ store }), fxRates: fxRatesRepository(db) }),
    [SYNC_PRICES_JOB]: syncPricesHandler({
      // Created when the job runs, so a missing EODHD_API_KEY fails only this job, plainly.
      provider: () => new EodhdProvider({ apiKey: process.env.EODHD_API_KEY ?? "", store }),
      prices: pricesRepository(db),
      providerId: EODHD_PROVIDER_ID,
      // US shares come from Tiingo once its free key is set, which leaves EODHD's calls to the ASX (D-151).
      usProvider: () => (process.env.TIINGO_API_KEY ? new TiingoProvider({ apiKey: process.env.TIINGO_API_KEY, store }) : null),
      addUsLooks: async () => addUsLooks(db, await allUserIds(db)),
    }),
    [SYNC_CORPORATE_ACTIONS_JOB]: syncCorporateActionsHandler({
      provider: () => new EodhdProvider({ apiKey: process.env.EODHD_API_KEY ?? "", store }),
      usProvider: () => (process.env.TIINGO_API_KEY ? new TiingoProvider({ apiKey: process.env.TIINGO_API_KEY, store }) : null),
      actions: corporateActionsRepository(db),
      providerId: EODHD_PROVIDER_ID,
    }),
    [SYNC_STATEMENTS_JOB]: syncStatementsHandler({
      // SEC asks automated clients to identify themselves (SEC_USER_AGENT, e.g. "Orion <contact email>").
      provider: () => new SecEdgarProvider({ store, userAgent: secUserAgent() }),
      statements: financialStatementsRepository(db),
      storeSkippedYears: (now) => storeSkippedYears(db, now),
    }),
    [SYNC_UNIVERSE_JOB]: syncUniverseHandler({
      source: () => {
        const options = { store, userAgent: secUserAgent() };
        return { listings: () => fetchSecListings(options), frame: (concept, unit, period) => fetchSecFrame(options, concept, unit, period) };
      },
      universe: universeRepository(db),
    }),
    [SYNC_ROUGH_PRICES_JOB]: syncRoughPricesHandler({ fetchCloses: (half) => fetchFailsCloses({ userAgent: secUserAgent() }, half), universe: universeRepository(db) }),
    [RANK_UNIVERSE_JOB]: rankUniverseHandler({
      lastFoundOn: () => lastDiscoveryDay(db),
      toResearch: async (userId) => (await loadNewCompanies(db, userId, new Date())).filter((c) => c.foundByOrion && c.next.step === "research").length,
      passedOver: async (userId, day) => {
        const looks = newestLooks(await firstLooksRepository(db, userId).all());
        const closes = await laterCloses(db, [...looks.values()]);
        return new Set([...looks].filter(([key, look]) => isPassedOver(look, day, closes.get(key))).map(([key]) => key));
      },
      universe: universeRepository(db),
      framesRead: () => universeRepository(db).framesRead(),
      users: () => allUserIds(db),
      ideasFor: (userId) => ideasRepository(db, userId),
      followed: (userId) => followedSecurityIds(db, userId),
      securities: securityMasterRepository(db),
      // Banks, insurers and property are left out (D-076). An unreadable industry does not stop the search.
      industryOf: async (cik) => {
        try {
          return (await fetchSecIndustry({ store, userAgent: secUserAgent() }, cik)).data?.sic ?? null;
        } catch (error) {
          if (error instanceof ProviderError) return null;
          throw error;
        }
      },
      // Late reports and withdrawn figures (D-128). Unreadable filings do not stop the search.
      filingsOf: async (cik, since) => {
        try {
          return (await fetchSecFilings({ store, userAgent: secUserAgent() }, cik, since)).data;
        } catch (error) {
          if (error instanceof ProviderError) return null;
          throw error;
        }
      },
      // Insider buying for the best inflection candidates (D-050): on-market Form 4 purchases not under a 10b5-1 plan.
      insiderBuys: async (cik, since) => {
        const options = { store, userAgent: secUserAgent() };
        try {
          const { data } = await fetchSecFilings(options, cik, since);
          let total = toDecimal(0);
          for (const f of data.filter((x) => x.form === "4").slice(0, 10)) {
            const { data: summary } = await fetchForm4(options, f.accessionNumber, f.url);
            if (!summary.underPlan) total = total.plus(summary.bought.value);
          }
          return total;
        } catch (error) {
          if (error instanceof ProviderError) return null;
          throw error;
        }
      },
    }),
    [SYNC_SEC_FILINGS_JOB]: syncSecFilingsHandler({
      fetchFilings: (cik, since) => fetchSecFilings({ store, userAgent: secUserAgent() }, cik, since),
      fetchForm4: (accession, url) => fetchForm4({ store, userAgent: secUserAgent() }, accession, url),
      fetchSchedule13d: (accession, url) => fetchSchedule13d({ store, userAgent: secUserAgent() }, accession, url),
      statements: financialStatementsRepository(db),
      events: sharedEventsRepository(db),
    }),
    [SCAN_INSIDER_BUYING_JOB]: scanInsiderBuyingHandler({
      fetchIndex: (day) => fetchSecDailyIndex({ userAgent: secUserAgent() }, day),
      fetchSubmission: (entry) => fetchForm4Submission({ userAgent: secUserAgent() }, entry),
      // Kept in memory only: a market-wide scan would fill the raw store, and SEC keeps every filing.
      fetchFilings: async (cik, since) => (await fetchSecFilings({ store: new InMemoryRawResponseStore(), userAgent: secUserAgent() }, cik, since)).data,
      fetchForm4: async (accession, url) => (await fetchForm4({ store: new InMemoryRawResponseStore(), userAgent: secUserAgent() }, accession, url)).data,
      universe: universeRepository(db),
      securities: securityMasterRepository(db),
      events: sharedEventsRepository(db),
      users: () => allUserIds(db),
      daysRead: async () => daysReadIn(await jobsRepository(db).resultsSince(SCAN_INSIDER_BUYING_JOB, new Date(Date.now() - 10 * 24 * 60 * 60 * 1000))),
      ideasFor: (userId) => ideasRepository(db, userId),
    }),
    [READ_ASX_NOTICES_JOB]: readAsxNoticesHandler({
      apiKey: () => process.env.FINANCIAL_FILINGS_API_KEY ?? "",
      holder: () => licenceHolderId(db),
      followed: async (userId) => (await financialStatementsRepository(db).syncTargets(FINANCIAL_FILINGS_PROVIDER_ID, ["ASX"], { userId })).map((t) => t.securityId),
      eventsFor: (userId) => eventsRepository(db, userId),
      events: sharedEventsRepository(db),
      creditsRemaining: (key) => creditsRemaining(key),
      read: (key, id) => filingMarkdown(key, id),
    }),
    [READ_ASX_CASH_JOB]: readAsxCashHandler({
      apiKey: () => process.env.FINANCIAL_FILINGS_API_KEY ?? "",
      holder: () => licenceHolderId(db),
      followed: async (userId) => {
        const targets = await financialStatementsRepository(db).syncTargets(FINANCIAL_FILINGS_PROVIDER_ID, ["ASX"], { userId });
        const ids = targets.map((t) => t.securityId);
        const [names, sectors, reported] = await Promise.all([securityMasterRepository(db).findByIdsWithExchange(ids), sectorsRepository(db, userId).forSecurities(ids), cashFlowReportsRepository(db, userId).securitiesWithReports(ids)]);
        return targets.map((t) => ({ securityId: t.securityId, held: t.held, companyId: /^\d+$/.test(t.symbol ?? "") ? Number(t.symbol) : null, miner: isMiner(names.get(t.securityId)?.name ?? "", sectors.get(t.securityId)), hasReports: reported.has(t.securityId) }));
      },
      eventsFor: (userId) => eventsRepository(db, userId),
      events: sharedEventsRepository(db),
      reportsFor: (userId) => cashFlowReportsRepository(db, userId),
      earlierResults: (since) => jobsRepository(db).resultsSince(READ_ASX_CASH_JOB, since),
      creditsRemaining: (key) => creditsRemaining(key),
      list: (key, options) => listFilings(key, options),
      read: (key, id) => filingMarkdown(key, id, fetch, WHOLE_REPORT_WINDOW),
    }),
    [COMPARE_FILING_WORDING_JOB]: compareFilingWordingHandler({
      fetchFilings: (cik) => fetchSecFilings({ store, userAgent: secUserAgent() }, cik),
      fetchDocument: (url) => fetchSecDocument({ userAgent: secUserAgent() }, url),
      statements: financialStatementsRepository(db),
      events: sharedEventsRepository(db),
    }),
    [FIND_FILING_MENTIONS_JOB]: findFilingMentionsHandler({
      targets: async () => {
        const followed = new Set((await Promise.all((await allUserIds(db)).map((id) => followedSecurityIds(db, id)))).flatMap((ids) => [...ids]));
        return (await securityMasterRepository(db).listActive()).filter((s) => s.type === "stock" && followed.has(s.id));
      },
      search: (q) => searchFilings(q, { secUserAgent: secUserAgent() }),
      lines: async (url, words) => {
        const page = await readWebPage(url, { find: [words], secUserAgent: secUserAgent() });
        return "found" in page ? page.found.map((f) => f.line) : [];
      },
      events: sharedEventsRepository(db),
    }),
    [COMPRESS_RAW_RESPONSES_JOB]: compressRawResponsesHandler({ compress: (before, limit) => compressOldProviderResponses(db, before, limit) }),
    [SYNC_ASX_LISTINGS_JOB]: syncAsxListingsHandler({
      fetchList: () => new EodhdProvider({ apiKey: process.env.EODHD_API_KEY ?? "", store }).getExchangeSymbols("AU"),
      securities: securityMasterRepository(db),
    }),
    [SYNC_SEC_SECTORS_JOB]: syncSecSectorsHandler({
      targets: () => sectorFillTargets(db, SEC_PROVIDER_ID, SEC_EXCHANGES),
      fetchIndustry: (cik) => fetchSecIndustry({ store, userAgent: process.env.SEC_USER_AGENT || "Orion (private, non-commercial research tool)" }, cik),
      shared: sharedSectorsRepository(db),
    }),
    [SYNC_SHORT_POSITIONS_JOB]: syncShortPositionsHandler({
      fetchLatest: (today) => latestAsicShortPositions({ store }, today),
      statements: financialStatementsRepository(db),
      events: sharedEventsRepository(db),
    }),
    [SYNC_GOVERNMENT_CONTRACTS_JOB]: syncGovernmentContractsHandler({
      austender: (url) => fetchAustender(url),
      usaspending: (q) => fetchUsaspending(q),
      austenderDownSince: async () => {
        const failing = await dataStatusRepository(db).failingParts(new Date(Date.now() - HISTORY_DAYS * 86_400_000));
        return failing.find((f) => f.type === SYNC_GOVERNMENT_CONTRACTS_JOB && f.part === AUSTENDER_PROVIDER_ID)?.firstFailureAt ?? null;
      },
      securities: securityMasterRepository(db),
      universe: universeRepository(db),
      statements: financialStatementsRepository(db),
      events: sharedEventsRepository(db),
      users: () => allUserIds(db),
      ideasFor: (userId) => ideasRepository(db, userId),
    }),
    [SYNC_ASX_ANNOUNCEMENTS_JOB]: syncAsxAnnouncementsHandler({
      // Free plan key (D-042); a missing key skips the job plainly.
      apiKey: () => process.env.FINANCIAL_FILINGS_API_KEY ?? "",
      creditsRemaining: (key) => creditsRemaining(key),
      list: (key, options) => listFilings(key, options),
      lastReadTo: async () => {
        const at = await jobsRepository(db).latestResultText(SYNC_ASX_ANNOUNCEMENTS_JOB, "readTo");
        return at ? new Date(at) : null;
      },
      resolve: (key, ticker, country) => resolveCompany(key, ticker, country),
      // The key is the licence holder's (D-053): only their companies spend its credits.
      statements: {
        syncTargets: async (provider, exchanges, options) =>
          financialStatementsRepository(db).syncTargets(provider, exchanges, { ...options, userId: (await licenceHolderId(db)) ?? undefined }),
        recordSymbol: (securityId, provider, symbol, validFrom) => financialStatementsRepository(db).recordSymbol(securityId, provider, symbol, validFrom),
      },
      events: sharedEventsRepository(db),
      // Untracked companies seen in director-dealing, substantial-holder or takeover announcements (D-048).
      candidates: {
        known: (companyIds) => financialStatementsRepository(db).securitiesBySymbol(FINANCIAL_FILINGS_PROVIDER_ID, companyIds),
        add: async (code, name, companyId, today) => {
          const auditUser = await licenceHolderId(db);
          if (!auditUser) return null;
          const row = await securityMasterRepository(db).ensure(
            { exchangeCode: "ASX", ticker: code, name, type: "stock", currency: "AUD" },
            auditUser,
            "discovery: ASX announcement candidate",
          );
          await financialStatementsRepository(db).recordSymbol(row.id, FINANCIAL_FILINGS_PROVIDER_ID, String(companyId), today);
          return row.id;
        },
      },
    }),
    [PRESCREEN_ASX_JOB]: prescreenAsxHandler({
      apiKey: () => process.env.FINANCIAL_FILINGS_API_KEY ?? "",
      signalled: (since) => sharedEventsRepository(db).announcementsByType(FINANCIAL_FILINGS_PROVIDER_ID, SIGNAL_CANDIDATE_CODES, since),
      companyIds: (ids) => financialStatementsRepository(db).symbolsFor(FINANCIAL_FILINGS_PROVIDER_ID, ids),
      stored: async (companyId) => {
        const hit = await store.findLatest(FINANCIAL_FILINGS_PROVIDER_ID, `financials:${companyId}`, new Date(Date.now() - 365 * 24 * 3600 * 1000));
        return hit ? parseFinancials(JSON.parse(hit.body)) : null;
      },
      fetch: async (key, companyId, fromYear) => {
        const out = await fetchFinancials(key, companyId, fromYear);
        await store.save({
          provider: FINANCIAL_FILINGS_PROVIDER_ID,
          requestKey: `financials:${companyId}`,
          request: `GET /companies/${companyId}/financials/?fiscal_period=FY&fiscal_year_from=${fromYear}`,
          contentType: "application/json",
          body: out.raw,
          licence: "personal",
          retrievedAt: new Date(),
        });
        return out;
      },
      creditCheck: (key, companyId) => creditCheck(key, companyId),
      // FinancialFilings figures are for the licence holder only (D-053).
      users: async () => {
        const holder = await licenceHolderId(db);
        return holder ? [holder] : [];
      },
      ideasFor: (userId) => ideasRepository(db, userId),
      followed: (userId) => followedSecurityIds(db, userId),
    }),
    [SYNC_PUBLIC_RECORDS_JOB]: syncPublicRecordsHandler({
      fetchTrials: (q) => fetchTrialUpdates(q),
      fetchRecalls: (q) => fetchRecalls(q),
      fetchTenements: (q) => fetchTenements(q),
      saveRaw: async (provider, requestKey, url, body) => {
        await store.save({ provider, requestKey, request: url, contentType: "application/json", body, licence: "public", retrievedAt: new Date() });
      },
      listings: async () => (await securityMasterRepository(db).listActive()).map((s) => ({ id: s.id, exchangeCode: s.exchangeCode, ticker: s.ticker, name: s.name })),
      record: (source, items) => sharedEventsRepository(db).record(source, items),
      users: () => allUserIds(db),
      followed: (userId) => followedSecurityIds(db, userId),
      ideasFor: (userId) => ideasRepository(db, userId),
    }),
    [SYNC_MACRO_RELEASES_JOB]: syncMacroReleasesHandler({
      fetchCashRate: () => fetchRbaCashRate({ store }),
      fetchAbs: (series) => fetchAbsSeries({ store }, series),
      fetchRbaCopy: (series) => fetchRbaCopy({ store }, series),
      events: sharedEventsRepository(db),
    }),
    [CHECK_DATA_QUALITY_JOB]: checkDataQualityHandler({
      quality: dataQualityRepository(db),
      prices: pricesRepository(db),
      actions: corporateActionsRepository(db),
      statements: financialStatementsRepository(db),
    }),
    [SCAN_SIGNALS_JOB]: scanSignalsHandler({
      users: () => usersWithValuations(db),
      valuationsFor: (userId) => valuationsRepository(db, userId),
      ideasFor: (userId) => ideasRepository(db, userId),
      scoresFor: (userId) => scoreRunsRepository(db, userId),
      eventsFor: (userId) => eventsRepository(db, userId),
      prices: pricesRepository(db),
      usAccountsFor: async (userId) => {
        const statements = financialStatementsRepository(db);
        const followed = await statements.syncTargets(SEC_PROVIDER_ID, SEC_EXCHANGES, { userId, includeIdeas: true });
        return statements.listForSecurities(followed.map((t) => t.securityId), { provider: SEC_PROVIDER_ID });
      },
    }),
    [EVALUATE_THESES_JOB]: evaluateThesesHandler({
      targets: () => thesisEvaluationTargets(db),
      checksFor: (userId) => thesisChecksRepository(db, userId),
      statements: financialStatementsRepository(db),
      prices: pricesRepository(db),
      events: sharedEventsRepository(db),
      credibilityFor: (userId) => credibilityRepository(db, userId),
    }),
    [REFRESH_SCORES_JOB]: refreshScoresHandler({ users: () => allUserIds(db), refresh: (userId, day) => refreshScores(db, userId, day) }),
    [RECORD_PICKS_JOB]: recordPicksHandler({ users: () => allUserIds(db), record: (userId, day) => recordWeeklyPicks(db, userId, day) }),
    [RECORD_SIGNAL_OUTLOOKS_JOB]: recordSignalOutlooksHandler({ users: () => allUserIds(db), record: (userId, day) => recordSignalOutlooks(db, userId, day) }),
    [RESOLVE_PREDICTIONS_JOB]: resolvePredictionsHandler({
      users: () => usersWithValuations(db),
      predictionsFor: (userId) => predictionsRepository(db, userId),
      prices: pricesRepository(db),
      actions: corporateActionsRepository(db),
      reportedFor: (userId, securityId) => outcomesRepository(db, userId).current(securityId),
      recordResults: (userId) => recordForecastResults(db, userId),
    }),
    [CONVERT_INBOX_EMAILS_JOB]: convertInboxEmailsHandler({
      users: () => usersWithPendingEmails(db),
      inboxFor: (userId) => inboxEmailsRepository(db, userId),
      eventsFor: (userId) => eventsRepository(db, userId),
    }),
    [RUN_DUE_AUTOMATIONS_JOB]: runDueAutomationsHandler({
      enabledAutomations: () => automationSchedulerRepository(db).enabledAutomations(),
      depsFor: (userId) => automationRunDeps(db, userId),
    }),
  };
}

/**
 * Jobs queued once a day. The scheduler is called every hour (GitHub Actions,
 * #243) and once a day by Vercel at 22:00 UTC (09:00 Sydney); the market data
 * jobs wait for 09:00 Sydney, when the RBA has published (about 4 pm the day
 * before) and both the ASX and the US have closed, so each run stores the
 * previous days' rates and closes. Hourly calls in between only work through
 * retries and any job queued by other means.
 */
const MARKETS_CLOSED = { timeZone: "Australia/Sydney", earliestHour: 9 } as const;

export const DAILY_JOBS: readonly DailyJob[] = [
  { type: SYNC_FX_JOB, ...MARKETS_CLOSED },
  // Every US filer's key figures from SEC frames (free), first Saturday of the month.
  { type: SYNC_UNIVERSE_JOB, ...MARKETS_CLOSED },
  // And once when Orion learns to read more figures, instead of the next morning. Change the text when that happens again.
  { type: SYNC_UNIVERSE_JOB, timeZone: "Australia/Sydney", onceFor: "newest quarter for the reading list of cheap companies (D-159)" },
  // Rough closes of every US company from SEC (D-156), before the search, which passes over companies looked at.
  { type: SYNC_ROUGH_PRICES_JOB, ...MARKETS_CLOSED },
  // Discovery (#203): pre-screen every US filer from those figures and open the best new names as ideas, same day.
  // Before prices and statements, so a company it finds has both the same morning.
  { type: RANK_UNIVERSE_JOB, ...MARKETS_CLOSED },
  // Closes up to the previous trading day (ASX and US have both closed by 09:00 Sydney).
  { type: SYNC_PRICES_JOB, ...MARKETS_CLOSED },
  // Dividends and splits: ASX shares on Sundays (EODHD free calls left over from prices), US shares every morning from Tiingo (D-197).
  { type: SYNC_CORPORATE_ACTIONS_JOB, ...MARKETS_CLOSED },
  // US annual statements from SEC EDGAR (free), read when a new 10-K is due.
  { type: SYNC_STATEMENTS_JOB, ...MARKETS_CLOSED },
  // And once more when Orion learns to read more lines or reads one better, so nobody works on the old figures until tomorrow.
  { type: SYNC_STATEMENTS_JOB, timeZone: "Australia/Sydney", onceFor: SEC_LINES_CHANGED_AT.toISOString() },
  // US filings as events (#199), after statements so new CIKs are known.
  { type: SYNC_SEC_FILINGS_JOB, ...MARKETS_CLOSED },
  // New US annual and quarterly reports against the same report a year earlier (D-056); reuses the filings responses.
  { type: COMPARE_FILING_WORDING_JOB, ...MARKETS_CLOSED },
  // Sectors for US securities that have none, from SEC industry codes (#187); reuses the filings responses.
  { type: SYNC_SEC_SECTORS_JOB, ...MARKETS_CLOSED },
  // Every ASX-listed share in the security master (#203, #257), from EODHD's symbol list, Saturdays (1 call).
  { type: SYNC_ASX_LISTINGS_JOB, ...MARKETS_CLOSED },
  // ASX short positions from ASIC's free daily report (#199), about three business days late.
  { type: SYNC_SHORT_POSITIONS_JOB, ...MARKETS_CLOSED },
  // Australian and US government contracts (free) of listed companies; one worth a tenth of yearly sales is a signal.
  { type: SYNC_GOVERNMENT_CONTRACTS_JOB, ...MARKETS_CLOSED },
  // ASX announcements from FinancialFilings (D-042), queued every hour from 09:00 Sydney;
  // the handler runs only in its planned hours (weekdays 09:00 to 17:00) to fit the free credits.
  { type: SYNC_ASX_ANNOUNCEMENTS_JOB, ...MARKETS_CLOSED, hourly: true },
  // Discovery, ASX (D-048): companies seen in director, substantial-holder or takeover announcements
  // get the pre-screen on FinancialFilings statements, on the 20th, at most two paid calls a month.
  { type: PRESCREEN_ASX_JOB, ...MARKETS_CLOSED },
  // ClinicalTrials.gov study stops, completions and results, and FDA Class I recalls, matched to listings (D-054).
  { type: SYNC_PUBLIC_RECORDS_JOB, ...MARKETS_CLOSED },
  // RBA cash rate changes and ABS headline releases (CPI, jobs, GDP, wages) as market-wide events (#199),
  // every hour from 09:00 Sydney so a release at 11:30 shows the same day; five free requests a run.
  { type: SYNC_MACRO_RELEASES_JOB, ...MARKETS_CLOSED, hourly: true },
  // ollie's CommSec alert and investor-relations emails (#250) become events, every hour.
  { type: CONVERT_INBOX_EMAILS_JOB, ...MARKETS_CLOSED, hourly: true },
  // Other companies' US filings that name a followed company (D-136): what customers, suppliers and rivals say.
  { type: FIND_FILING_MENTIONS_JOB, ...MARKETS_CLOSED },
  // Checks on the stored prices and statements, after the syncs above.
  { type: CHECK_DATA_QUALITY_JOB, ...MARKETS_CLOSED },
  // Raw provider bodies older than a year are gzip-compressed, 200 a day (#257); nothing is deleted.
  { type: COMPRESS_RAW_RESPONSES_JOB, ...MARKETS_CLOSED },
  // Thesis indicators (issue #191) against the statements and prices stored above.
  { type: EVALUATE_THESES_JOB, ...MARKETS_CLOSED },
  // Predictions ledger (#196): new predictions from valuations, then score the due ones on stored prices.
  { type: RESOLVE_PREDICTIONS_JOB, ...MARKETS_CLOSED },
  // Director and substantial-holder notices of followed ASX companies (D-058): at most 4 a day, 6 credits each, never into the reserve.
  { type: READ_ASX_NOTICES_JOB, ...MARKETS_CLOSED },
  // Quarterly cash flow reports (Appendix 4C and 5B) of followed ASX companies (D-191): at most 5 a day, 6 credits each, never into the reserve.
  { type: READ_ASX_CASH_JOB, ...MARKETS_CLOSED },
  // Opportunity scores at the latest close, valuation and quality score (D-073), before signals and picks read them.
  { type: REFRESH_SCORES_JOB, ...MARKETS_CLOSED },
  // Signals (#203): rules that open ideas, on the prices, valuations, scores and short positions stored above.
  { type: SCAN_SIGNALS_JOB, ...MARKETS_CLOSED },
  // What each new signal is expected to lead to, written before the result is known (D-054).
  { type: RECORD_SIGNAL_OUTLOOKS_JOB, ...MARKETS_CLOSED },
  // Orion's picks (D-052): record the week's picks once, after the day's prices, scores and signals.
  { type: RECORD_PICKS_JOB, ...MARKETS_CLOSED },
  // Several insiders buying at any listed US company (D-057), from SEC's index of the day before, which is out by the Sydney afternoon.
  { type: SCAN_INSIDER_BUYING_JOB, timeZone: "Australia/Sydney", earliestHour: 16 },
  // ollie's automations (C3), after the market data jobs queued above.
  { type: RUN_DUE_AUTOMATIONS_JOB, ...MARKETS_CLOSED },
];
