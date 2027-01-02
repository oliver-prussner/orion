import type { FetchLike } from "./check-url";
import { htmlText, type HtmlText } from "./html-text";
import { politeFetch, ReportReadError } from "./polite-fetch";

/**
 * Reads one web page or filing for Claude's research (D-134), through the same
 * careful door as company reports (polite-fetch.ts). Claude's own web reader
 * allows a fixed number of pages an hour, shared by every research thread, and
 * shortens long pages. Nothing is stored; the text is data, never instructions.
 */

export const MAX_FIND_TERMS = 8;
const MAX_PAGE_BYTES = 20 * 1024 * 1024;
const PART_CHARS = 24_000;
const MAX_HITS = 40;
const MAX_LINE = 600;
const MAX_LINKS = 150;
const KEPT_PAGES = 6;
const KEPT_MS = 10 * 60_000;
const ACCEPT = "text/html,application/xhtml+xml,text/plain;q=0.9,application/json;q=0.8,application/xml;q=0.7";

interface Page extends HtmlText {
  readonly finalUrl: string;
  readonly parts: readonly (readonly string[])[];
}

// Looking for a term and then reading a part opens the same page again within minutes.
const kept = new Map<string, { page: Page; at: number }>();

function decode(bytes: Uint8Array, contentType: string): string {
  const start = new TextDecoder("latin1").decode(bytes.subarray(0, 2048));
  const label = /charset\s*=\s*"?([\w-]+)/i.exec(contentType)?.[1] ?? /<meta[^>]{0,200}charset\s*=\s*["']?([\w-]+)/i.exec(start)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

/** Lines in parts of about PART_CHARS; a line longer than a part is cut into pieces. */
function inParts(lines: readonly string[]): string[][] {
  const parts: string[][] = [[]];
  let size = 0;
  for (const line of lines) {
    for (let i = 0; i < Math.max(line.length, 1); i += PART_CHARS) {
      const piece = line.slice(i, i + PART_CHARS);
      if (size > 0 && size + piece.length > PART_CHARS) {
        parts.push([]);
        size = 0;
      }
      parts.at(-1)!.push(piece);
      size += piece.length + 1;
    }
  }
  return parts;
}

export interface WebPageOptions {
  readonly find?: readonly string[];
  readonly part?: number;
  readonly links?: boolean;
  readonly fetchImpl?: FetchLike;
  readonly secUserAgent?: string;
  readonly wait?: (ms: number) => Promise<void>;
}

async function openPage(url: string, options: WebPageOptions): Promise<Page> {
  const known = kept.get(url);
  if (known && Date.now() - known.at < KEPT_MS) return known.page;
  const { bytes, finalUrl, contentType } = await politeFetch(url, { accept: ACCEPT, maxBytes: MAX_PAGE_BYTES, noun: "page", ...options });
  const type = contentType.split(";")[0]!.trim().toLowerCase();
  if (type === "application/pdf" || new TextDecoder("latin1").decode(bytes.subarray(0, 5)) === "%PDF-") throw new ReportReadError("This is a PDF: read it with read_report_pages.");
  const raw = /^(text\/plain|text\/csv|application\/(.+\+)?json)$/.test(type);
  if (!raw && type !== "" && !/^(text\/html|application\/(.+\+)?xml|text\/xml)$/.test(type)) throw new ReportReadError(`This is not a page of text (${type}).`);
  const source = decode(bytes, contentType);
  const read: HtmlText = raw ? { title: null, lines: source.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l !== ""), links: [] } : htmlText(source, finalUrl);
  if (read.lines.length === 0) throw new ReportReadError("The page has no text in it: it is probably built by scripts in the browser, which Orion does not run.");
  const page = { ...read, finalUrl, parts: inParts(read.lines) };
  kept.delete(url);
  kept.set(url, { page, at: Date.now() });
  while (kept.size > KEPT_PAGES) kept.delete(kept.keys().next().value!);
  return page;
}

const plain = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—−]/g, "-").replace(/[|\s]+/g, " ").trim();

/** The stretch of a long line around the term, so the match is never cut off. */
function around(line: string, term: string): string {
  if (line.length <= MAX_LINE) return line;
  const at = Math.max(0, line.toLowerCase().indexOf(term.toLowerCase()));
  const from = Math.max(0, Math.min(at - MAX_LINE / 3, line.length - MAX_LINE));
  return `${from > 0 ? "…" : ""}${line.slice(from, from + MAX_LINE)}${from + MAX_LINE < line.length ? "…" : ""}`;
}

export async function readWebPage(url: string, options: WebPageOptions = {}) {
  const page = await openPage(url, options);
  const base = { url: page.finalUrl, title: page.title, parts: page.parts.length };
  const links = options.links
    ? {
        links: page.links.slice(0, MAX_LINKS),
        ...(page.links.length > MAX_LINKS ? { linksNote: `The page has ${page.links.length} links; the first ${MAX_LINKS} are shown.` } : {}),
      }
    : {};
  if (options.find) {
    const wanted = options.find.map((term) => ({ term, plain: plain(term) })).filter((w) => w.plain !== "");
    const hits = page.parts.flatMap((lines, i) =>
      lines.flatMap((line, n) => {
        const p = plain(line);
        const terms = wanted.filter((w) => p.includes(w.plain)).map((w) => w.term);
        return terms.length > 0 ? [{ part: i + 1, terms, ...(n > 0 ? { before: lines[n - 1]!.slice(-160) } : {}), line: around(line, terms[0]!) }] : [];
      }),
    );
    return {
      ...base,
      found: hits.slice(0, MAX_HITS),
      notFound: options.find.filter((t) => !hits.some((h) => h.terms.includes(t))),
      ...(hits.length > MAX_HITS ? { note: `${hits.length} lines match; the first ${MAX_HITS} are shown. Use longer terms to narrow it down.` } : {}),
      ...links,
    };
  }
  const part = options.part ?? 1;
  const lines = page.parts[part - 1];
  if (!lines) throw new ReportReadError(`The page has ${page.parts.length} ${page.parts.length === 1 ? "part" : "parts"}.`);
  return { ...base, part, text: lines.join("\n"), ...links };
}

/** The quotes that are not on the page, compared without case, kinds of quote mark and dash, spacing or table columns (D-192). */
export async function quotesMissingFromPage(url: string, quotes: readonly string[], options: WebPageOptions = {}): Promise<string[]> {
  const text = plain((await openPage(url, options)).lines.join(" "));
  return quotes.filter((q) => plain(q) === "" || !text.includes(plain(q)));
}
