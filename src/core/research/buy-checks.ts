/**
 * What must exist before a buy decision is recorded (PRODUCT_SPEC §17). Pure:
 * callers load the records and pass them in; each unmet rule comes back as a
 * sentence ollie can act on. Later checks (independent bear case, investment
 * policy) join this list.
 */
export interface BuyCheckRecords {
  /** The newest valuation version of the security, if any. */
  readonly latestValuation: {
    readonly versionNumber: number;
    readonly hasProbabilities: boolean;
    readonly riskTier: string | null;
  } | null;
}

export function buyDecisionProblems(records: BuyCheckRecords): string[] {
  const v = records.latestValuation;
  if (!v) return ["Value the company first: a buy needs a valuation with bear, base and bull probabilities and a risk tier."];
  const problems: string[] = [];
  if (!v.hasProbabilities) problems.push(`Valuation version ${v.versionNumber} has no bear, base and bull probabilities. Add them in a new version before recording a buy.`);
  if (!v.riskTier) problems.push(`Valuation version ${v.versionNumber} has no risk tier. Choose one, with its reason, in a new version before recording a buy.`);
  return problems;
}
