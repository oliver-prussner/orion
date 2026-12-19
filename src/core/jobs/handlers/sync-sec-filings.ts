import type { EventCategory, EventKind, ProviderEvent, SharedEventsRepository } from "@/core/db/repositories/events";
import type { FinancialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { addDays, dateInTimeZone, type Materiality, type PlainDate } from "@/core/finance";
import { ProviderError, SEC_COMPANY_FACTS_KEY_PREFIX, SEC_PROVIDER_ID, type ProviderResult, type SecFiling } from "@/core/marketdata";
import type { JobHandler } from "../runner";
import { SEC_EXCHANGES } from "./sync-statements";

export const SYNC_SEC_FILINGS_JOB = "sync-sec-filings";
/** Filings older than this are not turned into events on a first read. */
export const FILINGS_LOOKBACK_DAYS = 30;
/** SEC allows 10 requests a second; a run stays far below that. */
export const FILINGS_CALLS_PER_RUN = 40;

const EIGHT_K_ITEMS: Record<string, { category: EventCategory; materiality: Materiality; label: string }> = {
  "1.01": { category: "other", materiality: "notable", label: "material agreement" },
  "2.01": { category: "takeover", materiality: "material", label: "acquisition or disposal completed" },
  "2.02": { category: "results", materiality: "material", label: "results of operations" },
  "2.05": { category: "other", materiality: "material", label: "restructuring costs" },
  "2.06": { category: "other", materiality: "material", label: "impairment" },
  "3.02": { category: "capital", materiality: "notable", label: "unregistered share sale" },
  "4.02": { category: "results", materiality: "material", label: "past financial statements no longer reliable" },
  "5.02": { category: "governance", materiality: "notable", label: "director or officer change" },
  "5.07": { category: "governance", materiality: "info", label: "shareholder vote results" },
  "7.01": { category: "other", materiality: "info", label: "Regulation FD disclosure" },
  "8.01": { category: "other", materiality: "info", label: "other events" },
};
const RANK: Record<Materiality, number> = { info: 0, notable: 1, material: 2 };

/**
 * How an SEC filing becomes an event: kind, category, materiality and title.
 * Null for routine forms that would only add noise (registration statements,
 * prospectus supplements, exhibits).
 */
export function filingEvent(f: SecFiling): Pick<ProviderEvent, "kind" | "category" | "materiality" | "title"> | null {
  const form = f.form.toUpperCase();
  const base = form.replace(/\/A$/, "");
  const amended = form !== base ? " (amended)" : "";
  const make = (kind: EventKind, category: EventCategory, materiality: Materiality, what: string) => ({ kind, category, materiality, title: `${f.form}: ${what}${amended}` });
  switch (base) {
    case "10-K":
    case "20-F":
    case "40-F":
      return make("filing", "results", "material", "annual report");
    case "10-Q":
      return make("filing", "results", "notable", "quarterly report");
    case "6-K":
      return make("filing", "other", "info", "report of a foreign issuer");
    case "8-K": {
      const known = f.items.map((i) => EIGHT_K_ITEMS[i]).filter((x): x is (typeof EIGHT_K_ITEMS)[string] => x !== undefined);
      if (known.length === 0) return make("filing", "other", "info", "current report");
      const top = known.reduce((a, b) => (RANK[b.materiality] > RANK[a.materiality] ? b : a));
      return make("filing", top.category, top.materiality, known.map((k) => k.label).join("; "));
    }
    case "4":
      return make("insider_trade", "ownership", "notable", "insider trade by a director, officer or 10% holder");
    case "SC 13D":
      return make("filing", "ownership", "notable", "activist or control stake of 5% or more");
    case "SC 13G":
      return make("filing", "ownership", "info", "passive stake of 5% or more");
    case "SC TO-T":
    case "SC 14D9":
    case "DEFM14A":
      return make("filing", "takeover", "material", "takeover or merger document");
    case "DEF 14A":
      return make("filing", "governance", "info", "proxy statement for the annual meeting");
    default:
      return null;
  }
}

export function filingsToEvents(securityId: string, filings: readonly SecFiling[]): ProviderEvent[] {
  return filings.flatMap((f) => {
    const e = filingEvent(f);
    if (!e) return [];
    return [
      {
        ...e,
        externalId: f.accessionNumber,
        occurredOn: f.filingDate,
        publishedAt: f.acceptedAt,
        url: f.url,
        details: { form: f.form, items: f.items, reportDate: f.reportDate, description: f.description },
        securityIds: [securityId],
      },
    ];
  });
}

type Outcome = { status: "stored"; filings: number; added: number } | { status: "failed"; reason: string };

/**
 * Daily job (issue #199): recent SEC filings of every US security in use become
 * shared events. Uses the CIK the statements job stored (`sec-edgar`
 * identifier); securities without one wait for that job. Filings are stored
 * once per accession number, so a repeat run adds nothing.
 */
export function syncSecFilingsHandler(deps: {
  fetchFilings: (cik: string, since: PlainDate) => Promise<ProviderResult<SecFiling[]>>;
  statements: Pick<FinancialStatementsRepository, "syncTargets">;
  events: Pick<SharedEventsRepository, "record">;
  callsPerRun?: number;
  now?: () => Date;
}): JobHandler {
  return async (ctx) => {
    const now = deps.now?.() ?? new Date();
    const since = addDays(dateInTimeZone(now, "UTC"), -FILINGS_LOOKBACK_DAYS);
    const targets = (await deps.statements.syncTargets(SEC_PROVIDER_ID, SEC_EXCHANGES, { rawRequestKeyPrefix: SEC_COMPANY_FACTS_KEY_PREFIX })).filter((t) => t.symbol);
    const budget = deps.callsPerRun ?? FILINGS_CALLS_PER_RUN;
    const results: Record<string, Outcome> = {};
    let limited = false;
    for (const t of targets.slice(0, budget)) {
      if (limited) break;
      const key = `${t.exchangeCode}:${t.ticker}`;
      results[key] = await ctx.step(t.securityId, async (): Promise<Outcome> => {
        try {
          const result = await deps.fetchFilings(t.symbol!, since);
          const added = await deps.events.record(SEC_PROVIDER_ID, filingsToEvents(t.securityId, result.data));
          return { status: "stored", filings: result.data.length, added };
        } catch (error) {
          if (!(error instanceof ProviderError)) throw error;
          return { status: "failed", reason: error.kind };
        }
      });
      const r = results[key];
      if (r?.status === "failed" && r.reason === "rate_limited") limited = true;
    }
    return { securities: targets.length, checked: Object.keys(results).length, rateLimited: limited, results };
  };
}
