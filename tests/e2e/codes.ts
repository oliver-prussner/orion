/**
 * Made-up security codes for end-to-end tests (#245). Each spec file owns one or
 * more prefixes, so two specs running at once never insert the same ticker (a
 * clash makes a test find the other spec's rows). Register a new prefix here
 * before using it; `tests/unit/e2e-codes.test.ts` fails on a duplicate, an
 * unregistered prefix or a code built without this helper.
 */
export const CODE_PREFIXES: Readonly<Record<string, string>> = {
  "AT": "attribution.spec.ts",
  "IN": "income.spec.ts",
  "MD": "income.spec.ts",
  "CG": "capital-gains.spec.ts",
  "CP": "comparisons.spec.ts",
  "KA": "comparisons.spec.ts",
  "KB": "comparisons.spec.ts",
  "B": "bear-case.spec.ts",
  "C": "automations.spec.ts",
  "D": "statements.spec.ts",
  "DT": "delete-trade.spec.ts",
  "E": "retrospectives.spec.ts",
  "F": "portfolio-fit.spec.ts",
  "G": "security-page.spec.ts",
  "H": "portfolio.spec.ts",
  "IP": "discover.spec.ts",
  "RL": "discover.spec.ts",
  "PL": "phone-layout.spec.ts",
  "J": "debate.spec.ts",
  "K": "security-search.spec.ts",
  "L": "credibility.spec.ts",
  "LN": "other-exchanges.spec.ts",
  "M": "automations.spec.ts",
  "N": "automations.spec.ts",
  "NC": "news-checks.spec.ts",
  "O": "opportunities.spec.ts",
  "P": "predictions.spec.ts",
  "Q": "automations.spec.ts",
  "R": "cash-runway.spec.ts",
  "RP": "cash-runway.spec.ts",
  "RC": "ready-cases.spec.ts",
  "S": "share.spec.ts",
  "T": "theses.spec.ts",
  "TX": "policy.spec.ts",
  "U": "theses.spec.ts",
  "V": "valuation.spec.ts",
  "PC": "valuation.spec.ts",
  "VD": "valuation.spec.ts",
  "W": "waiting.spec.ts",
  "Y": "unfollowed.spec.ts",
  "X": "stress-test.spec.ts",
  "XN": "valuation.spec.ts",
};

/** A six-character code: the prefix and the last digits of the clock. */
export function securityCode(prefix: keyof typeof CODE_PREFIXES & string): string {
  if (!(prefix in CODE_PREFIXES)) throw new Error(`Security code prefix ${prefix} is not registered in tests/e2e/codes.ts`);
  return `${prefix}${String(Date.now()).slice(-(6 - prefix.length))}`;
}
