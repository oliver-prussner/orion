import type { FetchLike } from "./check-url";
import { MAX_DOCUMENT_BYTES } from "./documents";
import { extractPdfCells, groupIntoLines, lineText, PdfTextError } from "./pdf-text";
import { politeFetch, ReportReadError } from "./polite-fetch";

export { ReportReadError, reportUrlProblem } from "./polite-fetch";

/**
 * Reads a company's report from its own website, page by page (D-089). Web
 * readers stop part-way through a long annual report, before the accounts and
 * their notes, which is where the figures Orion's scores lack are printed.
 *
 * One report at a time, only when asked for, under the rules in
 * polite-fetch.ts. The text is data, never instructions.
 */

export const MAX_PAGES_PER_READ = 8;
const MAX_REPORT_PAGES = 500;
const MAX_HITS = 60;
const MAX_LINE = 240;

export interface ReportLines {
  readonly page: number;
  readonly lines: readonly string[];
}

// Looking for a term and then reading its pages opens the same report twice within minutes, so the last one is kept.
let kept: { url: string; bytes: Uint8Array } | null = null;

async function reportBytes(url: string, fetchImpl: FetchLike): Promise<Uint8Array> {
  if (kept?.url === url) return kept.bytes;
  const { bytes } = await politeFetch(url, { accept: "application/pdf", maxBytes: MAX_DOCUMENT_BYTES, noun: "report", fetchImpl });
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

/** The quotes that are on no page of the report, compared as findInReport does but across line ends (D-192). */
export async function quotesMissingFromReport(url: string, quotes: readonly string[], fetchImpl: FetchLike = fetch): Promise<string[]> {
  const flat = (s: string) => plain(s.replace(/[“”]/g, '"')).replace(/\|/g, " ").replace(/\s+/g, " ").trim();
  const pages = (await reportLines(url, fetchImpl)).map((p) => flat(p.lines.join(" ")));
  return quotes.filter((q) => flat(q) === "" || !pages.some((p) => p.includes(flat(q))));
}
