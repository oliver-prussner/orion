import { addDays, compareDates, type PlainDate } from "@/core/finance";
import type { SecFiling } from "@/core/marketdata";

/**
 * SEC filings that say a company's accounts may not be ready to rely on (D-128):
 * a notice that a report will be late, past figures withdrawn (8-K item 4.02) and
 * a change of auditor (8-K item 4.01). They matter for a year, because in Orion's
 * own test shares lagged for the whole year after a late report (D-059).
 */
export const TRUST_WINDOW_DAYS = 365;

export type TrustNotice = "late_report" | "withdrawn_figures" | "auditor_change";

/** Which notice a filing is, if any. An amendment counts as the notice it amends. */
export function trustNotice(f: Pick<SecFiling, "form" | "items">): TrustNotice | null {
  if (/^NT (10-K|10-Q|20-F)/i.test(f.form)) return "late_report";
  if (!/^8-K(\/A)?$/i.test(f.form)) return null;
  if (f.items.includes("4.02")) return "withdrawn_figures";
  return f.items.includes("4.01") ? "auditor_change" : null;
}

/**
 * The newest reason in the past year not to open a company as a find: its search
 * score rests on the very figures that are late or withdrawn. A change of auditor
 * alone is not one, because auditors change for ordinary reasons.
 */
export function unreliableAccounts(filings: readonly SecFiling[], asOf: PlainDate): SecFiling | null {
  const from = addDays(asOf, -TRUST_WINDOW_DAYS);
  return filings
    .filter((f) => {
      const n = trustNotice(f);
      return (n === "late_report" || n === "withdrawn_figures") && compareDates(f.filingDate, from) > 0 && compareDates(f.filingDate, asOf) <= 0;
    })
    .reduce<SecFiling | null>((newest, f) => (newest === null || compareDates(f.filingDate, newest.filingDate) > 0 ? f : newest), null);
}
