import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { eventsRepository } from "@/core/db/repositories/events";
import type * as schema from "@/core/db/schema";
import { addDays, type PlainDate } from "@/core/finance";
import { filingRedFlag, FILING_FLAG_LABELS, type FilingFlag } from "@/core/automations/filing-flags";
import { TRUST_WINDOW_DAYS } from "./filing-trust";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

const ACCOUNTS_FLAGS: ReadonlySet<FilingFlag> = new Set(["late_report", "restatement", "auditor_change"]);

export interface TrustEvent {
  readonly what: string;
  readonly title: string;
  readonly on: PlainDate;
  readonly url: string | null;
}

/** Stored notices of the past year that a company's accounts were late, withdrawn or changed auditor (SEC and ASX), newest first. */
export async function loadTrustEvents(db: Database, userId: string, securityId: string, today: PlainDate): Promise<TrustEvent[]> {
  const events = await eventsRepository(db, userId).between(addDays(today, -TRUST_WINDOW_DAYS), today, [securityId]);
  return events.flatMap((e) => {
    const flag = filingRedFlag(e);
    return flag && ACCOUNTS_FLAGS.has(flag) ? [{ what: FILING_FLAG_LABELS[flag], title: e.title, on: e.occurredOn, url: e.url }] : [];
  });
}
