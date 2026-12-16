import { z } from "zod";

/**
 * Pure helpers that turn provider responses into short, comparable summaries
 * for the A6 evaluation. Values stay as the provider's strings; nothing here
 * calculates money. Numbers are parsed only to compare (e.g. high >= low).
 */

const numberish = z.union([z.number(), z.string()]).nullable();

const eodBar = z.object({
  date: z.string(),
  open: numberish.optional(),
  high: numberish.optional(),
  low: numberish.optional(),
  close: numberish,
  adjusted_close: numberish.optional(),
  volume: numberish.optional(),
});

export interface PriceSummary {
  bars: number;
  first: string | null;
  last: string | null;
  lastClose: string | null;
  lastAdjustedClose: string | null;
  /** Weekdays in the range with no bar. Includes exchange holidays (about 10 a year). */
  weekdaysWithoutBar: number;
  /** Longest run of calendar days between consecutive bars. */
  longestGapDays: number;
  /** Bars whose close is missing, zero or negative. */
  badCloses: number;
  /** Bars where high < low, or close outside [low, high]. */
  inconsistentBars: number;
  duplicateDates: number;
}

function asNumber(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function asText(value: number | string | null | undefined): string | null {
  return value === null || value === undefined ? null : String(value);
}

const DAY_MS = 86_400_000;

function dayNumber(isoDate: string): number {
  return Math.round(Date.parse(`${isoDate}T00:00:00Z`) / DAY_MS);
}

/** Counts Monday-Friday dates in [from, to] that are not in `dates`. */
export function weekdaysMissing(from: string, to: string, dates: ReadonlySet<string>): number {
  let missing = 0;
  for (let day = dayNumber(from); day <= dayNumber(to); day += 1) {
    const date = new Date(day * DAY_MS);
    const weekday = date.getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    if (!dates.has(date.toISOString().slice(0, 10))) missing += 1;
  }
  return missing;
}

export function summarisePrices(body: unknown, from: string, to: string): PriceSummary {
  const bars = z.array(eodBar).parse(body);
  const sorted = [...bars].sort((a, b) => a.date.localeCompare(b.date));
  const dates = new Set(sorted.map((bar) => bar.date));
  let longestGapDays = 0;
  let badCloses = 0;
  let inconsistentBars = 0;
  sorted.forEach((bar, index) => {
    const previous = sorted[index - 1];
    if (previous) longestGapDays = Math.max(longestGapDays, dayNumber(bar.date) - dayNumber(previous.date));
    const close = asNumber(bar.close);
    const high = asNumber(bar.high);
    const low = asNumber(bar.low);
    if (close === null || close <= 0) badCloses += 1;
    if (high !== null && low !== null && (high < low || (close !== null && (close > high || close < low)))) {
      inconsistentBars += 1;
    }
  });
  const last = sorted.at(-1);
  return {
    bars: sorted.length,
    first: sorted[0]?.date ?? null,
    last: last?.date ?? null,
    lastClose: asText(last?.close),
    lastAdjustedClose: asText(last?.adjusted_close),
    weekdaysWithoutBar: weekdaysMissing(from, to, dates),
    longestGapDays,
    badCloses,
    inconsistentBars,
    duplicateDates: sorted.length - dates.size,
  };
}

const eodDividend = z.object({
  date: z.string(),
  paymentDate: z.string().nullable().optional(),
  value: numberish,
  unadjustedValue: numberish.optional(),
  currency: z.string().nullable().optional(),
});

export interface DividendRow {
  exDate: string;
  payDate: string | null;
  value: string | null;
  unadjustedValue: string | null;
  currency: string | null;
}

export function summariseDividends(body: unknown): DividendRow[] {
  return z
    .array(eodDividend)
    .parse(body)
    .map((row) => ({
      exDate: row.date,
      payDate: row.paymentDate ?? null,
      value: asText(row.value),
      unadjustedValue: asText(row.unadjustedValue),
      currency: row.currency ?? null,
    }))
    .sort((a, b) => a.exDate.localeCompare(b.exDate));
}

const eodSplit = z.object({ date: z.string(), split: z.string() });

export function summariseSplits(body: unknown): { date: string; split: string }[] {
  return z
    .array(eodSplit)
    .parse(body)
    .map((row) => ({ date: row.date, split: row.split }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

const secFact = z.object({
  end: z.string(),
  val: z.number(),
  fy: z.number().nullable().optional(),
  fp: z.string().nullable().optional(),
  form: z.string(),
  filed: z.string(),
  frame: z.string().optional(),
});

const secCompanyFacts = z.object({
  entityName: z.string(),
  facts: z.object({
    "us-gaap": z.record(z.string(), z.object({ units: z.record(z.string(), z.array(secFact)) })).optional(),
  }),
});

export interface SecFactRow {
  concept: string;
  unit: string;
  value: string;
  periodEnd: string;
  fiscalYear: number | null;
  form: string;
  filed: string;
}

/**
 * The most recent annual (10-K, full fiscal year) value of each concept, as the
 * company reported it in its latest 10-K. Missing concepts are left out.
 */
export function latestAnnualFacts(body: unknown, concepts: readonly string[]): { entityName: string; facts: SecFactRow[] } {
  const parsed = secCompanyFacts.parse(body);
  const gaap = parsed.facts["us-gaap"] ?? {};
  const facts: SecFactRow[] = [];
  for (const concept of concepts) {
    const units = gaap[concept]?.units;
    if (!units) continue;
    for (const [unit, rows] of Object.entries(units)) {
      const annual = rows
        .filter((row) => row.form === "10-K" && row.fp === "FY")
        .sort((a, b) => b.end.localeCompare(a.end) || b.filed.localeCompare(a.filed))[0];
      if (annual) {
        facts.push({
          concept,
          unit,
          value: String(annual.val),
          periodEnd: annual.end,
          fiscalYear: annual.fy ?? null,
          form: annual.form,
          filed: annual.filed,
        });
      }
    }
  }
  return { entityName: parsed.entityName, facts };
}

const frankfurterSeries = z.object({
  base: z.string(),
  start_date: z.string(),
  end_date: z.string(),
  rates: z.record(z.string(), z.record(z.string(), z.number())),
});

export function summariseFx(body: unknown, quote: string): { base: string; days: number; first: string | null; last: string | null; lastRate: string | null } {
  const parsed = frankfurterSeries.parse(body);
  const dates = Object.keys(parsed.rates).sort();
  const last = dates.at(-1);
  const lastRate = last ? parsed.rates[last]?.[quote] : undefined;
  return {
    base: parsed.base,
    days: dates.length,
    first: dates[0] ?? null,
    last: last ?? null,
    lastRate: lastRate === undefined ? null : String(lastRate),
  };
}

/** Removes the api_token query parameter so a request can be logged. */
export function redactUrl(url: string): string {
  const parsed = new URL(url);
  if (parsed.searchParams.has("api_token")) parsed.searchParams.set("api_token", "REDACTED");
  return parsed.toString();
}

/**
 * Reads the Reserve Bank of Australia's F11.1 exchange-rate CSV and returns the
 * latest value of one series (e.g. FXRUSD, USD per AUD at 4 pm Sydney time).
 */
export function summariseRbaCsv(csv: string, seriesId: string): { rows: number; first: string | null; last: string | null; lastRate: string | null } {
  const lines = csv.split(/\r?\n/).map((line) => line.split(","));
  const header = lines.find((cells) => cells[0]?.trim() === "Series ID");
  if (!header) throw new Error("RBA CSV has no 'Series ID' row");
  const column = header.findIndex((cell) => cell.trim() === seriesId);
  if (column < 1) throw new Error(`RBA CSV has no series ${seriesId}`);
  const rows = lines
    .filter((cells) => /^\d{2}-[A-Z][a-z]{2}-\d{4}$/.test(cells[0]?.trim() ?? ""))
    .map((cells) => ({ date: cells[0]?.trim() ?? "", value: cells[column]?.trim() ?? "" }))
    .filter((row) => row.value !== "");
  const last = rows.at(-1);
  return { rows: rows.length, first: rows[0]?.date ?? null, last: last?.date ?? null, lastRate: last?.value ?? null };
}

/**
 * Cuts an SEC company-facts response down to some concepts and 10-K facts filed
 * on or after `filedFrom`, keeping the original structure, for test fixtures.
 */
export function trimCompanyFacts(body: unknown, concepts: ReadonlySet<string>, filedFrom: string): unknown {
  const parsed = z
    .object({
      cik: z.number(),
      entityName: z.string(),
      facts: z.object({ "us-gaap": z.record(z.string(), z.object({ label: z.string().nullable().optional(), units: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))) })) }),
    })
    .parse(body);
  const gaap: Record<string, unknown> = {};
  for (const [concept, fact] of Object.entries(parsed.facts["us-gaap"])) {
    if (!concepts.has(concept)) continue;
    const units: Record<string, unknown[]> = {};
    for (const [unit, rows] of Object.entries(fact.units)) {
      units[unit] = rows.filter((row) => row.form === "10-K" && typeof row.filed === "string" && row.filed >= filedFrom);
    }
    gaap[concept] = { label: fact.label ?? null, units };
  }
  return { cik: parsed.cik, entityName: parsed.entityName, facts: { "us-gaap": gaap } };
}
