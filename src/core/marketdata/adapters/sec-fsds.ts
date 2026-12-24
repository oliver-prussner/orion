/**
 * SEC Financial Statement Data Sets (issue #241): every figure from every
 * XBRL filing in a quarter, published by SEC as a zip of tab-separated files
 * (www.sec.gov/files/dera/data/financial-statement-data-sets/2025q1.zip).
 * Unlike the frames API, each figure comes with the date its filing was made,
 * and a later filing's restated figure is a separate row, so Orion can read
 * what was known on any past date (ARCHITECTURE §12.7).
 *
 * This file only parses the files; the download runs in GitHub Actions
 * (.github/workflows/sec-fsds.yml). Idea from secfsdstools (Apache-2.0,
 * docs/PRIOR_ART.md); no code copied.
 *
 * Layout (SEC's "Financial Statement Data Sets" readme): sub.txt has one row per
 * filing (adsh, cik, name, form, period, filed, ...); num.txt one row per figure
 * (adsh, tag, version, ddate, qtrs, uom, value, and since 2024 segments; coreg).
 * Columns are read by header name, so both layouts work.
 */
import { ProviderError } from "../errors";

const bad = (message: string) => new ProviderError("sec-edgar", "invalid_response", `SEC data set: ${message}`);

/** A concept to keep, with the Orion line it feeds. */
export interface FsdsConcept {
  readonly metric: string;
  /** XBRL us-gaap tag. Earlier entries for the same metric win within a filing. */
  readonly tag: string;
  /** A balance on a date (qtrs 0) rather than a total for a year (qtrs 4). */
  readonly instant: boolean;
  readonly unit: "USD" | "shares";
}

/** A filing from sub.txt that Orion keeps: annual reports only. */
export interface FsdsFiling {
  readonly accession: string;
  /** CIK without leading zeros. */
  readonly cik: string;
  readonly name: string;
  readonly form: string;
  /** Balance sheet date of the report (YYYY-MM-DD). */
  readonly period: string;
  /** Date SEC received the filing (YYYY-MM-DD). */
  readonly filedOn: string;
}

/** One kept figure, ready for the universe store. */
export interface FsdsFigure {
  readonly cik: string;
  readonly metric: string;
  readonly concept: string;
  /** Calendar period label as the frames API uses it: CY2025, or CY2025Q4I for a balance. */
  readonly period: string;
  readonly periodEnd: string;
  /** Exact decimal text. */
  readonly value: string;
  readonly accession: string;
  readonly filedOn: string;
}

/** Annual report forms kept; amendments carry restated figures. */
export const FSDS_FORMS: ReadonlySet<string> = new Set(["10-K", "10-K/A", "10-KT", "10-KT/A"]);

const yyyymmdd = (text: string | undefined, what: string): string => {
  if (!text || !/^\d{8}$/.test(text)) throw bad(`${what} "${text ?? ""}" is not a YYYYMMDD date`);
  return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
};

/** Splits a tab-separated header line into a column lookup, checking the needed columns are there. */
export function fsdsHeader(line: string, needed: readonly string[], file: string): (fields: readonly string[], column: string) => string | undefined {
  const names = line.replace(/\r$/, "").split("\t");
  const index = new Map(names.map((n, i) => [n, i]));
  const missing = needed.filter((n) => !index.has(n));
  if (missing.length > 0) throw bad(`${file} has no ${missing.join(", ")} column`);
  return (fields, column) => {
    const i = index.get(column);
    return i === undefined ? undefined : fields[i];
  };
}

const SUB_COLUMNS = ["adsh", "cik", "name", "form", "period", "filed"] as const;
const NUM_COLUMNS = ["adsh", "tag", "version", "ddate", "qtrs", "uom", "value"] as const;

/** Reads sub.txt lines (header first) and keeps annual reports, keyed by accession. */
export async function readFsdsFilings(lines: AsyncIterable<string> | Iterable<string>): Promise<{ filings: Map<string, FsdsFiling>; skipped: number }> {
  const filings = new Map<string, FsdsFiling>();
  let skipped = 0;
  let col: ReturnType<typeof fsdsHeader> | null = null;
  for await (const raw of lines) {
    if (raw.trim() === "") continue;
    if (!col) {
      col = fsdsHeader(raw, SUB_COLUMNS, "sub.txt");
      continue;
    }
    const f = raw.replace(/\r$/, "").split("\t");
    const form = col(f, "form") ?? "";
    if (!FSDS_FORMS.has(form)) continue;
    const accession = col(f, "adsh") ?? "";
    const cik = (col(f, "cik") ?? "").replace(/^0+(?=\d)/, "");
    const period = col(f, "period") ?? "";
    const filed = col(f, "filed") ?? "";
    // A report without an accession, CIK or dates can't be placed in time: counted, not kept.
    if (!accession || !/^\d+$/.test(cik) || !/^\d{8}$/.test(period) || !/^\d{8}$/.test(filed)) {
      skipped += 1;
      continue;
    }
    filings.set(accession, { accession, cik, name: col(f, "name") ?? "", form, period: yyyymmdd(period, "period"), filedOn: yyyymmdd(filed, "filed date") });
  }
  if (!col) throw bad("sub.txt is empty");
  return { filings, skipped };
}

