/**
 * How much a company changed the wording of its report since the same report a
 * year earlier (D-056). Cohen, Malloy and Nguyen ("Lazy Prices", NBER w25084)
 * found that US companies that change little go on to do better than those that
 * change a lot, with most changes being bad news. Pure text maths: word counts
 * only, numbers left out, no reading of meaning.
 */

/** Reports shorter than this many words are not compared: usually a cover page with the report in an exhibit. */
export const MIN_WORDS = 3000;

const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Removes every `open`...`close` block without a backtracking pattern; the last one may be unclosed. */
function withoutBlocks(html: string, tag: string, keep: (block: string) => boolean = () => false): string {
  const lower = html.toLowerCase();
  const open = `<${tag}`;
  const close = `</${tag}>`;
  let out = "";
  let at = 0;
  for (;;) {
    const start = lower.indexOf(open, at);
    if (start < 0) return out + html.slice(at);
    // "<table" must not match "<tablefoo".
    if (/[a-z0-9:]/.test(lower[start + open.length] ?? "")) {
      out += html.slice(at, start + open.length);
      at = start + open.length;
      continue;
    }
    const end = lower.indexOf(close, start);
    const stop = end < 0 ? html.length : end + close.length;
    const block = html.slice(start, stop);
    out += html.slice(at, start) + (keep(block) ? block : " ");
    at = stop;
  }
}

const stripTags = (html: string) => html.replace(/<[^<>]*>/g, " ");

/** A table of figures: more than 15% digits among its letters and digits (the study's rule). Layout tables of text stay. */
function isTextTable(block: string): boolean {
  const text = stripTags(block);
  const digits = text.match(/\d/g)?.length ?? 0;
  const letters = text.match(/[a-z]/gi)?.length ?? 0;
  return digits + letters > 0 && digits / (digits + letters) <= 0.15;
}

/** The words of a filing's main document, lower case, without markup, tables of figures or numbers. */
export function filingWords(html: string): string[] {
  let text = withoutBlocks(html, "script");
  text = withoutBlocks(text, "style");
  text = withoutBlocks(text, "ix:header");
  text = withoutBlocks(text, "table", isTextTable);
  text = stripTags(text)
    .replace(/&#(\d{1,7});/g, (_, n: string) => (Number(n) <= 0x10ffff ? String.fromCodePoint(Number(n)) : " "))
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, n: string) => (parseInt(n, 16) <= 0x10ffff ? String.fromCodePoint(parseInt(n, 16)) : " "))
    .replace(/&([a-z]+);/gi, (_, n: string) => ENTITIES[n.toLowerCase()] ?? " ")
    .replace(/[\u2018\u2019]/g, "'");
  return text.toLowerCase().match(/[a-z]+(?:'[a-z]+)?/g) ?? [];
}

export interface WordingChange {
  /** Likeness of the word counts: 1 is the same mix of words. */
  readonly cosine: number;
  /** Shared words out of all different words used. */
  readonly jaccard: number;
  readonly words: number;
  readonly wordsBefore: number;
}

function counts(words: readonly string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const w of words) out.set(w, (out.get(w) ?? 0) + 1);
  return out;
}

/** Compares two reports; null when either is too short to compare. */
export function compareWording(now: readonly string[], before: readonly string[]): WordingChange | null {
  if (now.length < MIN_WORDS || before.length < MIN_WORDS) return null;
  const [a, b] = [counts(now), counts(before)];
  let dot = 0;
  let shared = 0;
  for (const [word, n] of a) {
    const m = b.get(word);
    if (m === undefined) continue;
    dot += n * m;
    shared += 1;
  }
  const norm = (m: Map<string, number>) => Math.sqrt([...m.values()].reduce((s, n) => s + n * n, 0));
  return { cosine: dot / (norm(a) * norm(b)), jaccard: shared / (a.size + b.size - shared), words: now.length, wordsBefore: before.length };
}

/** The report to compare with: same form, reporting a period that ended about a year earlier. */
export function yearEarlier<T extends { form: string; reportDate: string | null }>(filing: T, filings: readonly T[]): T | null {
  if (!filing.reportDate) return null;
  const days = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;
  const end = days(filing.reportDate);
  let best: { filing: T; off: number } | null = null;
  for (const f of filings) {
    if (f.form !== filing.form || !f.reportDate) continue;
    const off = Math.abs(end - days(f.reportDate) - 365);
    if (off <= 20 && (!best || off < best.off)) best = { filing: f, off };
  }
  return best?.filing ?? null;
}

/**
 * A report changed a lot when both measures fall at or under these values: the
 * most changed fifth, as in the study. Measured on 2026-12-24 over 98 annual and
 * 101 quarterly reports of companies spread evenly over SEC's list of listed
 * ones ("Provider evaluation" workflow, part `wording`). At the 20th percentile
 * annual reports had 0.9979 and 0.849, quarterly ones 0.9908 and 0.704.
 */
export const WORDING_CUTOFFS: Readonly<Record<"10-K" | "10-Q", { readonly cosine: number; readonly jaccard: number }>> = {
  "10-K": { cosine: 0.998, jaccard: 0.85 },
  "10-Q": { cosine: 0.991, jaccard: 0.7 },
};

export function changedALot(form: "10-K" | "10-Q", c: WordingChange): boolean {
  return c.cosine <= WORDING_CUTOFFS[form].cosine && c.jaccard <= WORDING_CUTOFFS[form].jaccard;
}
