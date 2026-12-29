import { getDocumentProxy } from "unpdf";

/**
 * Text extraction from PDFs (broker documents now, company reports later).
 *
 * Plain text from a PDF loses its layout: a label such as "TOTAL COST:" and its
 * value can come out pages apart. So this returns each piece of text with its
 * position, grouped into visual lines, and parsers match labels to values on the
 * same line. Uses unpdf (pdf.js built for server runtimes, no native code).
 */

/** One run of text on a page. x and y are in PDF points, y measured from the bottom. */
export interface PdfTextCell {
  text: string;
  x: number;
  y: number;
  page: number;
  /** Width of the text in points, when the PDF gives one. */
  width?: number;
  /** True when a space came before the text in the same run. */
  spaceBefore?: boolean;
}

/** Cells that share a baseline (within a small tolerance), left to right. */
export interface PdfTextLine {
  page: number;
  y: number;
  cells: PdfTextCell[];
}

export class PdfTextError extends Error {
  constructor(
    message: string,
    readonly reason: "too_large" | "too_many_pages" | "unreadable" | "no_text",
  ) {
    super(message);
    this.name = "PdfTextError";
  }
}

export interface PdfTextOptions {
  /** Refuse files larger than this. Default 5 MB. */
  maxBytes?: number;
  /** Refuse documents with more pages than this. Default 50. */
  maxPages?: number;
  /** Read only these pages (1 is the first). Default: all of them. */
  pages?: readonly number[];
}

const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_PAGES = 50;
/** Cells whose baselines differ by at most this many points are on one line. */
const LINE_TOLERANCE = 2;

/** Reads every text cell of a PDF, in page order. Throws PdfTextError on bad input. */
export async function extractPdfCells(bytes: Uint8Array, options: PdfTextOptions = {}): Promise<PdfTextCell[]> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;
  if (bytes.byteLength > maxBytes) {
    throw new PdfTextError(`PDF is ${bytes.byteLength} bytes; the limit is ${maxBytes}.`, "too_large");
  }
  if (!startsWithPdfHeader(bytes)) {
    throw new PdfTextError("File is not a PDF (missing %PDF header).", "unreadable");
  }

  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    // pdf.js may detach the buffer it is given, so pass a copy.
    pdf = await getDocumentProxy(bytes.slice());
  } catch (error) {
    throw new PdfTextError(`PDF could not be read: ${(error as Error).message}`, "unreadable");
  }
  try {
    if (pdf.numPages > maxPages) {
      throw new PdfTextError(`PDF has ${pdf.numPages} pages; the limit is ${maxPages}.`, "too_many_pages");
    }
    const cells: PdfTextCell[] = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      if (options.pages && !options.pages.includes(pageNumber)) continue;
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      for (const item of content.items) {
        if (!("str" in item)) continue;
        const text = item.str.trim();
        if (text === "") continue;
        const x = item.transform[4];
        const y = item.transform[5];
        if (typeof x !== "number" || typeof y !== "number") continue;
        cells.push({
          text,
          x,
          y,
          page: pageNumber,
          // The run's width counts spaces at its end; the trimmed text takes its share of it.
          width: (item.width * item.str.trimEnd().length) / item.str.length,
          ...(/^\s/.test(item.str) ? { spaceBefore: true } : {}),
        });
      }
    }
    if (cells.length === 0) {
      throw new PdfTextError("PDF has no text layer (it may be a scanned image).", "no_text");
    }
    return cells;
  } finally {
    // Release pdf.js resources where the build exposes it (not every unpdf build does).
    const release = (pdf as { destroy?: () => unknown }).destroy;
    if (typeof release === "function") await release.call(pdf);
  }
}

/** Groups cells into lines: top of page first, cells left to right. Pure. */
export function groupIntoLines(cells: readonly PdfTextCell[]): PdfTextLine[] {
  const sorted = [...cells].sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x);
  const lines: PdfTextLine[] = [];
  for (const cell of sorted) {
    const last = lines.at(-1);
    if (last && last.page === cell.page && Math.abs(last.y - cell.y) <= LINE_TOLERANCE) {
      last.cells.push(cell);
    } else {
      lines.push({ page: cell.page, y: cell.y, cells: [cell] });
    }
  }
  for (const line of lines) line.cells.sort((a, b) => a.x - b.x);
  return lines;
}

/** A gap wider than this many points separates two columns of a table. */
const COLUMN_GAP = 9;
/** A gap narrower than this is kerning inside one word. */
const WORD_GAP = 0.6;

/** Bold made by printing twice: the second copy starts within this many points of the first. */
const OVERPRINT = 1;

/**
 * One line as text: columns kept apart with " | ", words with a space, pieces
 * of one word joined. Some PDFs make bold by printing the text twice, a hair
 * apart, which reads as "RReevveennuuee"; that is undone. Pure.
 */
export function lineText(line: PdfTextLine): string {
  const columns: { text: string; overprinted: boolean }[] = [];
  let last: PdfTextCell | null = null;
  for (const cell of line.cells) {
    const column = columns.at(-1);
    if (!column || !last) {
      columns.push({ text: cell.text, overprinted: false });
      last = cell;
      continue;
    }
    const again = cell.x - last.x <= OVERPRINT;
    if (again && cell.text === last.text) continue;
    const gap = last.width === undefined ? null : cell.x - (last.x + last.width);
    if (gap !== null && gap > COLUMN_GAP) {
      columns.push({ text: cell.text, overprinted: false });
    } else {
      column.text += (gap !== null && gap < WORD_GAP && !cell.spaceBefore ? "" : " ") + cell.text;
      // The first letter's second copy always starts on top of the first one.
      if (again && cell.text[0] === last.text[0]) column.overprinted = true;
    }
    last = cell;
  }
  return columns.map((c) => (c.overprinted ? c.text.split(" ").map(undouble).join(" ") : c.text)).join(" | ");
}

/** "442255" becomes "425" when every character is printed twice; anything else is left as it is. */
function undouble(word: string): string {
  const letters = Array.from(word);
  if (letters.length % 2 !== 0) return word;
  const once = letters.filter((_, i) => i % 2 === 0);
  return once.every((c, i) => c === letters[i * 2 + 1]) ? once.join("") : word;
}

function startsWithPdfHeader(bytes: Uint8Array): boolean {
  // "%PDF-" may follow a little leading junk; the spec allows it within the first 1024 bytes.
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 1024));
  return head.includes("%PDF-");
}
