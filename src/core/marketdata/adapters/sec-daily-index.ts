import { plainDate, type PlainDate } from "@/core/finance";
import { ProviderError } from "../errors";
import { fetchProviderText } from "../http";
import { SEC_PROVIDER_ID, type SecEdgarProviderOptions } from "./sec-edgar";
import { parseForm4, type Form4Summary } from "./sec-form4";

/**
 * Every filing SEC received on one day, from EDGAR's daily index (free, public
 * domain): www.sec.gov/Archives/edgar/daily-index/<year>/QTR<n>/form.<yyyymmdd>.idx.
 * Published in the late evening, New York time; weekends and holidays have none.
 */
export interface SecIndexEntry {
  readonly form: string;
  /** Without leading zeros. A Form 4 is listed under the company and under each insider. */
  readonly cik: string;
  readonly filedOn: PlainDate;
  readonly accessionNumber: string;
  /** The whole submission as one text file. */
  readonly url: string;
}

const ROW = /^(\S.*?)\s{2,}(\S.*?)\s{2,}(\d{1,10})\s+(\d{8}|\d{4}-\d{2}-\d{2})\s+(edgar\/data\/\d+\/(\d{10}-\d{2}-\d{6})\.txt)\s*$/;

export function secDailyIndexUrl(day: PlainDate): string {
  const [year, month] = day.split("-").map(Number) as [number, number];
  return `https://www.sec.gov/Archives/edgar/daily-index/${year}/QTR${Math.ceil(month / 3)}/form.${day.replaceAll("-", "")}.idx`;
}

/** Parses a form index; throws when it doesn't look like one, so a changed layout is noticed. */
export function parseSecDailyIndex(body: string): SecIndexEntry[] {
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex((l) => /^-{20,}\s*$/.test(l));
  if (start < 0) throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", "daily index has no table");
  const rows = lines.slice(start + 1).filter((l) => l.trim() !== "");
  const out: SecIndexEntry[] = [];
  for (const line of rows) {
    const m = ROW.exec(line);
    if (!m) continue;
    const filedOn = m[4]!.includes("-") ? m[4]! : `${m[4]!.slice(0, 4)}-${m[4]!.slice(4, 6)}-${m[4]!.slice(6)}`;
    out.push({ form: m[1]!, cik: String(Number(m[3])), filedOn: plainDate(filedOn), accessionNumber: m[6]!, url: `https://www.sec.gov/Archives/${m[5]!}` });
  }
  if (out.length < rows.length * 0.95) throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", `daily index: only ${out.length} of ${rows.length} rows could be read`);
  return out;
}

type Options = Pick<SecEdgarProviderOptions, "userAgent" | "fetchImpl">;

/** The filings of one day; null when SEC has no index for it (weekend, holiday, or not published yet). Not kept in the raw store: SEC keeps it. */
export async function fetchSecDailyIndex(options: Options, day: PlainDate): Promise<SecIndexEntry[] | null> {
  const url = secDailyIndexUrl(day);
  try {
    const { body } = await fetchProviderText(SEC_PROVIDER_ID, url, `GET ${url.replace("https://", "")}`, { fetchImpl: options.fetchImpl, headers: { "User-Agent": options.userAgent, Accept: "text/plain" } });
    return parseSecDailyIndex(body);
  } catch (error) {
    // SEC's file store answers 403, not 404, for a file that isn't there.
    if (error instanceof ProviderError && (error.kind === "not_found" || error.kind === "unauthorised")) return null;
    throw error;
  }
}

/** Reads the Form 4 inside a whole-submission text file. Not kept in the raw store: a market-wide scan reads hundreds a day. */
export async function fetchForm4Submission(options: Options, entry: SecIndexEntry): Promise<Form4Summary> {
  const { body } = await fetchProviderText(SEC_PROVIDER_ID, entry.url, `GET ${entry.url.replace("https://", "")}`, { fetchImpl: options.fetchImpl, headers: { "User-Agent": options.userAgent, Accept: "text/plain" } });
  return parseForm4({ body });
}
