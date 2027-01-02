import { securityMasterRepository } from "@/core/db/repositories/securities";
import { universeRepository } from "@/core/db/repositories/universe";
import { addDays, daysBetween, type PlainDate } from "@/core/finance";
import { fetchSecReportHistory, ProviderError, type SecReportHistory } from "@/core/marketdata";
import { listingKey, type FirstLook } from "@/core/research/first-looks";
import { lookAgainDate } from "@/core/research/look-again-date";
import { orionTicker } from "@/core/research/universe";
import { DEFAULT_YEAR_END, expectedCompanyDates, isMiner, type CalendarEntry } from "./calendar";
import { loadCalendar } from "./load";

/**
 * Coming dates of companies Claude looked at (D-168), so what a passed-over
 * company waits for is dated by Orion and not by hand. Most are not followed,
 * so a US company's past reports are read from SEC there and then.
 */

type Database = Parameters<typeof loadCalendar>[0];

/** Far enough back for last year's report of every period still to come. */
const PAST_DAYS = 430;
/** SEC allows ten requests a second. */
const AT_ONCE = 6;
const BETWEEN_MS = 1_000;
/** An announced date replaces an expected one this close to it, as in the calendar. */
const SAME_DATE_DAYS = 31;
/** SEC's name for the exchange of a US share by Orion's code. */
const SEC_EXCHANGE: Readonly<Record<string, string>> = { NASDAQ: "Nasdaq", NYSE: "NYSE", OTC: "OTC" };

/** SEC's company number by listing as Orion writes it, "NASDAQ:MSFT". */
export function ciksByListing(companies: readonly { readonly cik: string; readonly ticker: string | null; readonly exchange: string | null }[]): Map<string, string> {
  const orion = new Map(Object.entries(SEC_EXCHANGE).map(([own, sec]) => [sec, own]));
  return new Map<string, string>(companies.flatMap((c) => (c.ticker && c.exchange && orion.has(c.exchange) ? [[`${orion.get(c.exchange)}:${orionTicker(c.ticker)}`, c.cik] as const] : [])));
}

export interface LookDates {
  readonly look: Pick<FirstLook, "exchangeCode" | "ticker"> & Partial<FirstLook>;
  /** Soonest first. */
  readonly dates: readonly CalendarEntry[];
  /** The day by which what the look waits for should be known, from its own words. */
  readonly waitsUntil: PlainDate | null;
  /** Results and reports out since the look, which then rests on old figures. */
  readonly reportedSince: readonly PlainDate[];
  /** Why there is no results date, when there is none. */
  readonly gap: string | null;
}

export interface LookDatesOptions {
  readonly secUserAgent: string | undefined;
  readonly fetchImpl?: typeof fetch;
  readonly wait?: (ms: number) => Promise<void>;
}

const RESULTS: ReadonlySet<string> = new Set(["results", "half_year_results", "annual_filing", "quarterly_filing"]);

/** Reads each company's history from SEC, a few a second; stops asking once SEC says to slow down. */
async function readHistories(ciks: readonly string[], since: PlainDate, options: LookDatesOptions): Promise<Map<string, SecReportHistory | string>> {
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const out = new Map<string, SecReportHistory | string>();
  const userAgent = options.secUserAgent;
  if (!userAgent) return new Map(ciks.map((c) => [c, "SEC could not be asked: its contact setting is missing."]));
  let refused = false;
  for (let i = 0; i < ciks.length; i += AT_ONCE) {
    if (i > 0 && !refused) await wait(BETWEEN_MS);
    await Promise.all(
      ciks.slice(i, i + AT_ONCE).map(async (cik) => {
        if (refused) return void out.set(cik, "SEC asked Orion to slow down. Try again in a few minutes.");
        try {
          out.set(cik, await fetchSecReportHistory({ userAgent, fetchImpl: options.fetchImpl }, cik, since));
        } catch (error) {
          if (!(error instanceof ProviderError)) throw error;
          if (error.kind === "rate_limited" || error.kind === "unauthorised") refused = true;
          out.set(cik, "SEC's filing list could not be read just now.");
        }
      }),
    );
  }
  return out;
}

export async function loadLookDates(db: Database, userId: string, today: PlainDate, to: PlainDate, looks: readonly LookDates["look"][], options: LookDatesOptions): Promise<LookDates[]> {
  const securitiesRepo = securityMasterRepository(db);
  const exchanges = [...new Set(looks.map((l) => l.exchangeCode))];
  const [universe, ...active] = await Promise.all([universeRepository(db).companies(), ...exchanges.map((e) => securitiesRepo.findActive(e, looks.filter((l) => l.exchangeCode === e).map((l) => l.ticker)))]);
  const ids = new Map<string, string>(active.flatMap((found, i) => [...found].map(([ticker, s]) => [`${exchanges[i]}:${ticker}`, s.id] as const)));
  const stored = Map.groupBy(ids.size > 0 ? await loadCalendar(db, userId, today, today, to, { securityIds: [...ids.values()] }) : [], (e) => e.securityId);

  const ciks = ciksByListing(universe);
  const cikOf = (l: LookDates["look"]) => ciks.get(`${l.exchangeCode}:${l.ticker}`);
  const histories = await readHistories([...new Set(looks.flatMap((l) => cikOf(l) ?? []))], addDays(today, -PAST_DAYS), options);

  return looks.map((look): LookDates => {
    const key = listingKey(look);
    const known = stored.get(ids.get(key) ?? "") ?? [];
    const cik = cikOf(look);
    const history = cik === undefined ? undefined : histories.get(cik);
    let dates = known;
    let gap: string | null = null;
    let reportedSince: PlainDate[] = [];
    if (typeof history === "object") {
      if (history.foreign) gap = "It files as a foreign company, and SEC sets those no quarterly dates. Look on its investor page.";
      else {
        const announced = known.filter((e) => !e.id.startsWith("expected:"));
        const expected = expectedCompanyDates({ securityId: key, ticker: look.ticker, market: "US", yearEnd: { ...(history.yearEnd ?? DEFAULT_YEAR_END.US), assumed: history.yearEnd === null }, quarterlyReporter: false, past: history.reports, pillars: [] }, today, to);
        dates = [...announced, ...expected.filter((e) => !announced.some((a) => RESULTS.has(a.kind) && Math.abs(daysBetween(a.eventDate, e.eventDate)) <= SAME_DATE_DAYS))];
      }
      reportedSince = [...new Set(history.reports.filter((r) => look.lookedOn && r.date > look.lookedOn).map((r) => r.date))].sort();
    } else if (history) gap = history;
    else if (look.exchangeCode === "ASX" && !ids.has(key)) {
      dates = expectedCompanyDates({ securityId: key, ticker: look.ticker, market: "ASX", yearEnd: { ...DEFAULT_YEAR_END.ASX, assumed: true }, quarterlyReporter: isMiner(look.companyName ?? "", null) ? "mining" : false, past: [], pillars: [] }, today, to);
    } else if (look.exchangeCode in SEC_EXCHANGE) gap = "SEC's company list has no company with this ticker on this exchange.";
    else if (look.exchangeCode !== "ASX") gap = "Orion has no source of results dates for this exchange. Look on the company's investor page.";
    dates = [...dates].sort((a, b) => a.eventDate.localeCompare(b.eventDate));
    if (dates.some((d) => RESULTS.has(d.kind))) gap = null;
    else gap ??= "No results are expected in this period.";
    return { look, dates, waitsUntil: look.lookAgainWhen && look.lookedOn ? lookAgainDate(look.lookAgainWhen, look.lookedOn) : null, reportedSince, gap };
  });
}
