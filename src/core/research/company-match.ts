/**
 * Matches the company names in public records (contract notices, trial and
 * recall registers) to listings in the security master (D-054). A wrong match
 * would pin someone else's news on a share, so only the whole name counts:
 * capitals, punctuation and legal endings ("Limited", "Inc") are ignored,
 * nothing else is. A name that fits two companies matches neither, and names
 * that find nothing are left for the caller to count.
 */

export interface MatchableListing {
  readonly id: string;
  readonly exchangeCode: string;
  readonly ticker: string;
  readonly name: string;
}

/** Endings that say what legal form a company takes. "Holdings" and "Group" stay: they can tell two companies apart. */
const LEGAL_ENDINGS = new Set(["INC", "INCORPORATED", "CORP", "CORPORATION", "CO", "COMPANY", "LTD", "LIMITED", "PTY", "PROPRIETARY", "PLC", "LLC", "LP", "LLP", "NV", "SA", "AG"]);

/** Upper case, "&" as AND, no punctuation, no "The" in front, no legal endings. */
export function normaliseCompanyName(name: string): string {
  const words = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/&/g, " AND ")
    .replace(/['’.]/g, "")
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()
    .split(" ");
  if (words.length > 1 && words[0] === "THE") words.shift();
  while (words.length > 1 && LEGAL_ENDINGS.has(words.at(-1)!)) words.pop();
  return words.join(" ");
}

/**
 * Subsidiaries that sign contracts or run trials under their own name, with
 * the listed parent. This first list is from general knowledge, not checked
 * against annual reports; check there before adding more.
 */
export const SUBSIDIARIES: Readonly<Record<string, string>> = {
  "Austal Ships Pty Ltd": "ASX:ASB",
  "Telstra Limited": "ASX:TLS",
  "Seqirus Pty Ltd": "ASX:CSL",
  "CSL Behring LLC": "ASX:CSL",
  "Electric Boat Corporation": "NYSE:GD",
  "Bath Iron Works Corporation": "NYSE:GD",
  "Sikorsky Aircraft Corporation": "NYSE:LMT",
  "Raytheon Company": "NYSE:RTX",
  "Huntington Ingalls Incorporated": "NYSE:HII",
  "Merck Sharp & Dohme LLC": "NYSE:MRK",
  "Janssen Research & Development, LLC": "NYSE:JNJ",
};

export interface CompanyMatcher {
  match(name: string): MatchableListing | null;
}

/** Builds the lookup once per run; `subsidiaries` maps a name to "EXCHANGE:TICKER". */
export function companyMatcher(listings: readonly MatchableListing[], subsidiaries: Readonly<Record<string, string>> = SUBSIDIARIES): CompanyMatcher {
  const byName = new Map<string, MatchableListing | null>();
  const byCode = new Map(listings.map((l) => [`${l.exchangeCode}:${l.ticker}`, l]));
  for (const l of listings) {
    const key = normaliseCompanyName(l.name);
    if (key === "") continue;
    // Two listings with one name: neither can be told apart, so match none.
    byName.set(key, byName.has(key) ? null : l);
  }
  for (const [name, code] of Object.entries(subsidiaries)) {
    const parent = byCode.get(code);
    if (parent) byName.set(normaliseCompanyName(name), parent);
  }
  return { match: (name) => byName.get(normaliseCompanyName(name)) ?? null };
}