/**
 * The frames-style calendar label for a figure: a year's total goes to the
 * calendar year holding most of it (a year ending in July to December is that
 * year; one ending January to June is the year before), and a balance goes to
 * the calendar quarter of its date.
 */
export function fsdsPeriodLabel(periodEnd: string, instant: boolean): string {
  const year = Number(periodEnd.slice(0, 4));
  const month = Number(periodEnd.slice(5, 7));
  if (instant) return `CY${year}Q${Math.ceil(month / 3)}I`;
  return `CY${month >= 7 ? year : year - 1}`;
}

/** The same date one year earlier (month ends stay month ends, as SEC rounds them). */
function yearBefore(date: string): string {
  const year = Number(date.slice(0, 4)) - 1;
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const monthEnd = day === new Date(Date.UTC(year + 1, month, 0)).getUTCDate();
  return `${year}-${date.slice(5, 7)}-${String(monthEnd ? lastDay : Math.min(day, lastDay)).padStart(2, "0")}`;
}

const DECIMAL = /^-?\d+(\.\d+)?$/;

/** Exact decimal text without trailing zeros after the point. */
function plainValue(text: string): string {
  return text.includes(".") ? text.replace(/0+$/, "").replace(/\.$/, "") : text;
}

export interface FsdsSelection {
  readonly figures: FsdsFigure[];
  /** num.txt rows read. */
  readonly rows: number;
  /** Rows with a kept concept that were dropped because a value was not a plain decimal. */
  readonly badValues: number;
}

/**
 * Picks the figures Orion stores from num.txt lines (header first): kept
 * concepts in annual reports, the whole company (no segment or co-registrant),
 * for the report's own year and the year before (a later report's figure for
 * the year before is how restatements show). Within one filing a metric gets
 * the first concept listed that has a value.
 */
export async function selectFsdsFigures(
  lines: AsyncIterable<string> | Iterable<string>,
  filings: ReadonlyMap<string, FsdsFiling>,
  concepts: readonly FsdsConcept[],
): Promise<FsdsSelection> {
  const byTag = new Map(concepts.map((c, i) => [c.tag, { ...c, rank: i }]));
  const best = new Map<string, { figure: FsdsFigure; rank: number }>();
  let col: ReturnType<typeof fsdsHeader> | null = null;
  let rows = 0;
  let badValues = 0;
  for await (const raw of lines) {
    if (raw.trim() === "") continue;
    if (!col) {
      col = fsdsHeader(raw, NUM_COLUMNS, "num.txt");
      continue;
    }
    rows += 1;
    const f = raw.replace(/\r$/, "").split("\t");
    const concept = byTag.get(col(f, "tag") ?? "");
    if (!concept) continue;
    const filing = filings.get(col(f, "adsh") ?? "");
    if (!filing) continue;
    if (!(col(f, "version") ?? "").startsWith("us-gaap/")) continue;
    if ((col(f, "coreg") ?? "") !== "" || (col(f, "segments") ?? "") !== "") continue;
    if ((col(f, "uom") ?? "") !== concept.unit) continue;
    if ((col(f, "qtrs") ?? "") !== (concept.instant ? "0" : "4")) continue;
    const ddate = col(f, "ddate");
    if (!ddate || !/^\d{8}$/.test(ddate)) continue;
    const periodEnd = yyyymmdd(ddate, "ddate");
    if (periodEnd !== filing.period && periodEnd !== yearBefore(filing.period)) continue;
    const value = col(f, "value") ?? "";
    if (!DECIMAL.test(value)) {
      badValues += 1;
      continue;
    }
    const period = fsdsPeriodLabel(periodEnd, concept.instant);
    const key = `${filing.accession}|${concept.metric}|${period}`;
    const held = best.get(key);
    if (held && held.rank <= concept.rank) continue;
    best.set(key, {
      rank: concept.rank,
      figure: { cik: filing.cik, metric: concept.metric, concept: concept.tag, period, periodEnd, value: plainValue(value), accession: filing.accession, filedOn: filing.filedOn },
    });
  }
  if (!col) throw bad("num.txt is empty");
  return { figures: [...best.values()].map((b) => b.figure), rows, badValues };
}
