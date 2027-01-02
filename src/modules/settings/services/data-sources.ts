import type { PlainDate } from "@/core/finance";
import { closesMissed, STALE_AFTER_CLOSES } from "@/core/marketdata/market-days";

/** A data provider Orion knows about, described for the Settings screen. */
export interface ProviderInfo {
  id: string;
  name: string;
  provides: string;
  /** Plain-language state of the provider in Orion. */
  state: string;
  decision: string;
}

/**
 * The providers Orion uses or is evaluating (ARCHITECTURE §6, D-021). Rows
 * stored by a provider not listed here still show, under their stored id.
 */
export const KNOWN_PROVIDERS: readonly ProviderInfo[] = [
  {
    id: "rba",
    name: "Reserve Bank of Australia",
    provides: "Daily AUD exchange rates",
    state: "In use: the nightly FX sync stores rates each morning",
    decision: "D-021",
  },
  {
    id: "sec-edgar",
    name: "SEC EDGAR",
    provides: "US company annual financial statements",
    state: "Adapter ready; used when US financial statements are loaded",
    decision: "D-021",
  },
  {
    id: "eodhd",
    name: "EODHD (free plan)",
    provides: "ASX and US end-of-day prices, dividends and splits",
    state: "In use (free plan, 20 calls a day): prices for held, watched, researched and picked securities each morning; dividends and splits on Sundays",
    decision: "D-030",
  },
  {
    id: "tiingo",
    name: "Tiingo (free plan)",
    provides: "US end-of-day prices, dividends and splits",
    state: "In use once its free key is set: US prices, dividends and splits each morning, which leaves EODHD's calls for the ASX",
    decision: "D-151",
  },
  {
    id: "asx-listed-companies",
    name: "ASX listed companies (from EODHD)",
    provides: "The list of every company listed on the ASX",
    state: "In use: the listings sync reads EODHD's symbol list each Saturday (1 call). asx.com.au is no longer read, because its terms forbid automated downloads",
    decision: "#257",
  },
  {
    id: "abs",
    name: "Australian Bureau of Statistics",
    provides: "Headline CPI, unemployment, GDP and wage figures",
    state: "In use: the hourly macro sync records each new figure as a market-wide event",
    decision: "#250",
  },
  {
    id: "rba-cash-rate",
    name: "Reserve Bank of Australia (cash rate)",
    provides: "Cash rate decisions",
    state: "In use: the hourly macro sync stores each decision",
    decision: "#250",
  },
  {
    id: "rba-abs-figures",
    name: "Reserve Bank of Australia (copies of ABS figures)",
    provides: "The same headline inflation, unemployment, GDP and wage figures",
    state: "In use only while the ABS does not answer: the hourly macro sync reads them from the RBA's tables",
    decision: "D-163",
  },
  {
    id: "clinicaltrials-gov",
    name: "ClinicalTrials.gov",
    provides: "Late-stage industry trials that stopped early, finished or posted results",
    state: "In use (free, no key): the daily public-records sync, matched to listed sponsors",
    decision: "D-054",
  },
  {
    id: "openfda",
    name: "openFDA (US FDA recalls)",
    provides: "Drug and device recalls, Class I flagged as serious",
    state: "In use (free, no key): the daily public-records sync, matched to listed firms",
    decision: "D-054",
  },
  {
    id: "wa-tenements",
    name: "WA mining tenements (DEMIRS)",
    provides: "Mining leases applied for, granted, surrendered or lost in Western Australia",
    state: "In use (free, no key, CC BY 4.0): the daily public-records sync, matched to listed holders",
    decision: "D-054",
  },
  {
    id: "asic-short-selling",
    name: "ASIC short position reports",
    provides: "Share of each ASX company sold short, and its listed share count",
    state: "In use (free, no key, CC BY 4.0): read daily, about three business days late",
    decision: "#199",
  },
  {
    id: "company-report",
    name: "Company annual reports",
    provides: "Income statements, balance sheets and cash flows for ASX companies",
    state: "In use: Claude copies them from the annual report, Orion checks them, and you import them",
    decision: "D-035",
  },
];

export function providerName(id: string): string {
  return KNOWN_PROVIDERS.find((p) => p.id === id)?.name ?? id;
}

/** A job's id as words: "sync-prices" -> "Sync prices". */
export function jobName(type: string): string {
  const words = type.replaceAll("-", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export type Freshness = "current" | "behind" | "empty";

/**
 * Whether a daily store is up to date on `today` (the user's local date).
 * Markets and the RBA skip weekends and public holidays, so data is "behind"
 * only once `STALE_AFTER_CLOSES` Sydney trading days have gone by without it.
 */
export function freshness(latestDate: string | null, today: PlainDate): Freshness {
  if (latestDate === null) return "empty";
  return closesMissed("ASX", latestDate as PlainDate, today) >= STALE_AFTER_CLOSES ? "behind" : "current";
}

export interface ConfigItem {
  name: string;
  purpose: string;
  present: boolean;
  /** False when the app works without it (a feature stays off instead). */
  required: boolean;
}

const CONFIG: readonly { names: readonly string[]; label: string; purpose: string; required: boolean }[] = [
  { names: ["DATABASE_URL"], label: "Database connection", purpose: "Stores all of Orion's data", required: true },
  {
    names: ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"],
    label: "Supabase sign-in",
    purpose: "Email-link sign-in",
    required: true,
  },
  { names: ["ORION_ALLOWED_EMAILS"], label: "Sign-in allow-list", purpose: "Who may sign in", required: true },
  { names: ["NEXT_PUBLIC_APP_ORIGIN"], label: "Site address", purpose: "The address shown in connector and Gmail script links", required: false },
  { names: ["CRON_SECRET"], label: "Scheduler token", purpose: "Lets the daily scheduler start background jobs", required: false },
  { names: ["SEC_USER_AGENT"], label: "SEC contact name", purpose: "Identifies Orion to SEC EDGAR, as SEC asks", required: false },
];

/**
 * Which server settings are present in this environment. Reports yes or no
 * only: a value, even part of one, is never returned.
 */
export function configurationStatus(env: Record<string, string | undefined>): ConfigItem[] {
  return CONFIG.map((c) => ({
    name: c.label,
    purpose: c.purpose,
    present: c.names.every((n) => Boolean(env[n]?.trim())),
    required: c.required,
  }));
}

/** First day of the calendar month of `today`, for "spend this month". */
export function monthStart(today: PlainDate): PlainDate {
  return `${today.slice(0, 7)}-01` as PlainDate;
}
