import { htmlText } from "@/core/sources/html-text";
import { aroundMatch, sentences } from "./quotes";

/**
 * What a US company says it will earn, from the press release and slides
 * attached to its results (D-173): its guide, how it gets from profit to spare
 * cash, the one-off costs it names, and any word on next year. Picks lines and
 * judges nothing. Pure.
 */

export interface Exhibit {
  readonly type: string;
  readonly url: string;
}

/** The press releases and slides of a filing, from its index page. */
export function filingExhibits(indexHtml: string, indexUrl: string): Exhibit[] {
  const { lines, links } = htmlText(indexHtml, indexUrl);
  return lines.flatMap((line) => {
    const cells = line.split(" | ");
    const at = cells.findIndex((c) => /\.(html?|pdf)\b/i.test(c));
    const type = cells[at + 1];
    if (at === -1 || !type || !/^EX-99/i.test(type)) return [];
    const link = links.find((l) => l.text === cells[at]!.split(" ")[0]);
    return link ? [{ type, url: link.url }] : [];
  });
}

export interface GuidanceLines {
  /** The guide itself: its section or slides, then sentences elsewhere that give one. */
  readonly guide: readonly string[];
  readonly profitToCash: readonly string[];
  readonly oneOffCosts: readonly string[];
  readonly nextYear: readonly string[];
}

const HEADING = 110;
/** A slide arrives as one long line; so does nothing else with this many figures in it. */
const SLIDE = 260;
const SLIDE_KEPT = 1_600;
const LINE_KEPT = 420;
const MOST = { guide: 34, profitToCash: 24, oneOffCosts: 10, nextYear: 8 } as const;

const GUIDE = /\b(outlook|guidance|perspective|financial targets?)\b/i;
const FIGURE = /(\$|€|£)\s?\(?\d|\b\d[\d,.]*\s?(%|million|billion|bps\b)|\b\d[\d,.]*x\b|~\s?\$?\d/i;
const EXPECTS = /\b(expect(s|ed|ing)?|anticipat(es?|ed|ing)|guidance|outlook|forecasts?|project(s|ed)?|targets?|reaffirm\w*|rais(es|ed|ing)|lower(s|ed|ing)|narrow(s|ed|ing)|tighten\w*)\b/i;
const PERIOD = /\b(full[- ]year|fiscal|quarter|20\d\d|FY ?\d\d)\b/i;
/** Where the guide's section ends. */
const NEXT_SECTION = /^(conference call|webcast|forward[- ]looking|cautionary|about\b|non-gaap|use of non-gaap|contacts?\b|investor|media|condensed|consolidated|segment (results|information)|share repurchase|dividend|quarterly results|\W*key metrics)/i;
const LEGAL = /forward-looking statements?|without unreasonable effort|\bitem 10\(e\)|risk factors|not a guarantee|undertakes? no obligation|private securities litigation|should not be considered|webcast|dial(ing|-in)/i;
const ONE_OFF = /\b(restructuring|severance|transaction[- ]related|integration|acquisition[- ]related|legal settlements?|litigation|one-time|non-recurring|impairments?|strategic (review|initiatives?)|exit costs?)\b/i;
const CASH = /\bfree cash flow\b/i;
const PROFIT = /\badj(\.|usted)? ebitda\b/i;

const digits = (s: string) => (s.match(/\d/g) ?? []).length;
const isRow = (line: string) => line.includes(" | ");
const isSlide = (line: string) => line.length >= SLIDE && !isRow(line) && digits(line) >= 12 && !LEGAL.test(line);
const clip = (line: string, most = LINE_KEPT) => (line.length <= most ? line : `${line.slice(0, line.lastIndexOf(" ", most))}…`);

/** Where a slide's title stands: at its start or, as some are read, at its end. */
const titled = (slide: string, sign: RegExp) => sign.test(slide.slice(0, 140)) || sign.test(slide.slice(-170));

export function guidanceLines(lines: readonly string[], year: number): GuidanceLines {
  const guide = new Set<string>();
  const cash = new Set<string>();
  const costs = new Set<string>();
  const next = new Set<string>();
  const nextYear = new RegExp(`\\b(${year + 1}|FY ?'?${String(year + 1).slice(2)}|next (fiscal )?year)\\b`, "i");

  for (const [i, line] of lines.entries()) {
    if (isSlide(line)) {
      if (titled(line, GUIDE) || (GUIDE.test(line) && nextYear.test(line))) guide.add(clip(line, SLIDE_KEPT));
      else if (CASH.test(line) && /\binterest\b/i.test(line) && /\btax/i.test(line)) cash.add(clip(line, SLIDE_KEPT));
      continue;
    }
    // A short line naming the guide, with figures soon after it, opens its section.
    if (line.length <= HEADING && GUIDE.test(line) && !FIGURE.test(line)) {
      const section: string[] = [];
      for (const l of lines.slice(i + 1, i + 40)) {
        if (l.length <= HEADING && NEXT_SECTION.test(l)) break;
        if (!LEGAL.test(l)) section.push(l);
      }
      const last = section.findLastIndex((l) => FIGURE.test(l) || (isRow(l) && digits(l) > 1));
      if (last !== -1) for (const l of [line, ...section.slice(0, last + 1)]) guide.add(clip(l));
    }
    // The table that ends in free cash flow, from the profit or the operating cash it starts with.
    if (isRow(line) && CASH.test(line.split(" | ")[0]!)) {
      const before = lines.slice(Math.max(0, i - 22), i);
      const start = before.findLastIndex((l) => /^(adj(\.|usted)? ebitda|net cash (provided|from|\(used)|(net )?cash (flows? )?(provided|from) (by )?operat|operating cash flow)/i.test(l) && isRow(l));
      if (start !== -1) for (const l of [...before.slice(start), line]) if (isRow(l)) cash.add(clip(l));
    }
    if (isRow(line)) {
      if (ONE_OFF.test(line.split(" | ")[0]!) && digits(line) > 1) costs.add(clip(line));
      continue;
    }
    if (LEGAL.test(line)) continue;
    for (const said of sentences(line)) {
      const m = FIGURE.exec(said);
      if (!m) continue;
      if (nextYear.test(said) && EXPECTS.test(said)) next.add(aroundMatch(said, m.index));
      else if (EXPECTS.test(said) && PERIOD.test(said) && (GUIDE.test(said) || /\bexpects?\b|\banticipat/i.test(said))) guide.add(aroundMatch(said, m.index));
      if (ONE_OFF.test(said) && (EXPECTS.test(said) || PROFIT.test(said))) costs.add(aroundMatch(said, m.index));
    }
  }
  const first = (set: ReadonlySet<string>, most: number) => [...set].slice(0, most);
  return { guide: first(guide, MOST.guide), profitToCash: first(cash, MOST.profitToCash), oneOffCosts: first(costs, MOST.oneOffCosts), nextYear: first(next, MOST.nextYear) };
}
