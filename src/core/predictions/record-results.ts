import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { outcomesRepository } from "@/core/db/repositories/outcomes";
import { retrospectivesRepository, type VersionForecasts } from "@/core/db/repositories/retrospectives";
import type * as schema from "@/core/db/schema";
import { addDays, isBefore, normalisePeriod, type PlainDate } from "@/core/finance";
import { chooseProvider } from "@/core/statements/figures";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * A forecast year can have ended this long before the valuation, while its
 * results were still to come. A year that ended earlier carries a wrong label.
 */
const RESULTS_LAG_DAYS = 120;

/** The years forecast, each with the day of the first valuation that forecast it. */
export function forecastYears(versions: readonly Pick<VersionForecasts, "asOf" | "forecasts">[]): Map<string, PlainDate> {
  const years = new Map<string, PlainDate>();
  for (const v of versions) {
    for (const f of v.forecasts) {
      const year = normalisePeriod(f.fiscalPeriod);
      const first = years.get(year);
      if (!first || isBefore(v.asOf, first)) years.set(year, v.asOf);
    }
  }
  return years;
}

/**
 * Records, for every company with a valuation, what it has reported for the
 * years forecast, from the accounts Orion already holds (D-196). Nobody has to
 * ask for it, so no forecast goes unjudged. Gives how many figures were written.
 */
export async function recordForecastResults(db: Database, userId: string): Promise<number> {
  const forecasts = await retrospectivesRepository(db, userId).forecastsBySecurity();
  const statements = await financialStatementsRepository(db).listForSecurities([...forecasts.keys()], { periodLength: "annual" });
  let written = 0;
  for (const [securityId, versions] of forecasts) {
    const years = forecastYears(versions);
    const wanted = (s: { fiscalPeriod: string; periodEnd: PlainDate }) => {
      const first = years.get(normalisePeriod(s.fiscalPeriod));
      return first !== undefined && !isBefore(s.periodEnd, addDays(first, -RESULTS_LAG_DAYS));
    };
    const provider = chooseProvider((statements.get(securityId) ?? []).filter(wanted))[0]?.provider;
    if (provider) written += (await outcomesRepository(db, userId).recordFromStatements(securityId, provider, wanted)).length;
  }
  return written;
}
