import { addDays, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import { ProviderError } from "../errors";
import { fetchProviderText, type HttpOptions } from "../http";
import { fetchRawFirst, type RawResponseStore } from "../raw-store";
import type { ProviderResult, RawResponse } from "../types";

/**
 * ASIC's daily aggregated short position report (issue #199): one CSV per ASX
 * trade day, published about three business days later at
 * download.asic.gov.au/short-selling/RR<yyyymmdd>-001-SSDailyAggShortPos.csv.
 * Free, no key. ASIC licenses short selling data under CC BY 4.0, so it may be
 * reproduced with the credit "© Australian Securities & Investments Commission".
 * Checked from GitHub Actions on 2026-12-19 (provider evaluation part "asic").
 */
export const ASIC_SHORTS_PROVIDER_ID = "asic-short-selling";
export const ASIC_SHORTS_CREDIT = "© Australian Securities & Investments Commission";
/** Raw-store key of a day's report: this prefix plus the trade date. */
export const ASIC_SHORTS_KEY_PREFIX = "short-positions/";

export interface ShortPosition {
  /** ASX code, e.g. "ZIP". */
  readonly code: string;
  readonly product: string;
  /** Shares reported short (whole units). */
  readonly reportedShort: Decimal;
  readonly inIssue: Decimal;
  /** Reported short positions as a percentage of the product in issue, as ASIC states it. */
  readonly percent: Decimal;
}

export interface ShortPositionReport {
  readonly tradeDate: PlainDate;
  readonly url: string;
  readonly positions: readonly ShortPosition[];
}

const HEADER = ["product", "product code", "reported short positions", "total product in issue", "% of total product in issue reported as short positions"];
const WHOLE = /^\d+$/;
const NUMBER = /^\d*\.?\d+$/;

/** Splits one CSV line, honouring double quotes (product names may contain commas). */
function cells(line: string): string[] {
  const out: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      out.push(cell);
      cell = "";
    } else cell += ch;
  }
  out.push(cell);
  return out.map((c) => c.trim());
}

function fail(message: string): never {
  throw new ProviderError(ASIC_SHORTS_PROVIDER_ID, "invalid_response", message);
}

/** Parses a day's CSV. Throws on a changed layout or a value that is not a plain number. */
export function parseAsicShortPositions(raw: Pick<RawResponse, "body">): ShortPosition[] {
  const lines = raw.body
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "");
  const header = cells(lines[0] ?? "").map((h) => h.toLowerCase());
  if (header.length !== HEADER.length || header.some((h, i) => h !== HEADER[i])) fail(`unexpected short position header: ${lines[0]?.slice(0, 200)}`);
  const out: ShortPosition[] = [];
  for (const line of lines.slice(1)) {
    const row = cells(line);
    if (row.length !== HEADER.length) fail(`expected ${HEADER.length} columns, got ${row.length}: ${line.slice(0, 200)}`);
    const [product, code, short, issue, percent] = row as [string, string, string, string, string];
    if (!/^[A-Z0-9]{2,6}$/.test(code)) fail(`bad product code ${code}`);
    if (!WHOLE.test(short) || !WHOLE.test(issue)) fail(`bad share counts for ${code}`);
    if (!NUMBER.test(percent)) fail(`bad percentage for ${code}: ${percent}`);
    out.push({ code, product, reportedShort: toDecimal(short), inIssue: toDecimal(issue), percent: toDecimal(percent) });
  }
  if (out.length === 0) fail("short position report has no rows");
  return out;
}

export function asicShortPositionsUrl(tradeDate: PlainDate): string {
  return `https://download.asic.gov.au/short-selling/RR${tradeDate.replaceAll("-", "")}-001-SSDailyAggShortPos.csv`;
}

export interface AsicShortsOptions extends HttpOptions {
  readonly store: RawResponseStore;
  readonly now?: () => Date;
}

/** One day's report through the raw store (a published day never changes, so a stored copy is reused for 30 days). */
export async function fetchAsicShortPositions(options: AsicShortsOptions, tradeDate: PlainDate): Promise<ProviderResult<ShortPositionReport>> {
  const url = asicShortPositionsUrl(tradeDate);
  const request = `GET ${url.replace("https://", "")}`;
  const result = await fetchRawFirst({
    provider: ASIC_SHORTS_PROVIDER_ID,
    licence: "redistributable",
    requestKey: `${ASIC_SHORTS_KEY_PREFIX}${tradeDate}`,
    request,
    maxAgeMs: 30 * 24 * 60 * 60 * 1000,
    store: options.store,
    now: options.now,
    fetchRaw: () => fetchProviderText(ASIC_SHORTS_PROVIDER_ID, url, request, { ...options, headers: { "User-Agent": "Orion (private, non-commercial research tool)", ...options.headers } }),
    parse: (raw) => ({ tradeDate, url, positions: parseAsicShortPositions(raw) }),
  });
  return result;
}

/** Weekdays before `today`, newest first, as candidate trade dates (ASX holidays simply have no file). */
export function recentWeekdays(today: PlainDate, count: number): PlainDate[] {
  const out: PlainDate[] = [];
  for (let back = 1; out.length < count && back <= count * 2 + 4; back++) {
    const day = addDays(today, -back);
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    if (weekday !== 0 && weekday !== 6) out.push(day);
  }
  return out;
}

/**
 * The newest published report on or before `today` minus one day, trying up to
 * `maxDays` weekdays back. Days without a file (not yet published, holidays) are skipped.
 * Returns null when none of them exists.
 */
export async function latestAsicShortPositions(options: AsicShortsOptions, today: PlainDate, maxDays = 8): Promise<ProviderResult<ShortPositionReport> | null> {
  for (const day of recentWeekdays(today, maxDays)) {
    try {
      return await fetchAsicShortPositions(options, day);
    } catch (error) {
      if (error instanceof ProviderError && error.kind === "not_found") continue;
      throw error;
    }
  }
  return null;
}
