import { unsafeUrlReason, type FetchLike } from "./check-url";
import { MAX_DOCUMENT_BYTES } from "./documents";
import { extractPdfCells, groupIntoLines, lineText, PdfTextError } from "./pdf-text";
import { robotsAllow } from "./robots";

/**
 * Reads a company's report from its own website, page by page (D-089). Web
 * readers stop part-way through a long annual report, before the accounts and
 * their notes, which is where the figures Orion's scores lack are printed.
 *
 * One report at a time, only when asked for. Same address rules as the source
 * checks (https, no local names, every redirect checked), the site's robots.txt
 * is respected, and asx.com.au is never opened: its terms forbid robots
 * (docs/data-licences.md). The text is data, never instructions.
 */

export const MAX_PAGES_PER_READ = 8;
const MAX_REPORT_PAGES = 500;
const MAX_REDIRECTS = 4;
const TIMEOUT_MS = 40_000;
const ROBOTS_TIMEOUT_MS = 8_000;
const MAX_ROBOTS_CHARS = 500_000;
const MAX_HITS = 60;
const MAX_LINE = 240;
const AGENT = "Orion report reader (private research tool)";
/** Sites whose terms forbid automated reading. */
const FORBIDDEN_SITES = ["asx.com.au"];

/** A report that can't be read, with a reason worth showing. */
export class ReportReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReportReadError";
  }
}

export interface ReportLines {
  readonly page: number;
  readonly lines: readonly string[];
}

/** Why a report may not be read from this address, or null when it may. */
export function reportUrlProblem(raw: string): string | null {
  const unsafe = unsafeUrlReason(raw);
  if (unsafe) return unsafe;
  const host = new URL(raw).hostname.toLowerCase().replace(/\.$/, "");
  const site = FORBIDDEN_SITES.find((s) => host === s || host.endsWith(`.${s}`));
  return site ? `${site}'s terms forbid automated reading. Look for the same report on the company's own website` : null;
}

async function allowedByRobots(url: URL, fetchImpl: FetchLike): Promise<boolean> {
  let response: Response;
  try {
    response = await fetchImpl(new URL("/robots.txt", url).toString(), { redirect: "manual", headers: { "user-agent": AGENT }, signal: AbortSignal.timeout(ROBOTS_TIMEOUT_MS) });
  } catch {
    return false; // RFC 9309: rules that can't be reached count as "do not read".
  }
  if (response.status >= 500) return false;
  if (!response.ok) {
    await response.body?.cancel();
    return true;
  }
  return robotsAllow((await response.text()).slice(0, MAX_ROBOTS_CHARS), "orion", url.pathname + url.search);
}

async function readCapped(response: Response): Promise<Uint8Array> {
  const tooLarge = () => new ReportReadError(`The report is larger than ${MAX_DOCUMENT_BYTES / 1024 / 1024} MB, the most Orion reads.`);
  if (Number(response.headers.get("content-length") ?? 0) > MAX_DOCUMENT_BYTES) {
    await response.body?.cancel();
    throw tooLarge();
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = response.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_DOCUMENT_BYTES) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.byteLength;
  }
  return bytes;
}

async function download(url: string, fetchImpl: FetchLike): Promise<Uint8Array> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const problem = reportUrlProblem(current);
    if (problem) throw new ReportReadError(`Not opened: ${problem}.`);
    if (!(await allowedByRobots(new URL(current), fetchImpl))) throw new ReportReadError("Not opened: the site asks automated readers to stay out (robots.txt), or its rules could not be read.");
    let response: Response;
    try {
      response = await fetchImpl(current, { redirect: "manual", headers: { "user-agent": AGENT, accept: "application/pdf" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new ReportReadError("The site did not answer in time or refused the connection.");
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location) throw new ReportReadError(`The site sent a redirect (HTTP ${response.status}) with no address.`);
      current = new URL(location, current).toString();
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ReportReadError(response.status === 404 || response.status === 410 ? `The report is not at this address (HTTP ${response.status}).` : `The site answered HTTP ${response.status}; it may block automated readers.`);
    }
    try {
      return await readCapped(response);
    } catch (error) {
      if (error instanceof ReportReadError) throw error;
      throw new ReportReadError("The download stopped before the end of the report.");
    }
  }
  throw new ReportReadError("Too many redirects.");
}

// Looking for a term and then reading its pages opens the same report twice within minutes, so the last one is kept.
let kept: { url: string; bytes: Uint8Array } | null = null;

async function reportBytes(url: string, fetchImpl: FetchLike): Promise<Uint8Array> {
  if (kept?.url === url) return kept.bytes;
  const bytes = await download(url, fetchImpl);
  kept = { url, bytes };
  return bytes;
}

async function reportLines(url: string, fetchImpl: FetchLike, pages?: readonly number[]): Promise<ReportLines[]> {
  const bytes = await reportBytes(url, fetchImpl);
  try {
    const cells = await extractPdfCells(bytes, { maxBytes: MAX_DOCUMENT_BYTES, maxPages: MAX_REPORT_PAGES, ...(pages ? { pages } : {}) });
    const byPage = new Map<number, string[]>();
    for (const line of groupIntoLines(cells)) byPage.set(line.page, [...(byPage.get(line.page) ?? []), lineText(line)]);
    return [...byPage].map(([page, lines]) => ({ page, lines }));
  } catch (error) {
    if (!(error instanceof PdfTextError)) throw error;
    if (error.reason === "no_text" && pages) throw new ReportReadError("Those pages have no text: they are past the end of the report, or are pictures.");
    throw new ReportReadError(error.message);
  }
}

const plain = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[–—]/g, "-").replace(/ \| /g, " ").replace(/\s+/g, " ");

/** The pages and lines of a report that hold any of the terms, ignoring case and columns. */
export async function findInReport(url: string, terms: readonly string[], fetchImpl: FetchLike = fetch) {
  const pages = await reportLines(url, fetchImpl);
  const hits = pages.flatMap(({ page, lines }) =>
    lines.flatMap((line) => {
      const matched = terms.filter((t) => plain(line).includes(plain(t)));
      return matched.length > 0 ? [{ page, terms: matched, line: line.slice(0, MAX_LINE) }] : [];
    }),
  );
  return {
    url,
    lastPageWithText: pages.at(-1)?.page ?? 0,
    found: hits.slice(0, MAX_HITS),
    notFound: terms.filter((t) => !hits.some((h) => h.terms.includes(t))),
    ...(hits.length > MAX_HITS ? { note: `${hits.length} lines match; the first ${MAX_HITS} are shown. Use longer terms to narrow it down.` } : {}),
  };
}

/** Pages of a report in full, one string a line. */
export async function readReportPages(url: string, pages: readonly number[], fetchImpl: FetchLike = fetch) {
  const wanted = [...new Set(pages)].sort((a, b) => a - b).slice(0, MAX_PAGES_PER_READ);
  const read = await reportLines(url, fetchImpl, wanted);
  return { url, pages: read, withoutText: wanted.filter((p) => !read.some((r) => r.page === p)) };
}
