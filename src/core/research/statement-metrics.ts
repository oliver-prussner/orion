import { mergeStatements, plainDate, qualityMetricInputs, type MetricInputs, type PlainDate, type StatementInput } from "@/core/finance";
import { companyStatements } from "@/core/statements/figures";

/** The source shown for a score figure Orion worked out from the accounts it stores. */
export const STORED_STATEMENTS_SOURCE = "Stored annual statements";

/** The quality score figures a company's stored annual accounts can give today, and why not the others. */
export function statementMetricInputs(statements: readonly (StatementInput & { provider: string; retrievedAt: Date })[], today: PlainDate): MetricInputs {
  const annual = companyStatements(statements.filter((s) => s.periodLength === "annual"));
  // A period is known from the day its figures were first stored in Orion.
  const known = new Map<string, PlainDate>();
  for (const s of annual) {
    const day = plainDate(s.retrievedAt.toISOString().slice(0, 10));
    const prev = known.get(s.periodEnd);
    if (!prev || day < prev) known.set(s.periodEnd, day);
  }
  return qualityMetricInputs(mergeStatements(annual), { knownAt: (end) => known.get(end) ?? today, category: 2, source: STORED_STATEMENTS_SOURCE });
}
