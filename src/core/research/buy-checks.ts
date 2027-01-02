import { addDays, type PlainDate } from "@/core/finance";

/**
 * What must exist before a buy decision is recorded (PRODUCT_SPEC §17). Pure:
 * callers load the records and pass them in; each unmet rule comes back as a
 * sentence ollie can act on. Investment policy checks join this list later.
 */

/** How recent a published bear case must be, until the investment policy sets its own window. */
export const DEFAULT_BEAR_CASE_MAX_AGE_DAYS = 180;

export interface BuyCheckRecords {
  readonly today: PlainDate;
  /** The newest valuation version of the security, if any. */
  readonly latestValuation: {
    readonly versionNumber: number;
    readonly hasProbabilities: boolean;
    readonly riskTier: string | null;
  } | null;
  /** The newest published bear case, by the date it reflects. */
  readonly latestBearCase: { readonly versionNumber: number; readonly asOf: PlainDate } | null;
  readonly bearCaseMaxAgeDays?: number;
  /** The newest quality score judges governance at 0 of 10 (`hasSeriousRedFlags`, D-186). */
  readonly seriousRedFlags?: boolean;
}

export function buyDecisionProblems(records: BuyCheckRecords): string[] {
  const problems: string[] = [];
  const v = records.latestValuation;
  if (!v) problems.push("Value the company first: a buy needs a valuation with a chance for each of the three values and a risk tier.");
  else {
    if (!v.hasProbabilities) problems.push(`Valuation version ${v.versionNumber} has no chances for its three values. Add them in a new version before recording a buy.`);
    if (!v.riskTier) problems.push(`Valuation version ${v.versionNumber} has no risk tier. Choose one, with its reason, in a new version before recording a buy.`);
  }
  const maxAge = records.bearCaseMaxAgeDays ?? DEFAULT_BEAR_CASE_MAX_AGE_DAYS;
  const b = records.latestBearCase;
  if (!b) problems.push("Get an independent case against first: make the instructions on this page, run them in a new Claude chat, import and accept the result.");
  else if (addDays(b.asOf, maxAge) < records.today) {
    problems.push(`The latest accepted case against (${b.asOf}) is more than ${maxAge} days old. Get a fresh one before recording a buy.`);
  }
  if (records.seriousRedFlags) {
    problems.push("Governance is judged to have serious red flags, so the figures behind the score and valuation may be in doubt. Read the reason on the Scores tab first.");
  }
  return problems;
}
