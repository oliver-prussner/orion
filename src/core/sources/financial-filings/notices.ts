import { toDecimal, type Decimal } from "@/core/finance";

/**
 * Reads the two ASX ownership notices from FinancialFilings' text of the
 * document (D-058): the Appendix 3Y (a director's interest changed) and the
 * substantial holding notice (Forms 603 and 604, and the notice that replaces
 * them from December 2026). The layouts vary and some tables arrive as running
 * text, so anything that is not plain is returned as unreadable with the
 * reason, never guessed.
 */

export interface Unreadable {
  readonly status: "unreadable";
  readonly reason: string;
}

const unreadable = (reason: string): Unreadable => ({ status: "unreadable", reason });

/** Text without the markdown: no bold, tags, footnote marks or page markers. Table bars and line ends stay. */
function plain(markdown: string): string {
  return markdown
    .replace(/<!--.*?-->/gs, " ")
    .replace(/<sup>.*?<\/sup>/gs, " ")
    .replace(/<[^<>]{1,40}>/g, " ")
    .replace(/\\\(.*?\\\)/g, " ")
    .replace(/[*_#>\\]/g, "")
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, "")
    .replace(/[’‘]/g, "'")
    .replace(/[^\S\n]+/g, " ");
}

/** One line of text: table bars and line ends become spaces. */
const flat = (text: string) => text.replace(/\|(\s*-{3,}\s*\|)+/g, " ").replace(/[|\s]+/g, " ").trim();

const cellsOf = (line: string) => line.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|").map((c) => c.trim());

/** The text after the first label and before the earliest of the next ones. */
function between(text: string, from: RegExp, to: readonly RegExp[]): string | null {
  const start = from.exec(text);
  if (!start) return null;
  const rest = text.slice(start.index + start[0].length);
  const ends = to.map((r) => rest.search(r)).filter((i) => i >= 0);
  return ends.length === 0 ? null : rest.slice(0, Math.min(...ends)).trim();
}

// --- Appendix 3Y -------------------------------------------------------------

export interface DirectorNotice {
  readonly status: "read";
  readonly director: string;
  /** "buy" or "sell" for shares traded on market; "other" for grants, plans, off-market moves and mixed notices. */
  readonly side: "buy" | "sell" | "other";
  /** What was paid or received in Australian dollars, for trades on market only; decimal text. */
  readonly valueAud: string | null;
  readonly nature: string;
}

const BOILERPLATE_3Y = [
  /\+? ?See chapter 19 for defined terms\.?/gi,
  /Appendix 3Y Change of Director's Interest Notice/gi,
  /Appendix 3Y Page \d+/gi,
  /\bPage \d+\b/g,
  /\b01\/01\/2011\b/g,
  /Note: ?If consideration is non-cash, provide details and (an )?estimated valuation/gi,
  // The form's own example names an on-market trade, so it must go before the answer is read.
  /Example: ?on-market trade.{0,200}?participation in (-? ?back buy|buy ?-? ?back|a buy ?-? ?back)/gi,
];

const NUMBER = /\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g;
const numbersIn = (text: string) => (text.match(NUMBER) ?? []).map((n) => toDecimal(n.replace(/,/g, "")));
const DATES = /\b\d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{4}\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/gi;

/** How many shares changed hands: one number, or a stated total that its parts add up to. Null when it isn't plain. */
function sharesIn(quantity: string): Decimal | null {
  const found = numbersIn(quantity.replace(DATES, " "));
  if (found.length === 1) return found[0]!;
  const last = found.at(-1);
  if (found.length < 3 || !last || !/\btotal\b/i.test(quantity)) return null;
  return found.slice(0, -1).reduce((sum, n) => sum.plus(n), toDecimal(0)).eq(last) ? last : null;
}
const isNil = (text: string) => !/[1-9]/.test(text);

/** ASX shares never trade below a tenth of a cent, so an amount under this per share is a price, not a total. */
const LOWEST_PRICE = "0.001";

/** What a trade was worth in Australian dollars, or null when the notice does not say so plainly. */
export function considerationAud(text: string, quantity: string): string | null {
  if (/US\$|USD|NZ\$|NZD|C\$|CAD|£|€|GBP|EUR/i.test(text)) return null;
  const amounts = [...text.matchAll(/\$ ?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)([^$]{0,40})/g)].map((m) => ({
    value: toDecimal(m[1]!.replace(/,/g, "")),
    each: /^ ?(\(?(average|avg)[^)]*\)? ?)?(per|each|a share|\/)/i.test(m[2]!),
  }));
  const shares = sharesIn(quantity);
  const isPrice = (a: (typeof amounts)[number]) => a.each || (shares !== null && a.value.lt(shares.times(LOWEST_PRICE)));
  const totals = amounts.filter((a) => !isPrice(a));
  const prices = amounts.filter(isPrice);
  if (totals.length === 1) {
    const total = totals[0]!.value;
    // A total and a price must agree, or one of them was misread.
    if (prices.length === 1 && shares !== null && prices[0]!.value.times(shares).minus(total).abs().gt(total.times("0.05"))) return null;
    return total.toFixed(2);
  }
  if (totals.length === 0 && prices.length === 1 && shares !== null) return prices[0]!.value.times(shares).toFixed(2);
  return null;
}

