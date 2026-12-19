import { toDecimal, type Decimal } from "@/core/finance";

/**
 * Discovery (Stage D, issue #203; PRODUCT_SPEC §16): coverage tiers and
 * transparent screens. Pure; the loader gathers the inputs.
 *
 * Coverage tiers say how much attention a security gets:
 * - covered: published research and a valuation version;
 * - monitored: held or on a watchlist (events and alerts), but not covered;
 * - universe: everything else Orion knows about (cheap data only).
 *
 * A screen is a list of criteria, each a field, "at least" or "at most" and a
 * threshold. Every criterion is shown with each security's value and whether
 * it passed; a missing value fails with its reason. There is no score: a
 * security passes the screen when it passes every criterion.
 */

export type CoverageTier = "covered" | "monitored" | "universe";

export const COVERAGE_TIERS: readonly { tier: CoverageTier; label: string; meaning: string }[] = [
  { tier: "covered", label: "Covered", meaning: "Published research and a valuation." },
  { tier: "monitored", label: "Monitored", meaning: "Held or on a watchlist, without both published research and a valuation." },
  { tier: "universe", label: "Universe", meaning: "Known to Orion, not held, watched or researched." },
];

export interface CoverageFacts {
  readonly held: boolean;
  readonly watched: boolean;
  /** Published research, current or due for review. */
  readonly publishedResearch: boolean;
  readonly valued: boolean;
}

export interface Coverage {
  readonly tier: CoverageTier;
  /** What is missing for the next tier up; empty when covered. */
  readonly missing: readonly string[];
}

export function coverageTier(facts: CoverageFacts): Coverage {
  const missing = [...(facts.publishedResearch ? [] : ["published research"]), ...(facts.valued ? [] : ["a valuation"])];
  if (missing.length === 0) return { tier: "covered", missing };
  if (facts.held || facts.watched) return { tier: "monitored", missing };
  return { tier: "universe", missing: ["a place on a watchlist", ...missing] };
}

export type ScreenOperator = "at_least" | "at_most";

export interface ScreenCriterion {
  readonly field: string;
  readonly operator: ScreenOperator;
  readonly threshold: Decimal;
}

/** A security's value for one field, or the reason it has none. */
export type ScreenValue = { readonly value: Decimal; readonly note?: string } | { readonly value: null; readonly reason: string };

export interface ScreenRow {
  readonly securityId: string;
  readonly values: ReadonlyMap<string, ScreenValue>;
}

export interface CriterionResult {
  readonly criterion: ScreenCriterion;
  readonly value: ScreenValue;
  readonly passed: boolean;
}

export interface ScreenResult {
  readonly securityId: string;
  readonly results: readonly CriterionResult[];
  readonly passedCount: number;
  readonly passedAll: boolean;
}

export class ScreenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScreenError";
  }
}

export const MAX_SCREEN_CRITERIA = 8;

/**
 * Runs the criteria over every row. Rows passing every criterion come first,
 * then by criteria passed; ties keep the input order.
 */
export function runScreen(rows: readonly ScreenRow[], criteria: readonly ScreenCriterion[], knownFields: ReadonlySet<string>): ScreenResult[] {
  if (criteria.length === 0) throw new ScreenError("Add at least one criterion.");
  if (criteria.length > MAX_SCREEN_CRITERIA) throw new ScreenError(`Use at most ${MAX_SCREEN_CRITERIA} criteria.`);
  for (const c of criteria) if (!knownFields.has(c.field)) throw new ScreenError(`Unknown field "${c.field}".`);
  const results = rows.map((row) => {
    const results = criteria.map((criterion): CriterionResult => {
      const value = row.values.get(criterion.field) ?? { value: null, reason: "No data" };
      const passed = value.value !== null && (criterion.operator === "at_least" ? value.value.greaterThanOrEqualTo(criterion.threshold) : value.value.lessThanOrEqualTo(criterion.threshold));
      return { criterion, value, passed };
    });
    const passedCount = results.filter((r) => r.passed).length;
    return { securityId: row.securityId, results, passedCount, passedAll: passedCount === criteria.length };
  });
  return results
    .map((r, i) => ({ r, i }))
    .sort((a, b) => Number(b.r.passedAll) - Number(a.r.passedAll) || b.r.passedCount - a.r.passedCount || a.i - b.i)
    .map(({ r }) => r);
}

/** Reads criteria from text like "roic:at_least:0.15"; invalid entries throw with the reason. */
export function parseCriterion(text: string): ScreenCriterion {
  const [field, operator, threshold, ...rest] = text.split(":");
  if (!field || !operator || threshold === undefined || rest.length > 0) throw new ScreenError(`"${text}" is not a criterion.`);
  if (operator !== "at_least" && operator !== "at_most") throw new ScreenError(`"${operator}" must be at_least or at_most.`);
  if (!/^-?\d+(\.\d+)?$/.test(threshold)) throw new ScreenError(`"${threshold}" is not a number.`);
  return { field, operator, threshold: toDecimal(threshold) };
}
