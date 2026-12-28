/**
 * Listings that are not a company anyone would research, told from the name
 * (D-063). The free ASX list (EODHD) files these as shares, with nothing else
 * to tell them apart. Pure. Rules are narrow on purpose: a listed property or
 * investment trust is something to research, so when a name is unclear the
 * listing is kept.
 */

export type NotACompany = "loan_pool" | "government_bonds" | "fund" | "temporary_line";

export const NOT_A_COMPANY_LABELS: Record<NotACompany, string> = {
  loan_pool: "pools of home, car or business loans sold as bonds",
  government_bonds: "government bond issuers",
  fund: "exchange-traded funds",
  temporary_line: "temporary lines such as rights and deferred settlement",
};

const LOAN_POOL: readonly RegExp[] = [
  // Issues named by year and number: "PROGRESS 2024-1 TRUST", "RESIMAC SERIES 2024-1NC", "NO. 4 SERIES 1-2020".
  /\b(?:19|20)\d{2}-\d{1,2}(?:NC|PP|P)?\b/,
  /\bSERIES \d{1,2}-(?:19|20)\d{2}\b/,
  /\bRMBS\b/,
  /\bABS TRUST\b/,
  /\bSECURITISATION\b/,
  /\bLOAN NOTE TRUST\b/,
  // Programmes whose issues carry only a number.
  /^DRIVER AUSTRALIA \w+ TRUST$/,
  /^PEPPER (?:SPARKZ|(?:COMMERCIAL AND )?RESIDENTIAL SECURITIES) TRUST NO\b/,
  /^(?:TANZANITE|TURQUOISE) [IVX]+ TRUST$/,
];
const FUND = /\bETF\b/;
const GOVERNMENT = /\bGOVERNMENT LOANS$|\bTREASURY CORPORATION\b/;
const TEMPORARY = /\bDEFERRED SETTLEMENT\b|^RIGHTS - |\bDEFERRED$/;

/** Why a listing is not a company, or null when it is one or the name does not say. */
export function notACompany(name: string): NotACompany | null {
  const n = name.toUpperCase().trim();
  if (TEMPORARY.test(n)) return "temporary_line";
  if (GOVERNMENT.test(n)) return "government_bonds";
  if (FUND.test(n)) return "fund";
  return LOAN_POOL.some((r) => r.test(n)) ? "loan_pool" : null;
}
