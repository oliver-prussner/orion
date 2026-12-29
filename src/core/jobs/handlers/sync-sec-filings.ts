import type { EventCategory, EventKind, ProviderEvent, SharedEventsRepository } from "@/core/db/repositories/events";
import type { FinancialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { addDays, dateInTimeZone, type Materiality, type PlainDate } from "@/core/finance";
import { ProviderError, SEC_COMPANY_FACTS_KEY_PREFIX, SEC_PROVIDER_ID, type Form4Summary, type Schedule13d, type InsiderRole, type ProviderResult, type SecFiling } from "@/core/marketdata";
import { TRUST_WINDOW_DAYS, trustNotice } from "@/core/research/filing-trust";
import type { JobHandler } from "../runner";
import { SEC_EXCHANGES } from "./sync-statements";

export const SYNC_SEC_FILINGS_JOB = "sync-sec-filings";
/**
 * Filings older than this are not turned into events on a first read, except
 * late reports, withdrawn figures and auditor changes, which matter for a year
 * (TRUST_WINDOW_DAYS, D-128): whoever researches a new company must see them.
 */
export const FILINGS_LOOKBACK_DAYS = 30;
/** SEC allows 10 requests a second; a run stays far below that. */
export const FILINGS_CALLS_PER_RUN = 80;
/** Form 4 documents read from SEC per run (stored copies don't count). */
export const FORM4_CALLS_PER_RUN = 40;
/** An on-market sale this large (US dollars), not under a 10b5-1 plan, is notable. */
export const NOTABLE_INSIDER_SALE_USD = "1000000";

const EIGHT_K_ITEMS: Record<string, { category: EventCategory; materiality: Materiality; label: string }> = {
  "1.01": { category: "other", materiality: "notable", label: "material agreement" },
  "2.01": { category: "takeover", materiality: "material", label: "acquisition or disposal completed" },
  "2.02": { category: "results", materiality: "material", label: "results of operations" },
  "2.05": { category: "other", materiality: "material", label: "restructuring costs" },
  "2.06": { category: "other", materiality: "material", label: "impairment" },
  "3.02": { category: "capital", materiality: "notable", label: "unregistered share sale" },
  "4.01": { category: "governance", materiality: "material", label: "change of auditor" },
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
    case "NT 10-K":
    case "NT 10-Q":
    case "NT 20-F":
      return make("filing", "results", "material", `late filing notice: the ${base.slice(3)} will be late`);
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
    // SEC renamed these forms from "SC" to "SCHEDULE".
    case "SC 13D":
    case "SCHEDULE 13D":
      return make("filing", "ownership", "notable", "activist or control stake of 5% or more");
    case "SC 13G":
    case "SCHEDULE 13G":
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

const ROLE_TEXT: Record<InsiderRole, string> = { director: "director", officer: "officer", ten_percent_owner: "10% holder", other: "insider" };
/** Whole number with thousands separators, formatted from the decimal's text (no float rounding). */
const whole = (d: { toFixed: (n: number) => string }) => d.toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/**
 * The title, materiality and details of a Form 4 once its XML has been read:
 * what the insider bought or sold on market. Purchases are notable (insiders
 * buy for one reason); sales are notable only when large and not under a plan
 * set up in advance; grants, exercises and tax withholding are for the record.
 */
export function insiderTradeEvent(f: SecFiling, s: Form4Summary): Pick<ProviderEvent, "materiality" | "title" | "details"> {
  const who = s.officerTitle ?? (s.roles.length > 0 ? s.roles.map((r) => ROLE_TEXT[r]).join(", ") : "insider");
  const parts: string[] = [];
  if (s.bought.shares.gt(0)) parts.push(`bought ${whole(s.bought.shares)} shares${s.bought.value.gt(0) ? ` for about US$${whole(s.bought.value)}` : ""}`);
  if (s.sold.shares.gt(0)) parts.push(`sold ${whole(s.sold.shares)} shares${s.sold.value.gt(0) ? ` for about US$${whole(s.sold.value)}` : ""}${s.underPlan ? " under a 10b5-1 plan" : ""}`);
  if (parts.length === 0) parts.push("grant, option exercise or tax withholding only");
  const materiality = s.bought.shares.gt(0) ? "notable" : s.sold.value.gte(NOTABLE_INSIDER_SALE_USD) && !s.underPlan ? "notable" : "info";
  return {
    materiality,
    title: `${f.form}: ${s.owner} (${who}) ${parts.join("; ")}`,
    details: {
      form: f.form,
      reportDate: f.reportDate,
      insider: {
        owner: s.owner,
        roles: s.roles,
        officerTitle: s.officerTitle,
        currency: "USD",
        boughtShares: s.bought.shares.toString(),
        boughtValue: s.bought.value.toFixed(2),
        soldShares: s.sold.shares.toString(),
        soldValue: s.sold.value.toFixed(2),
        otherTransactions: s.otherTransactions,
        underPlan: s.underPlan,
      },
    },
  };
}

const isFirst13d = (form: string) => form === "SC 13D" || form === "SCHEDULE 13D";

/**
 * The title, materiality and details of a first Schedule 13D once read. SEC
 * lists it under the company and under the holder, so for a listed holder it
 * is about a stake in another company: kept for the record, never a signal.
 */
export function stakeEvent(f: SecFiling, s: Schedule13d, cik: string): Pick<ProviderEvent, "materiality" | "title" | "details"> {
  const own = s.issuerCik === String(Number(cik));
  return {
    materiality: own ? "notable" : "info",
    title: `${f.form}: ${s.holder} holds ${s.percent}%${own ? " and may seek a say in the company" : ` of ${s.issuerName}`}`,
    details: { form: f.form, reportDate: f.reportDate, stake: { holder: s.holder, percent: s.percent, ofThisCompany: own } },
  };
}

/** `form4s` and `stakes` hold the Form 4s and first 13Ds read so far, by accession number; the rest stay generic events. */
export function filingsToEvents(
  securityId: string,
  filings: readonly SecFiling[],
  form4s: ReadonlyMap<string, Form4Summary> = new Map(),
  stakes: { readonly cik: string; readonly read: ReadonlyMap<string, Schedule13d> } = { cik: "0", read: new Map() },
): ProviderEvent[] {
  return filings.flatMap((f) => {
    const e = filingEvent(f);
    if (!e) return [];
    const summary = e.kind === "insider_trade" ? form4s.get(f.accessionNumber) : undefined;
    const stake = stakes.read.get(f.accessionNumber);
    return [
      {
        ...e,
        externalId: f.accessionNumber,
        occurredOn: f.filingDate,
        publishedAt: f.acceptedAt,
        url: f.url,
        details: { form: f.form, items: f.items, reportDate: f.reportDate, description: f.description },
        securityIds: [securityId],
        ...(summary ? insiderTradeEvent(f, summary) : {}),
        ...(stake ? stakeEvent(f, stake, stakes.cik) : {}),
      },
    ];
  });
}

type Outcome = { status: "stored"; filings: number; added: number; form4sWaiting?: number } | { status: "failed"; reason: string };

/**
 * Daily job (issue #199): recent SEC filings of every US security in use, and of
 * the companies Orion found (D-128), become shared events. Uses the CIK the statements job stored (`sec-edgar`
 * identifier); securities without one wait for that job. Filings are stored
 * once per accession number, so a repeat run adds nothing.
 */
export function syncSecFilingsHandler(deps: {
  fetchFilings: (cik: string, since: PlainDate) => Promise<ProviderResult<SecFiling[]>>;
  /** Reads one Form 4's XML; `fromCache` when the stored copy was used. */
  fetchForm4?: (accessionNumber: string, url: string) => Promise<{ data: Form4Summary; fromCache: boolean }>;
  form4CallsPerRun?: number;
  /** Reads a first Schedule 13D's XML. */
  fetchSchedule13d?: (accessionNumber: string, url: string) => Promise<{ data: Schedule13d }>;
  statements: Pick<FinancialStatementsRepository, "syncTargets">;
  events: Pick<SharedEventsRepository, "record">;
  callsPerRun?: number;
  now?: () => Date;
}): JobHandler {
  return async (ctx) => {
    const now = deps.now?.() ?? new Date();
    const today = dateInTimeZone(now, "UTC");
    const since = addDays(today, -FILINGS_LOOKBACK_DAYS);
    const trustSince = addDays(today, -TRUST_WINDOW_DAYS);
    // Companies Orion found come after the followed ones, so they never use up their calls.
    const listed = async (includeIdeas: boolean) => (await deps.statements.syncTargets(SEC_PROVIDER_ID, SEC_EXCHANGES, { rawRequestKeyPrefix: SEC_COMPANY_FACTS_KEY_PREFIX, includeIdeas })).filter((t) => t.symbol);
    const followed = await listed(false);
    const known = new Set(followed.map((t) => t.securityId));
    const targets = [...followed, ...(await listed(true)).filter((t) => !known.has(t.securityId))];
    const budget = deps.callsPerRun ?? FILINGS_CALLS_PER_RUN;
    const results: Record<string, Outcome> = {};
    let limited = false;
    let form4Calls = 0;
    const form4Budget = deps.form4CallsPerRun ?? FORM4_CALLS_PER_RUN;
    /**
     * Reads the Form 4s among `filings`. A Form 4 that couldn't be read for a
     * passing reason (budget, network, rate limit) waits for the next run so
     * its event carries what was traded; one that isn't a readable Form 4 is
     * recorded as a plain insider trade event.
     */
    const readForm4s = async (filings: readonly SecFiling[]) => {
      const form4s = new Map<string, Form4Summary>();
      const waiting = new Set<string>();
      if (!deps.fetchForm4) return { form4s, waiting };
      for (const f of filings) {
        if (filingEvent(f)?.kind !== "insider_trade") continue;
        if (form4Calls >= form4Budget) {
          waiting.add(f.accessionNumber);
          continue;
        }
        try {
          const r = await deps.fetchForm4(f.accessionNumber, f.url);
          if (!r.fromCache) form4Calls++;
          form4s.set(f.accessionNumber, r.data);
        } catch (error) {
          if (!(error instanceof ProviderError)) throw error;
          form4Calls++;
          if (error.kind !== "invalid_response" && error.kind !== "unsupported") waiting.add(f.accessionNumber);
        }
      }
      return { form4s, waiting };
    };
    /** Reads the first 13Ds, a few a year per company; one that fails for a passing reason waits for the next run. */
    const readStakes = async (filings: readonly SecFiling[]) => {
      const read = new Map<string, Schedule13d>();
      const waiting = new Set<string>();
      for (const f of deps.fetchSchedule13d ? filings.filter((x) => isFirst13d(x.form)) : []) {
        try {
          read.set(f.accessionNumber, (await deps.fetchSchedule13d!(f.accessionNumber, f.url)).data);
        } catch (error) {
          if (!(error instanceof ProviderError)) throw error;
          if (error.kind !== "invalid_response" && error.kind !== "unsupported") waiting.add(f.accessionNumber);
        }
      }
      return { read, waiting };
    };
    for (const t of targets.slice(0, budget)) {
      if (limited) break;
      const key = `${t.exchangeCode}:${t.ticker}`;
      results[key] = await ctx.step(t.securityId, async (): Promise<Outcome> => {
        try {
          const filings = (await deps.fetchFilings(t.symbol!, trustSince)).data.filter((f) => f.filingDate >= since || trustNotice(f) !== null);
          const { form4s, waiting } = await readForm4s(filings);
          const stakes = await readStakes(filings);
          const ready = filings.filter((f) => !waiting.has(f.accessionNumber) && !stakes.waiting.has(f.accessionNumber));
          const added = await deps.events.record(SEC_PROVIDER_ID, filingsToEvents(t.securityId, ready, form4s, { cik: t.symbol!, read: stakes.read }));
          return { status: "stored", filings: filings.length, added, ...(waiting.size > 0 ? { form4sWaiting: waiting.size } : {}) };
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
