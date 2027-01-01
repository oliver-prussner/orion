import { filingHits, filingUrl, type FilingSearch, type FilingSearchOptions } from "./filing-search";

/**
 * US companies something unusual just happened to, listed from SEC's own free
 * filing search (D-165): the places where shares are sold for reasons other
 * than what the business is worth. A list to read from, never a signal. Counts
 * checked on 45 days to 29 December 2026 ("Provider evaluation" workflow, part
 * `situations`).
 */

interface Rule {
  readonly what: string;
  /** Each is asked in turn and the answers put together: SEC's search is unreliable with long OR lists. */
  readonly searches: readonly Pick<FilingSearch, "words" | "forms">[];
  /** The notice has to be filed under one of these 8-K items. */
  readonly items?: readonly string[];
  /** Filed under one of these, it is about something else. */
  readonly notItems?: readonly string[];
  /** First notices only, not changes to earlier ones. */
  readonly firstOnly?: boolean;
  /** Companies without a ticker are what the list is for (a business not yet split off), rather than funds and private ones. */
  readonly unlisted?: boolean;
  /** Words count only in the notice or its press release, not in contracts attached to it. */
  readonly noticeOnly?: boolean;
  /** Leaves out investment funds, which SEC gives no line of business, and shells listed to buy one (6770). */
  readonly notFunds?: boolean;
}

export const FILED_SITUATIONS = {
  spin_off_registered: { what: "A business about to be split off and listed on its own (Form 10)", searches: [{ forms: ["10-12B", "20FR12B"] }], unlisted: true },
  spin_off_planned: {
    what: "A company says it plans to split itself or spin off a business",
    searches: [{ words: '"plan to separate"', forms: ["8-K"] }, { words: '"intention to separate"', forms: ["8-K"] }, { words: '"tax-free spin-off"', forms: ["8-K"] }, { words: '"intends to spin off"', forms: ["8-K"] }],
    noticeOnly: true,
  },
  activist_stake: { what: "A holder of 5% or more who may want a say, first notice (Schedule 13D)", searches: [{ forms: ["SCHEDULE 13D"] }], firstOnly: true, notFunds: true },
  bankruptcy: { what: "Bankruptcy filings and court-approved plans (8-K item 1.03)", searches: [{ words: '"Item 1.03"', forms: ["8-K"] }], items: ["1.03"], unlisted: true },
  left_bankruptcy: {
    what: "Companies that say they left Chapter 11",
    searches: [{ words: '"emergence from chapter 11"', forms: ["8-K"] }, { words: '"emerged from chapter 11"', forms: ["8-K"] }, { words: '"plan became effective" "chapter 11"', forms: ["8-K"] }],
    // Companies going in say how they expect to come out; only those coming out cancel or issue shares.
    items: ["3.02", "3.03", "5.01", "5.03"],
    unlisted: true,
    noticeOnly: true,
  },
  unit_sold: {
    what: "A finished sale of a business (8-K item 2.01), leaving out companies that were themselves taken over",
    searches: [{ words: '"Item 2.01" "completed the sale"', forms: ["8-K"] }, { words: '"Item 2.01" divestiture', forms: ["8-K"] }, { words: '"Item 2.01" "closing of the sale"', forms: ["8-K"] }, { words: '"Item 2.01" "consummated the sale"', forms: ["8-K"] }, { words: '"Item 2.01" "previously announced sale"', forms: ["8-K"] }],
    items: ["2.01"],
    notItems: ["5.01"],
  },
  unit_closed: { what: "A plan to close or shrink part of the business (8-K item 2.05)", searches: [{ words: '"Item 2.05"', forms: ["8-K"] }], items: ["2.05"] },
  new_listing: {
    what: "A company's first sale of shares to the public, from its final prospectus (424B4), without blank-cheque companies",
    // Named by kind of share: a listed company that sells warrants says there is no public market for those.
    searches: ["common stock", "class A common stock", "ordinary shares", "class A ordinary shares", "ADSs", "common shares", "shares"].map((kind) => ({ words: `"no public market for our ${kind}" "initial public offering"`, forms: ["424B4"] })),
    unlisted: true,
    notFunds: true,
  },
  rights_issue: { what: "Shares offered to existing holders (this one misses many)", searches: [{ words: '"rights offering" "subscription price"', forms: ["8-K"] }, { words: '"rights offering" "basic subscription"', forms: ["424B1", "424B2", "424B3", "424B4", "424B5"] }], noticeOnly: true, notFunds: true },
  buyback_offer: { what: "A company offering to buy its own shares at a set price (Schedule TO)", searches: [{ forms: ["SC TO-I"] }], firstOnly: true, notFunds: true },
} as const satisfies Record<string, Rule>;