/** Every director's change in one release; companies sometimes lodge several forms together. */
export function readDirectorNotices(markdown: string): (DirectorNotice | Unreadable)[] {
  let text = flat(plain(markdown));
  if (!/Appendix 3Y/i.test(text)) return [unreadable("not an Appendix 3Y")];
  for (const b of BOILERPLATE_3Y) text = text.replace(b, " ");
  text = text.replace(/\s+/g, " ");
  const forms = text.split(/Name of Director:?/i).slice(1);
  return forms.length === 0 ? [unreadable("no director named")] : forms.map(readDirectorForm);
}

function readDirectorForm(form: string): DirectorNotice | Unreadable {
  const director = /^\s*(.{3,80}?)\s*Date of last notice/i.exec(form)?.[1];
  if (!director) return unreadable("no director named");
  const part2 = form.search(/Part 2/i);
  const part1 = `${part2 < 0 ? form : form.slice(0, part2)} END`;
  const LABELS = { acquired: /Number acquired:?/i, disposed: /Number disposed:?/i, value: /Value ?\/ ?Consideration:?/i, after: /No\. of securities held after ?change:?/i, nature: /Nature of change:?/i };
  const klass = between(part1, /\bClass\b:?/, [LABELS.acquired]);
  const acquired = between(part1, LABELS.acquired, [LABELS.disposed]);
  const disposed = between(part1, LABELS.disposed, [LABELS.value]);
  const value = between(part1, LABELS.value, [LABELS.after]);
  const nature = between(part1, LABELS.nature, [/END$/]);
  if (klass === null || acquired === null || disposed === null || value === null || !nature) return unreadable("a field of the form is missing");
  const other = { status: "read", director, side: "other", valueAud: null, nature: nature.slice(0, 300) } as const;
  const shares = !/\b(rights?|options?|warrants?|notes?|bonds?)\b/i.test(`${klass} ${acquired} ${disposed}`);
  const onMarket = /\bon[- ]?market\b/i.test(nature) && !/off[- ]?market|exercise|vest|reinvest|\bDRP\b|issue|placement|entitlement|employee|incentive|salary|\bplan\b|\btransfer|no change in/i.test(nature);
  if (!shares || !onMarket || isNil(acquired) === isNil(disposed)) return other;
  const side = isNil(disposed) ? "buy" : "sell";
  return { ...other, side, valueAud: considerationAud(value, side === "buy" ? acquired : disposed) };
}

// --- Substantial holding notices -----------------------------------------------

export interface HolderNotice {
  readonly status: "read";
  /** The company whose shares are held, as the notice names it. */
  readonly company: string;
  readonly holder: string;
  /** Voting power in percent, decimal text; "0" before for a new holder. */
  readonly beforePercent: string;
  readonly afterPercent: string;
}

