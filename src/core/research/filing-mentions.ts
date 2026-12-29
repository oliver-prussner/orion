import { readableCompanyName } from "./company-name";
import { normaliseCompanyName } from "./company-match";

/**
 * Who names a company you follow in their own US filings (D-136): what a
 * customer, supplier or rival says about it. This decides what to search for
 * and which matches really are the company. Pure; the job that reads SEC is
 * core/jobs/handlers/find-filing-mentions.ts.
 */

const LEGAL_WORD = String.raw`(?:Inc|Incorporated|Corp|Corporation|Co|Company|Ltd|Limited|Pty|PLC|Plc|LLC|N\.?V|S\.?A|A\.?G)\b`;
const LEGAL_AFTER = new RegExp(`^,?\\s+${LEGAL_WORD}`);
/** Endings companies are usually called without, once two other words are left to tell them apart. */
const LOOSE_ENDINGS = new Set(["group", "holdings", "industries", "international", "corporation"]);
const LEGAL = new Set(["inc", "incorporated", "corp", "corporation", "co", "company", "ltd", "limited", "pty", "plc", "llc", "lp", "nv", "sa", "ag"]);

const bare = (word: string) => word.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The name others would use: "James Hardie Industries PLC" is "James Hardie". Null when nothing usable is left. */
export function spokenName(name: string): string | null {
  const words = readableCompanyName(name).replace(/["“”()]/g, " ").trim().split(/\s+/);
  if (words.length > 1 && bare(words[0]!) === "the") words.shift();
  while (words.length > 1 && LEGAL.has(bare(words.at(-1)!))) words.pop();
  if (words.length > 2 && LOOSE_ENDINGS.has(bare(words.at(-1)!))) words.pop();
  const spoken = words.join(" ").replace(/[,.;]+$/, "");
  return bare(spoken).length >= 3 ? spoken : null;
}

/** Three or four capitals ("CSL") are also other companies' codes and other people's abbreviations. */
const isInitials = (spoken: string) => /^[A-Z0-9]{2,4}$/.test(spoken);

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** What stands where the company is named, or null when the words only look like its name ("step one", "Cash Block"). */
export function mentionIn(line: string, spoken: string): string | null {
  const words = spoken.split(" ");
  const pattern = new RegExp(`(?<![\\w-])${words.map(escaped).join("\\s+")}(?![\\w-])`, "gi");
  for (const m of line.matchAll(pattern)) {
    const found = m[0].split(/\s+/);
    // Written as a name: each word that has a capital in the name has one here.
    if (!found.every((w, i) => !/^[A-Z]/.test(words[i]!) || /^[A-Z]/.test(w))) continue;
    const after = line.slice(m.index + m[0].length);
    const before = line.slice(0, m.index);
    // A code on another exchange, "(NYSE: CSL)", is another company's.
    const listed = /\b([A-Z][A-Za-z]+)\s*:\s*$/.exec(before)?.[1];
    if (listed && /^(NYSE|NASDAQ|AMEX|TSX|TSXV|LSE|AIM|OTC\w*|CSE|HKEX|SEHK|SGX|JSE)$/i.test(listed)) continue;
    // Initials need the full legal name or the ASX code: "the Cybersecurity Law (“CSL”)" is not CSL Limited.
    if (isInitials(spoken) && listed !== "ASX" && !LEGAL_AFTER.test(after)) continue;
    // A heading ("Step One: ...") is not a company.
    if (/^\s*:/.test(after)) continue;
    // A single word is often part of someone else's name, unless a legal ending follows.
    // All capitals is usually someone else's product ("TREX"), unless the name is written so.
    if (words.length === 1 && m[0].length > 3 && m[0] === m[0].toUpperCase() && m[0] !== spoken) continue;
    if (words.length === 1 && listed !== "ASX" && !LEGAL_AFTER.test(after)) {
      if (/^\s+(?:[A-Z]|\d)/.test(after) || /(?:^|\s)[A-Z][\w'’&-]*\s+$/.test(before)) continue;
    }
    return quoteAround(line, m.index, m[0].length);
  }
  return null;
}

const BEFORE = 90;
const AFTER = 110;

/** The words around the name, cut between words. */
function quoteAround(line: string, at: number, length: number): string {
  let from = Math.max(0, at - BEFORE);
  let to = Math.min(line.length, at + length + AFTER);
  if (from > 0) from = Math.min(at, line.indexOf(" ", from) + 1);
  if (to < line.length) to = Math.max(at + length, line.lastIndexOf(" ", to));
  return `${from > 0 ? "…" : ""}${line.slice(from, to).replace(/\s+/g, " ").trim()}${to < line.length ? "…" : ""}`;
}

/** SEC's "PAYPAL HOLDINGS, INC.  (PYPL)  (CIK 0001633917)" without the codes. */
export const filerName = (display: string) => readableCompanyName(display.replace(/\s*\((?:[A-Z0-9.,\s-]+|CIK \d+)\)/g, "").trim());

/** Whether the filing is the company's own, by its name or its US ticker. */
export function isOwnFiling(display: string, company: { readonly name: string; readonly ticker: string; readonly us: boolean }): boolean {
  const own = normaliseCompanyName(spokenName(company.name) ?? company.name);
  const filer = normaliseCompanyName(filerName(display));
  if (filer === own || filer.startsWith(`${own} `)) return true;
  return company.us && [...display.matchAll(/\(([A-Z0-9.,\s-]+)\)/g)].some((m) => m[1]!.split(",").some((t) => t.trim() === company.ticker));
}

/** The filing itself or a press release or presentation with it; contracts and certificates only repeat names. */
export const isReadableDocument = (form: string | null, type: string | null) => type !== null && (type === form || /^EX-99/i.test(type));