export type FiledSituation = keyof typeof FILED_SITUATIONS;
export const FILED_SITUATION_KINDS = Object.keys(FILED_SITUATIONS) as [FiledSituation, ...FiledSituation[]];

/** SEC gives 100 documents a page. */
const PAGE = 100;
const MAX_PAGES = 10;
const BETWEEN_MS = 250;

export interface SituationCompany {
  /** Without leading zeros. */
  readonly cik: string;
  readonly name: string;
  /** As SEC writes them; empty when it has none. */
  readonly tickers: readonly string[];
  readonly filed: string;
  readonly form: string;
  readonly items: readonly string[];
  readonly url: string;
  /** Who filed it, when that is somebody else (a stake). */
  readonly by: readonly string[];
  /** Filings of this kind in the period. */
  readonly filings: number;
}

/** A person's own trust or estate now and then files the form for a new listing. Property companies and business trusts stay. */
const FAMILY_TRUST = /\blife estate\b|(?<!\breal )\bestate (&|and) trust\b|\bestate of\b|\b(family|living|revocable|irrevocable) trust\b/i;
const PARTY = /^(.*?)\s*(?:\(([^()]+)\)\s*)?\(CIK \d+\)$/;

/** "EXAMPLE CO  (EXC, EXCW)  (CIK 0000012345)" taken apart. */
export function party(text: string): { name: string; tickers: string[] } {
  const clean = text.replace(/\s+/g, " ").trim();
  const m = PARTY.exec(clean);
  if (!m) return { name: clean, tickers: [] };
  const tickers = m[2]?.split(",").map((t) => t.trim()) ?? [];
  // Brackets can also belong to the name: "Example Holdings (Bermuda)".
  return tickers.every((t) => /^[A-Z0-9][A-Z0-9.-]{0,9}$/.test(t)) ? { name: m[1]!, tickers } : { name: `${m[1]} (${m[2]})`, tickers: [] };
}

/** One row a company, newest notice first. `cutShort`: SEC had more than was read. */
export async function filedSituations(kind: FiledSituation, from: string, to: string, options: FilingSearchOptions = {}): Promise<{ companies: SituationCompany[]; cutShort: boolean }> {
  const rule: Rule = FILED_SITUATIONS[kind];
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const patient = { tries: 4, ...options };
  const filings = new Map<string, Omit<SituationCompany, "filings">>();
  let cutShort = false;
  for (const search of rule.searches) {
    for (let page = 0; ; page++) {
      const hits = await filingHits({ ...search, from, to, offset: page * PAGE }, patient);
      for (const { _id, _source: s } of hits.hits) {
        const form = s.form ?? "";
        const items = s.items ?? [];
        if (rule.firstOnly && form.endsWith("/A")) continue;
        if (rule.items && !rule.items.some((i) => items.includes(i))) continue;
        if (rule.notItems?.some((i) => items.includes(i))) continue;
        if (rule.notFunds && s.sics && s.sics.every((sic) => sic === "6770" || sic === "0000")) continue;
        if (rule.noticeOnly && /^EX-(?!99)/.test(s.file_type ?? "")) continue;
        // The company comes first, then whoever filed about it.
        const [about, ...others] = s.display_names.map(party);
        if (!about || (!rule.unlisted && about.tickers.length === 0) || FAMILY_TRUST.test(about.name)) continue;
        if (filings.has(s.adsh)) continue;
        filings.set(s.adsh, { cik: String(Number(s.ciks[0])), name: about.name, tickers: about.tickers, filed: s.file_date, form, items, url: filingUrl(_id, s.ciks[0]!, s.adsh), by: others.map((o) => o.name) });
      }
      await wait(BETWEEN_MS);
      if ((page + 1) * PAGE >= hits.total.value || hits.hits.length === 0) break;
      if (page + 1 === MAX_PAGES) {
        cutShort = true;
        break;
      }
    }
  }
  const byCompany = new Map<string, SituationCompany>();
  for (const f of [...filings.values()].toSorted((a, b) => b.filed.localeCompare(a.filed))) {
    const known = byCompany.get(f.cik);
    byCompany.set(f.cik, known ? { ...known, filings: known.filings + 1 } : { ...f, filings: 1 });
  }
  return { companies: [...byCompany.values()], cutShort };
}
