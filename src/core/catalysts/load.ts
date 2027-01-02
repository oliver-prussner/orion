import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { followedSecurities } from "@/core/briefing/load";
import { cashFlowReportsRepository } from "@/core/db/repositories/cash-flows";
import { catalystsRepository } from "@/core/db/repositories/catalysts";
import { corporateActionsRepository } from "@/core/db/repositories/corporate-actions";
import { eventsRepository } from "@/core/db/repositories/events";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { journalRepository } from "@/core/db/repositories/journal";
import { researchRepository } from "@/core/db/repositories/research";
import { secReportDates } from "@/core/db/repositories/sec-report-dates";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import type * as schema from "@/core/db/schema";
import { addDays, dateParts, plainDate, type PlainDate } from "@/core/finance";
import { AnalystFieldsSchema } from "@/core/research/analyst-fields";
import { readPillars, type ThesisPillar } from "@/core/theses/structure";
import { buildCalendar, DEFAULT_YEAR_END, isMiner, isQuarterlyForm, pastReportOf, type CalendarEntry, type CompanyInput, type Market, type PastReport } from "./calendar";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** How far back stored events are read to date this year's reports from last year's. */
const PAST_DAYS = 430;
const US_EXCHANGES: ReadonlySet<string> = new Set(["NYSE", "NASDAQ"]);

const marketOf = (exchangeCode: string): Market => (exchangeCode === "ASX" ? "ASX" : US_EXCHANGES.has(exchangeCode) ? "US" : "other");

function pillarsOf(value: unknown): ThesisPillar[] {
  try {
    return readPillars(value);
  } catch {
    return [];
  }
}

export interface CalendarOptions {
  /** Only these companies (and their typed-in dates). Default: everything ollie holds or watches, plus typed-in dates. */
  readonly securityIds?: readonly string[];
  /** Include RBA decisions and index rebalances. Default: when no securities are named. */
  readonly market?: boolean;
}

/** The catalyst calendar from stored data (issue #115), soonest first. Read only. */
export async function loadCalendar(db: Database, userId: string, today: PlainDate, from: PlainDate, to: PlainDate, options: CalendarOptions = {}): Promise<CalendarEntry[]> {
  const securityIds = options.securityIds;
  // Typed-in dates count even for a company ollie no longer follows.
  const manual = await catalystsRepository(db, userId).between(from, to, securityIds);
  const ids = securityIds ? [...securityIds] : [...new Set([...(await followedSecurities(db, userId, today)).map((s) => s.id), ...manual.map((m) => m.securityId)])];
  const [listings, events, yearEnds, quarterly, theses, actions, accepted, usReports, sectors] = await Promise.all([
    securityMasterRepository(db).findByIdsWithExchange(ids),
    ids.length > 0 ? eventsRepository(db, userId).between(addDays(from, -PAST_DAYS), today, ids) : Promise.resolve([]),
    financialStatementsRepository(db).latestAnnualPeriodEnds(ids),
    cashFlowReportsRepository(db, userId).securitiesWithReports(ids),
    ids.length > 0 ? journalRepository(db, userId).currentTheses(ids) : Promise.resolve(new Map()),
    corporateActionsRepository(db).listForSecurities(ids),
    researchRepository(db, userId).latestAnalystFields(ids),
    secReportDates(db, ids, addDays(from, -PAST_DAYS)),
    sectorsRepository(db, userId).forSecurities(ids),
  ]);

  const past = new Map<string, PastReport[]>();
  const tenK = new Map<string, PlainDate>();
  const reportsQuarterly = new Set<string>();
  for (const e of events) {
    const kind = pastReportOf(e);
    if (!kind) continue;
    for (const s of e.securities) {
      if (!ids.includes(s.id)) continue;
      past.set(s.id, [...(past.get(s.id) ?? []), { kind, date: e.occurredOn }]);
      if (isQuarterlyForm(e.title)) reportsQuarterly.add(s.id);
      const reportDate = typeof e.details.reportDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(e.details.reportDate) ? (e.details.reportDate as PlainDate) : null;
      if (kind === "annual_filing" && reportDate && (!tenK.has(s.id) || reportDate > tenK.get(s.id)!)) tenK.set(s.id, reportDate);
    }
  }

  // SEC's stored filing list reaches back further than the events, which start when Orion first read the company.
  for (const r of usReports) {
    const own = past.get(r.securityId) ?? [];
    if (!own.some((o) => o.kind === r.kind && o.date === r.date)) past.set(r.securityId, [...own, { kind: r.kind, date: r.date }]);
    if (r.kind === "annual_filing" && r.reportDate && (!tenK.has(r.securityId) || r.reportDate > tenK.get(r.securityId)!)) tenK.set(r.securityId, r.reportDate);
  }

  const companies: CompanyInput[] = [];
  for (const id of ids) {
    const listing = listings.get(id);
    if (!listing) continue;
    const market = marketOf(listing.exchangeCode);
    const known = tenK.get(id) ?? yearEnds.get(id);
    const yearEnd = known ? { ...dateParts(known), assumed: false } : { ...DEFAULT_YEAR_END[market], assumed: true };
    const own = past.get(id) ?? [];
    companies.push({
      securityId: id,
      ticker: listing.ticker,
      market,
      yearEnd: { month: yearEnd.month, day: yearEnd.day, assumed: yearEnd.assumed },
      quarterlyReporter: market === "ASX" && (listing.type === "stock" && isMiner(listing.name, sectors.get(id)) ? "mining" : quarterly.has(id) || reportsQuarterly.has(id)),
      past: own,
      pillars: pillarsOf(theses.get(id)?.pillars),
    });
  }

  const tickers = new Map([...listings].map(([id, l]) => [id, l.ticker]));
  const dividends = actions.flatMap((a) => (a.type === "dividend" ? [{ securityId: a.securityId, ticker: tickers.get(a.securityId) ?? "", exDate: a.exDate, payDate: a.payDate, provider: a.provider }] : []));

  const research = [...accepted].flatMap(([securityId, v]) => {
    const fields = AnalystFieldsSchema.safeParse(v.analyst);
    if (!fields.success) return [];
    return fields.data.catalysts.map((c) => ({ securityId, ticker: tickers.get(securityId) ?? "", date: plainDate(c.date), confirmed: c.certainty === "confirmed", description: c.description, whatToWatch: c.whatToWatch, asOf: plainDate(v.asOf) }));
  });

  return buildCalendar({
    research,
    from,
    to,
    companies,
    dividends,
    manual: manual.map((m) => ({ id: m.id, securityId: m.securityId, ticker: m.ticker, kind: m.kind, eventDate: m.eventDate, confirmed: m.confirmed, title: m.title, sourceDescription: m.sourceDescription, sourceUrl: m.sourceUrl })),
    market: options.market ?? securityIds === undefined,
  });
}
