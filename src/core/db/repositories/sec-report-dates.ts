import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { plainDate, type PlainDate } from "@/core/finance";
import type * as schema from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface SecReportDate {
  readonly securityId: string;
  /** "earnings": an 8-K under item 2.02, results of operations. */
  readonly kind: "earnings" | "annual_filing" | "quarterly_filing";
  readonly date: PlainDate;
  /** The period the filing covers (the event's date for an 8-K). */
  readonly reportDate: PlainDate | null;
}

/**
 * When US companies told the market their results and filed their reports,
 * from the newest filing list SEC sent for each (kept as received). Read in
 * the database, so a page never loads whole lists of a thousand filings.
 * Reference data: the same for every user.
 */
export async function secReportDates(db: Database, securityIds: readonly string[], since: PlainDate): Promise<SecReportDate[]> {
  if (securityIds.length === 0) return [];
  const ids = sql.join(
    securityIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const result = await db.execute(sql`
    select l.security_id, f.form, f.filed, f.reported
    from (
      select i.security_id, newest.body::jsonb #> '{filings,recent}' as recent
      from security_identifiers i
      cross join lateral (
        -- Only the newest list is unpacked: a day with a new filing adds another whole copy.
        select r.body from provider_responses r
        where r.provider = i.provider and r.request_key = 'submissions/' || lpad(i.symbol, 10, '0') and r.body is not null
        order by r.retrieved_at desc limit 1
      ) newest
      where i.provider = 'sec-edgar' and i.valid_to is null and i.security_id in (${ids})
      offset 0
    ) l
    cross join lateral (
      select l.recent -> 'form' ->> n as form, l.recent -> 'filingDate' ->> n as filed, l.recent -> 'reportDate' ->> n as reported, l.recent -> 'items' ->> n as items
      from generate_series(0, jsonb_array_length(l.recent -> 'form') - 1) n
    ) f
    where f.filed >= ${since} and (f.form in ('10-K', '10-Q') or (f.form = '8-K' and '2.02' = any(string_to_array(replace(f.items, ' ', ''), ','))))
    order by l.security_id, f.filed`);
  const rows = (Array.isArray(result) ? result : (result as unknown as { rows: unknown[] }).rows) as { security_id: string; form: string; filed: string; reported: string | null }[];
  return rows.map((r) => ({
    securityId: r.security_id,
    kind: r.form === "10-K" ? "annual_filing" : r.form === "10-Q" ? "quarterly_filing" : "earnings",
    date: plainDate(r.filed),
    reportDate: r.reported ? plainDate(r.reported) : null,
  }));
}
