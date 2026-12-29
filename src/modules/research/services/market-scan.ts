import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { universeRepository, type UniverseCompany } from "@/core/db/repositories/universe";
import type * as schema from "@/core/db/schema";
import { RATIO_DEFINITIONS, type PlainDate, type RatioDefinition } from "@/core/finance";
import { runScreen, type ScreenCriterion, type ScreenResult, type ScreenRow, type ScreenValue } from "@/core/research/discovery";
import { universeListing } from "@/core/research/universe-listing";
import { interestRead, latestCompleteYear, MARKET_SCAN_FIELDS, universeCompanyFigures, universeStoredPeriods, type UniverseFigure } from "@/core/research/universe";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export const MARKET_SCAN_DEFINITIONS: readonly RatioDefinition[] = MARKET_SCAN_FIELDS.map((code) => RATIO_DEFINITIONS.find((d) => d.code === code)!);
const FIELD_CODES: ReadonlySet<string> = new Set(MARKET_SCAN_FIELDS);

export interface MarketScanRow {
  readonly company: UniverseCompany;
  readonly result: ScreenResult;
  /** Balances left out of this company's ratios, with why. */
  readonly skippedBalances: readonly string[];
}

export interface MarketScan {
  /** The calendar year screened, with the year before for growth and averages. */
  readonly year: number;
  readonly lastRefreshed: Date | null;
  readonly companyCount: number;
  /** Filers left out because they do not trade on NASDAQ or NYSE (loan trusts, private filers, OTC); null while no ticker is stored, when none can be told apart. */
  readonly unlistedCount: number | null;
  /** Passing every criterion first, then by criteria passed. */
  readonly rows: readonly MarketScanRow[];
}

const none = (reason: string): ScreenValue => ({ value: null, reason });

/** Groups figures by company. */
function byCompany(figures: readonly UniverseFigure[]): Map<string, UniverseFigure[]> {
  const map = new Map<string, UniverseFigure[]>();
  for (const f of figures) {
    const list = map.get(f.cik);
    if (list) list.push(f);
    else map.set(f.cik, [f]);
  }
  return map;
}

/**
 * Screens every NASDAQ or NYSE company among the US filers in the universe (issue #203, recommendations step 1):
 * Orion's ratio library over SEC frames figures for the latest complete year,
 * with the criteria and every value shown, as on the Discover page.
 */
export async function loadMarketScan(db: Database, today: PlainDate, criteria: readonly ScreenCriterion[]): Promise<MarketScan> {
  const repo = universeRepository(db);
  const year = latestCompleteYear(today);
  const years = [year - 1, year];
  const periods = universeStoredPeriods(Math.max(...years));
  const [figures, companies, lastRefreshed] = await Promise.all([repo.figures(periods), repo.companies(), repo.lastRetrievedAt()]);
  const grouped = byCompany(figures);
  const names = new Map(companies.map((c) => [c.cik, c]));
  // SEC filers include loan and securitisation trusts nobody can buy on an exchange.
  let unlistedCount: number | null = null;
  if (companies.some((c) => universeListing(c) !== null)) {
    unlistedCount = 0;
    for (const cik of [...grouped.keys()]) {
      const company = names.get(cik);
      if (company && universeListing(company) !== null) continue;
      grouped.delete(cik);
      unlistedCount += 1;
    }
  }
  if (criteria.length === 0) return { year, lastRefreshed, companyCount: grouped.size, unlistedCount, rows: [] };

  const skipped = new Map<string, readonly string[]>();
  const interestKnown = interestRead(figures, year);
  const rows: ScreenRow[] = [];
  for (const [cik, list] of grouped) {
    const figuresOf = universeCompanyFigures(cik, list, years, { interestKnown });
    skipped.set(cik, figuresOf.skippedBalances);
    const values = new Map<string, ScreenValue>();
    const latest = figuresOf.periods.at(-1);
    for (const r of figuresOf.ratios) {
      if (r.fiscalPeriodEnd !== latest?.periodEnd || !FIELD_CODES.has(r.metric)) continue;
      values.set(r.metric, r.value === null ? none(r.reason ?? "Not available") : { value: r.value, note: `year to ${r.fiscalPeriodEnd}` });
    }
    for (const code of MARKET_SCAN_FIELDS) if (!values.has(code)) values.set(code, none(latest ? "Not reported" : `No figures for ${year}`));
    rows.push({ securityId: cik, values });
  }
  const results = runScreen(rows, criteria, FIELD_CODES);
  return {
    year,
    lastRefreshed,
    companyCount: grouped.size,
    unlistedCount,
    rows: results.map((result) => ({
      company: names.get(result.securityId) ?? { cik: result.securityId, name: `CIK ${result.securityId}`, ticker: null, exchange: null },
      result,
      skippedBalances: skipped.get(result.securityId) ?? [],
    })),
  };
}
