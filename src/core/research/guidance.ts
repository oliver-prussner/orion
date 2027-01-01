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
  /** The year the guide is for: the one its sentences name most. */
  readonly guideYear: number;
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
/** One sentence can give the guide for sales, profit and earnings a share. */
const GUIDE_KEPT = 900;
const MOST = { guide: 34, profitToCash: 24, oneOffCosts: 10, nextYear: 8 } as const;

const GUIDE = /\b(outlook|guidance|perspective|financial targets?)\b/i;
const FIGURE = /(\$|€|£)\s?\(?\d|\b\d[\d,.]*\s?(%|million|billion|bps\b)|\b\d[\d,.]*x\b|~\s?\$?\d/i;
const EXPECTS = /\b(expect(s|ed|ing)?|anticipat(es?|ed|ing)|guidance|outlook|forecasts?|project(s|ed)?|targets?|reaffirm\w*|rais(es|ed|ing)|lower(s|ed|ing)|narrow(s|ed|ing)|tighten\w*)\b/i;
const PERIOD = /\b(full[- ]year|fiscal|quarter|20\d\d|FY ?\d\d)\b/i;
/** Where the guide's section ends. */
const NEXT_SECTION = /^((results|performance|financial|operating|business) highlights|conference call|webcast|forward[- ]looking|cautionary|about\b|non-gaap|use of non-gaap|contacts?\b|investor|media|condensed|consolidated|segment (results|information)|share repurchase|dividend|quarterly results|\W*key metrics)/i;
const LEGAL = /forward-looking statements?|without unreasonable effort|\bitem 10\(e\)|risk factors|not a guarantee|undertakes? no obligation|private securities litigation|should not be considered|webcast|dial(ing|-in)|all rights reserved|further clarification/i;
const ONE_OFF = /\b(restructuring|severance|transaction[- ]related|integration|acquisition[- ]related|legal settlements?|litigation|one-time|non-recurring|impairments?|strategic (review|initiatives?)|exit costs?)\b/i;
/** Rows that name such a cost only to leave it out, or that hold ordinary costs beside it. */
const NOT_A_COST = /\bexclud|\bbefore\b|depreciation|^selling\b/i;
const CASH = /\bfree cash flow\b/i;
const PROFIT = /\badj(\.|usted)? ebitda\b/i;

/** A forecast set out line by line, as "Forecasted capital expenditures | (215)". Not "Expected volatility", which values staff options. */
const FORECAST_ROW = /^(forecasted|projected|expected|estimated) (full[- ]year )?(gaap )?((net )?cash (flows? )?(provided|from)|(adjusted )?free cash|operating cash|capital expenditures?|(net )?(sales|revenues?|income)|adj|ebitda|(diluted )?earnings)/i;
/** The result held against an old guide, as "at the top of its previously issued guidance range": not a guide. */
const AGAINST_OLD_GUIDE = /\b(previously (issued|announced|provided|given|communicated)|prior|earlier|exceed\w*|surpass\w*|(above|within|at|near|beat|topped|ahead of|in line with|(top|high|low|upper|lower|mid)\w*([- ]?(end|half|point))? of)( \w+){0,3})\b.{0,60}\bguidance\b/i;
const LOOKS_AHEAD = /\b(expects?|expecting|(is|are|be) expected|anticipat\w+|forecasts?|projects|targets|reaffirm\w*|rais(e|es|ed|ing)|lower(s|ed|ing)|narrow(s|ed|ing)|tighten\w*|updat(es?|ed|ing)|increas(es|ed|ing) (its|our|the)|reduc(es|ed|ing) (its|our|the)|will)\b/i;

/** A section title set in capitals, as "CAPITAL ALLOCATION". */
const isCapitals = (line: string) => /[A-Z]{3}.* .*[A-Z]{3}/.test(line) && !/[a-z]{2}/.test(line);

const digits = (s: string) => (s.match(/\d/g) ?? []).length;
const isRow = (line: string) => line.includes(" | ");
/** A paragraph on how the quarter went against its guide reads like a slide: long, with many figures. */
const isPastParagraph = (line: string) => /[.”"]$/.test(line) && sentences(line).length > 2 && AGAINST_OLD_GUIDE.test(line) && !LOOKS_AHEAD.test(line);
/** Legal words stand on slides full of figures too. */
const isSlide = (line: string) => line.length >= SLIDE && !isRow(line) && digits(line) >= (LEGAL.test(line) ? 40 : 14) && sentences(line).length * 90 < line.length && !isPastParagraph(line);
const clip = (line: string, most = LINE_KEPT) => (line.length <= most ? line : `${line.slice(0, line.lastIndexOf(" ", most))}…`);

/** A slide's title stands at its start or, as some are read, at its end; one that names the guide twice is about it too. */
const isGuideSlide = (slide: string) => GUIDE.test(slide.slice(0, 140)) || GUIDE.test(slide.slice(-170)) || (slide.match(new RegExp(GUIDE.source, "gi")) ?? []).length > 1;

/** A title over the guide, and not a headline about it or a sentence. */
const isGuideHeading = (line: string) => line.length <= 80 && GUIDE.test(line) && !AGAINST_OLD_GUIDE.test(line) && !/^[•◦■–\-]|[.;]$|\b(raises?|updates?|reports?|announces?|releases?|narrows?|lowers?|reaffirms?|reconcil\w+|we|our|and (raises|updates))\b/i.test(line);
const isGuideRow = (line: string) => isRow(line) && line.length <= 260 && /\b(outlook|guidance|forecast|targets?)\b/i.test(line) && !/reconcil|;$/i.test(line);
/** Lines of plain text in a row before a table is over. */
const TABLE_ENDS_AFTER = 2;

/** The rows under one that names the guide, such as "Metric | Current full year outlook". */
function tableFrom(lines: readonly string[], at: number): string[] {
  const out: string[] = [];
  let plain = 0;
  for (const l of lines.slice(at, at + 26)) {
    plain = isRow(l) ? 0 : plain + 1;
    if (plain === TABLE_ENDS_AFTER || LEGAL.test(l) || l.length > LINE_KEPT) break;
    out.push(l);
  }
  return out.slice(0, out.findLastIndex(isRow) + 1);
}

/** The dates over a table, as "Three months ended September 30, 2026" or "Q3 2026". */
const TABLE_PERIOD = /\b(months|quarter|year)s? end(ed|ing)\b|\b(january|february|march|april|may|june|july|august|september|october|november|december) \d{1,2},? (\| )?20\d\d\b|\bQ[1-4]\b.{0,4}\b(20)?\d\d\b/i;
/** A figure given as a range, as a guide mostly is. */
const RANGE = /\d\s?(%|million|billion)?\s?(-|–|—|to|and)\s?(US)?[$€£]?\s?\d/i;

/** What a guide is about. A long report also expects approvals, openings and trials. */
const MEASURE = /\b(sales|revenues?|turnover|profit|earnings|eps|ebitda?|margins?|cash flow|income|growth)\b/i;

/** The fiscal year the guide is for: the one its sentences name most. */
function guideYear(lines: readonly string[], filed: number): number {
  const votes = new Map<number, number>();
  for (const line of lines) {
    if (!EXPECTS.test(line) || LEGAL.test(line) || !(GUIDE.test(line) || MEASURE.test(line))) continue;
    for (const [, long, short] of line.matchAll(/\b(?:(20\d\d)|FY ?'?(\d\d))\b/g)) {
      const year = long ? Number(long) : 2000 + Number(short);
      if (year >= filed && year <= filed + 1) votes.set(year, (votes.get(year) ?? 0) + 1);
    }
  }
  return (votes.get(filed + 1) ?? 0) > (votes.get(filed) ?? 0) ? filed + 1 : filed;
}

/** Sentences a release breaks over two lines, put back together. */
function mended(lines: readonly string[]): string[] {
  const out: string[] = [];
  for (const line of lines) {
    const last = out.at(-1);
    const broken = last !== undefined && last.length >= 60 && last.length + line.length <= 1_500 && !isRow(last) && !isRow(line) && /[a-z,]$/.test(last) && /^[a-z]{2,}/.test(line);
    if (broken) out[out.length - 1] = `${last} ${line}`;
    else out.push(line);
  }
  return out;
}

export function guidanceLines(asRead: readonly string[], filedIn: number): GuidanceLines {
  const lines = mended(asRead);
  const year = guideYear(lines, filedIn);
  const guide = new Set<string>();
  const cash = new Set<string>();
  const costs = new Set<string>();
  const next = new Set<string>();
  /** The same cost comes back in each table: its first row is enough. */
  const named = new Set<string>();
  const nextYear = new RegExp(`\\b(${year + 1}|FY ?'?${String(year + 1).slice(2)}|next (fiscal )?year)\\b`, "i");

  for (const [i, line] of lines.entries()) {
    // One long sentence full of figures looks like a slide.
    let prose = false;
    if (isSlide(line)) {
      if (isGuideSlide(line) || (GUIDE.test(line) && nextYear.test(line))) guide.add(clip(line, SLIDE_KEPT));
      else if (CASH.test(line) && ((/\binterest\b/i.test(line) && /\btax/i.test(line)) || (/\boperating activities\b/i.test(line) && /\bcapital expenditures\b|\bproperty\b/i.test(line)))) cash.add(clip(line, SLIDE_KEPT));
      else if (/[.”"]$/.test(line)) prose = true;
      if (!prose) continue;
    }
    if (isGuideRow(line)) for (const l of tableFrom(lines, i)) guide.add(clip(l));
    if (isRow(line) && FORECAST_ROW.test(line) && digits(line) > 1) guide.add(clip(line));
    // A title naming the guide, with figures soon after it, opens its section.
    if (!isRow(line) && isGuideHeading(line)) {
      const section: string[] = [];
      for (const l of lines.slice(i + 1, i + 40)) {
        if (!isRow(l) && l.length <= HEADING && (NEXT_SECTION.test(l) || (isCapitals(l) && !GUIDE.test(l) && section.some((s) => FIGURE.test(s))))) break;
        if (!LEGAL.test(l)) section.push(l);
      }
      const last = section.findLastIndex((l) => FIGURE.test(l) || (isRow(l) && digits(l) > 1));
      if (last !== -1) for (const l of [line, ...section.slice(0, last + 1)]) guide.add(clip(l));
    }
    // The table that ends in free cash flow, from the profit or the operating cash it starts with.
    if (isRow(line) && CASH.test(line.split(" | ")[0]!)) {
      const before = lines.slice(Math.max(0, i - 22), i);
      const start = before.findLastIndex((l) => /^((forecasted|projected|expected|estimated) (gaap )?)?(adj(\.|usted)? ebitda|net cash (provided|from|\(used)|(net )?cash (flows? )?(provided|from) (by )?operat|operating cash flow)/i.test(l) && isRow(l));
      if (start !== -1) {
        // Old tables can hide behind a slide's picture, so the table's own period goes with it.
        const period = before.slice(0, start).findLast((l) => l.length <= LINE_KEPT && TABLE_PERIOD.test(l));
        for (const l of [...(period ? [period] : []), ...before.slice(start).filter(isRow), line]) cash.add(clip(l));
      }
    }
    const cells = line.split(" | ");
    if (isRow(line) && ONE_OFF.test(cells[0]!) && !NOT_A_COST.test(cells[0]!) && cells[0]!.length < HEADING && digits(line) > 1 && !named.has(cells[0]!)) {
      named.add(cells[0]!);
      costs.add(clip(line));
    }
    const quoted = guide.has(clip(line));
    // Some releases set their text in a table.
    let saidGuide = false;
    for (const said of cells.filter((c) => !isRow(line) || c.length > 200).flatMap(sentences)) {
      // The rest of a guide can follow without naming the year or the word again: "EBITDA of $500 to $535 million."
      const goesOn = saidGuide && MEASURE.test(said) && RANGE.test(said) && !AGAINST_OLD_GUIDE.test(said);
      saidGuide = false;
      if (LEGAL.test(said)) continue;
      const m = FIGURE.exec(said);
      if (!m) continue;
      if (nextYear.test(said) && EXPECTS.test(said)) next.add(aroundMatch(said, m.index));
      else if (AGAINST_OLD_GUIDE.test(said) && !LOOKS_AHEAD.test(said)) continue;
      else if (!quoted && goesOn) {
        guide.add(said.length <= GUIDE_KEPT ? said : aroundMatch(said, m.index));
        saidGuide = true;
      } else if (!quoted && EXPECTS.test(said) && PERIOD.test(said) && (GUIDE.test(said) || /\bexpects?\b|\b(is|are) expected\b|\banticipat/i.test(said))) {
        guide.add(said.length <= GUIDE_KEPT ? said : aroundMatch(said, m.index));
        saidGuide = true;
      }
      if (ONE_OFF.test(said) && (EXPECTS.test(said) || PROFIT.test(said))) costs.add(aroundMatch(said, m.index));
    }
  }
  // Page numbers and rules between lines say nothing.
  // A bullet can come back whole after it was cut.
  const core = (l: string) => l.replace(/^[…•◦■\s]+|…$/g, "");
  const first = (set: ReadonlySet<string>, most: number) => [...set].filter((l, _, all) => (isRow(l) || /[a-z]{2}/i.test(l)) && !(l.length > HEADING && all.some((o) => o.length > l.length && o.includes(core(l))))).slice(0, most);
  return { guideYear: year, guide: first(guide, MOST.guide), profitToCash: first(cash, MOST.profitToCash), oneOffCosts: first(costs, MOST.oneOffCosts), nextYear: first(next, MOST.nextYear) };
}