const COMPANY_ID = /(?:Chapter 6C body ?'s )?A\.?C\.?N\.?\s*(?:\/|\bor\b|:|\()[^\d]{0,60}|\bACN\b/i;

/** Where the holder's name ends: subsidiaries, annexures and company numbers follow it. */
const AFTER_NAME = /\s*(;|\(|,? and (its|their|each|the entities|subsidiaries|all|associated)\b|,? (its|each) (associates|subsidiar|related)|\bACN\b|\bABN\b|\bA\.C\.N\b|\bRefer\b|\bas (listed|set out)\b).*$/i;

function holderName(section: string): string | null {
  const text = section
    .replace(/^\s*\(?\d?\)?\s*/, "")
    .replace(/2\. Details of substantial holder ?(\(\d\))?/gi, " ")
    .replace(/ACN\/ARSN(\/APFRN)?( and NFPFRN)? ?(\(if applicable\))?:?/gi, " ACN ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^Name:? ?/i, "")
    // Some layouts print both labels before the answers.
    .replace(/^ACN (Refer (to )?Annexure \w+ )?/i, "");
  const name = text.replace(AFTER_NAME, "").replace(/[\s,.:]+$/, "").trim();
  return /[A-Za-z]{2}/.test(name) && name.length <= 120 ? name : null;
}

const percentsIn = (cells: readonly string[]) => cells.flatMap((c) => [...c.matchAll(/([+-]?) ?(\d{1,3}(?:\.\d+)?) ?%/g)].map((m) => ({ signed: m[1] !== "", value: m[2]! })));

/** Voting power before and after from the table rows of whichever form was used. */
function votingPower(text: string, initial: boolean): { before: string; after: string } | null {
  const rows = text.split("\n").filter((l) => l.trim().startsWith("|")).map(cellsOf);
  let row = rows.find((c) => /^Voting power in the ?Chapter 6C body/i.test(c[0]!)) ?? null;
  if (!row) {
    const header = rows.findIndex((c) => c.some((x) => /voting power/i.test(x)));
    if (header < 0) return null;
    const table: string[][] = [];
    for (const r of rows.slice(header + 1, header + 8)) {
      if (r.some((x) => /relevant interest|date of change/i.test(x))) break;
      if (percentsIn(r).length > 0) table.push(r);
    }
    // Several classes of shares: which one matters is not for a program to pick.
    if (table.length !== 1) return null;
    row = table[0]!;
  }
  const found = percentsIn(row.slice(1));
  const levels = found.filter((p) => !p.signed);
  if (levels.some((p) => toDecimal(p.value).gt(100))) return null;
  if (initial) return levels.length === 1 ? { before: "0", after: levels[0]!.value } : null;
  if (levels.length < 2 || levels.length > 3) return null;
  const [before, after] = [levels[0]!.value, levels[1]!.value];
  const movement = found.find((p) => p.signed)?.value ?? levels[2]?.value;
  // The new form states the movement as well: it must agree.
  if (movement !== undefined && toDecimal(after).minus(before).abs().minus(movement).abs().gt("0.02")) return null;
  return { before, after };
}

/** Reads a notice of a new substantial holder (`initial`) or of a change in the holding. */
export function readHolderNotice(markdown: string, initial: boolean): HolderNotice | Unreadable {
  const text = plain(markdown);
  const line = flat(text);
  const company =
    between(line, /Name of Chapter 6C body:?/i, [/Chapter 6C body ?'s/i, COMPANY_ID]) ??
    between(line, /Chapter 6C body name:?/i, [COMPANY_ID]) ??
    between(line, /\bTo:? (?:Company )?Name ?\/ ?Scheme:?/i, [COMPANY_ID, /1\. Details/i]);
  if (!company || company.length > 120) return unreadable("the company is not named");
  const section = between(line, /Details of substantial holder/i, [/Reason for notice/i, /There was a change/i, /The holder (became|ceased)/i, /Became (a )?substantial/i, /(Details of|Previous and present) voting power/i]);
  const holder = section === null ? null : holderName(section);
  if (!holder) return unreadable("the holder is not named");
  const power = votingPower(text, initial);
  if (!power) return unreadable("the voting power is not stated plainly");
  return { status: "read", company, holder, beforePercent: power.before, afterPercent: power.after };
}

/**
 * Holders whose notices say nothing about the company: index funds, custodians,
 * lenders of shares and trading desks. They cross 5% as money moves through them.
 */
const PASSIVE_HOLDERS = [
  /state street/i,
  /blackrock/i,
  /vanguard/i,
  /dimensional/i,
  /geode/i,
  /norges bank/i,
  /macquarie/i,
  /j\.? ?p\.? ?morgan/i,
  /morgan stanley/i,
  /mitsubishi ufj|\bmufg\b/i,
  /sumitomo mitsui/i,
  /goldman sachs/i,
  /\bubs\b/i,
  /citi(group|bank|corp)/i,
  /barclays/i,
  /bank of america|merrill/i,
  /\bhsbc\b/i,
  /nomura/i,
  /deutsche bank/i,
  /commonwealth bank/i,
  /westpac/i,
  /national australia bank/i,
  /australia and new zealand banking/i,
  /nominees|custod/i,
];

export const isPassiveHolder = (holder: string): boolean => PASSIVE_HOLDERS.some((p) => p.test(holder));

// --- Which notices are worth reading ---------------------------------------------

export type NoticeKind = "director" | "new_holder" | "holder_change";

/**
 * What a notice is, from its headline and the exchange's heading; null when
 * reading it (6 credits) could not lead to a signal: first and last director's
 * notices, lapsed options, holders leaving, a bank named in the headline, and
 * notices a company lodged about its holding in another one.
 */
export function noticeKind(typeCode: string, title: string, exchangeHeading: string | null): NoticeKind | null {
  const text = `${title} ${exchangeHeading ?? ""}`;
  if (typeCode === "DIRS") {
    if (/final|initial|cessation|expiry|lapse|3[XZ]/i.test(text)) return null;
    return /change of director|3Y/i.test(text) ? "director" : null;
  }
  if (typeCode !== "MRQ" || /ceasing/i.test(text) || isPassiveHolder(title)) return null;
  if (/ for [A-Z][A-Z0-9]{2}$/.test(title.trim()) || / from (MQG|MS|CBA|WBC|NAB|ANZ|JPM)$/i.test(title.trim())) return null;
  if (/becoming a substantial|initial substantial/i.test(text)) return "new_holder";
  return /change in substantial/i.test(text) ? "holder_change" : null;
}
