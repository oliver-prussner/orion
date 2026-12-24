/**
 * Report tone (ollie's early-signal list, 2026-12-25): how often a company's
 * report uses cautious words, so a rise against the same report a year
 * earlier can be flagged before the numbers turn. Orion's own short word list
 * (not a licensed dictionary), counted on the words `filingWords` gives
 * (core/research/filing-wording), so each report is downloaded and cleaned
 * once. Pure and deterministic: no model reads the report here. Rates are
 * word frequencies, not money, so plain numbers are fine.
 */

/** Cautious words and phrases, each counted as one hit. */
export const CAUTIOUS_TERMS: readonly string[] = [
  "headwind",
  "headwinds",
  "uncertain",
  "uncertainty",
  "uncertainties",
  "challenging",
  "challenges",
  "litigation",
  "lawsuit",
  "lawsuits",
  "adverse",
  "adversely",
  "decline",
  "declined",
  "declines",
  "declining",
  "weakness",
  "weaker",
  "slowdown",
  "downturn",
  "impairment",
  "impairments",
  "restructuring",
  "deteriorate",
  "deteriorated",
  "deterioration",
  "difficult",
  "shortfall",
  "delayed",
  "default",
  "covenant",
  "going concern",
  "material weakness",
];

/** Phrases that matter on their own: newly present, they are a red flag whatever the rate. */
export const SEVERE_TERMS: readonly string[] = ["going concern", "material weakness"];

export interface ReportTone {
  /** Words in the report. */
  readonly words: number;
  /** Hits of CAUTIOUS_TERMS. A phrase's words also count as single words where those are listed ("weakness"). */
  readonly cautious: number;
  /** Hits by term, only terms that appear. */
  readonly terms: Readonly<Record<string, number>>;
}

/** Counts the cautious terms in a report's words (lower case, as `filingWords` gives them). */
export function reportTone(words: readonly string[]): ReportTone {
  const single = new Set(CAUTIOUS_TERMS.filter((t) => !t.includes(" ")));
  const phrases = CAUTIOUS_TERMS.filter((t) => t.includes(" ")).map((t) => t.split(" "));
  const terms: Record<string, number> = {};
  const hit = (term: string) => (terms[term] = (terms[term] ?? 0) + 1);
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (single.has(w)) hit(w);
    for (const p of phrases) if (p[0] === w && p.every((part, k) => words[i + k] === part)) hit(p.join(" "));
  }
  return { words: words.length, cautious: Object.values(terms).reduce((a, b) => a + b, 0), terms };
}

/** Reports shorter than this are not compared. */
export const MIN_WORDS = 2000;

/** Cautious hits per 10,000 words, to two places; null for a report too short to compare. */
export function cautiousRate(t: ReportTone): number | null {
  if (t.words < MIN_WORDS) return null;
  return Math.round((t.cautious / t.words) * 10_000 * 100) / 100;
}

/** A rise worth flagging: at least this many more hits per 10,000 words and this share higher. */
export const RISE_POINTS = 5;
export const RISE_SHARE = 0.25;

export interface ToneShift {
  /** Cautious hits per 10,000 words in the earlier and the new report. */
  readonly before: number;
  readonly after: number;
  /** Whether the rate rose by both RISE_POINTS and RISE_SHARE. */
  readonly rose: boolean;
  /** Terms that rose most, largest rise first (at most five). */
  readonly rising: readonly { term: string; before: number; after: number }[];
  /** Severe phrases present now and absent before. */
  readonly newSevere: readonly string[];
}

/**
 * Compares a report with the same report a year earlier. Null when the tone
 * did not rise enough and no severe phrase appeared, or a report is too short
 * to compare.
 */
export function toneShift(previous: ReportTone, latest: ReportTone): ToneShift | null {
  const before = cautiousRate(previous);
  const after = cautiousRate(latest);
  if (before === null || after === null) return null;
  const newSevere = SEVERE_TERMS.filter((t) => (latest.terms[t] ?? 0) > 0 && (previous.terms[t] ?? 0) === 0);
  const rose = after - before >= RISE_POINTS && after >= before * (1 + RISE_SHARE);
  if (!rose && newSevere.length === 0) return null;
  const per10k = (n: number, words: number) => (n / words) * 10_000;
  const rising = Object.keys({ ...previous.terms, ...latest.terms })
    .map((term) => ({ term, before: previous.terms[term] ?? 0, after: latest.terms[term] ?? 0 }))
    .map((r) => ({ ...r, rise: per10k(r.after, latest.words) - per10k(r.before, previous.words) }))
    .filter((r) => r.rise > 0)
    .sort((a, b) => b.rise - a.rise || a.term.localeCompare(b.term))
    .slice(0, 5)
    .map(({ term, before: b, after: a }) => ({ term, before: b, after: a }));
  return { before, after, rose, rising, newSevere };
}
