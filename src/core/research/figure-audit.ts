import type { StoredFinancialStatement } from "@/core/db/repositories/financial-statements";
import { toDecimal, type Decimal } from "@/core/finance";
import { standardLine } from "@/core/finance/statement-lines";
import { FIGURE_UNITS, type ResearchFigure } from "./report-file";
import { chooseProvider } from "@/core/statements/figures";

/**
 * Audit of research figures against stored statements (issue #239, idea from
 * FinRobot's audit operators, method only). Pure. Each company-reported claim
 * that carries a figure (statement line, value, unit, currency) and a period
 * is compared with the stored statement for that period:
 *
 * - matches: equal once the stated figure's rounding is allowed for (412.3
 *   million matches anything from 412.25 to 412.35 million);
 * - differs: outside that rounding, with the stored figure in the claim's unit;
 * - other_currency: the stored statement is in another currency, so it is not compared;
 * - missing_period: no stored statement for that period;
 * - missing_line: the period is stored but not that line.
 */

export type FigureAuditStatus = "matches" | "differs" | "other_currency" | "missing_period" | "missing_line";

export interface FigureClaim {
  readonly ref: string;
  readonly period: string | null;
  readonly figure: ResearchFigure | null;
}

export interface FigureAuditItem {
  readonly ref: string;
  readonly period: string;
  readonly line: string;
  readonly lineLabel: string;
  readonly stated: string;
  readonly status: FigureAuditStatus;
  /** The stored figure in the claim's unit and currency, where compared or shown. */
  readonly stored: string | null;
  /** Where the stored figure comes from, e.g. "sec-edgar, FY2026 (period ending 2026-06-30)". */
  readonly storedFrom: string | null;
}

export interface FigureAudit {
  readonly items: FigureAuditItem[];
  readonly counts: Record<FigureAuditStatus, number>;
  /** True when Orion holds no statements for the company at all. */
  readonly noStatements: boolean;
}

/** "FY 2026", "fy2026" and "1H FY2026" become "FY2026" and "H1FY2026". */
export function normalisePeriod(label: string): string {
  return label
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/^([12])H/, "H$1");
}

function findStatement(period: string, statements: readonly StoredFinancialStatement[]): StoredFinancialStatement[] {
  const wanted = normalisePeriod(period);
  const byLabel = statements.filter((s) => normalisePeriod(s.fiscalPeriod) === wanted);
  if (byLabel.length > 0) return byLabel;
  // A bare financial year matches the annual statements whose period ends in that year.
  const fy = /^FY(\d{4})$/.exec(wanted);
  return fy ? statements.filter((s) => s.periodLength === "annual" && s.periodEnd.slice(0, 4) === fy[1]) : [];
}

const decimalsOf = (value: string) => value.split(".")[1]?.length ?? 0;

export function auditFigures(claims: readonly FigureClaim[], statements: readonly StoredFinancialStatement[]): FigureAudit {
  const counts: Record<FigureAuditStatus, number> = { matches: 0, differs: 0, other_currency: 0, missing_period: 0, missing_line: 0 };
  const preferred = new Set(chooseProvider(statements).map((s) => s.provider));
  const items: FigureAuditItem[] = [];
  for (const c of claims) {
    if (!c.figure || !c.period) continue;
    const f = c.figure;
    const unit = toDecimal(FIGURE_UNITS[f.unit]);
    const stated = `${f.currency} ${f.value} ${f.unit === "units" ? "" : f.unit}`.trim();
    const base = { ref: c.ref, period: c.period, line: f.line, lineLabel: standardLine(f.line)?.label ?? f.line, stated };
    const candidates = findStatement(c.period, statements);
    if (candidates.length === 0) {
      counts.missing_period += 1;
      items.push({ ...base, status: "missing_period", stored: null, storedFrom: null });
      continue;
    }
    const withLine = candidates
      .flatMap((s) => s.lineItems.filter((l) => l.code === f.line).map((l) => ({ s, value: l.value })))
      .sort((a, b) => Number(preferred.has(b.s.provider)) - Number(preferred.has(a.s.provider)));
    const hit = withLine[0];
    if (!hit) {
      counts.missing_line += 1;
      items.push({ ...base, status: "missing_line", stored: null, storedFrom: null });
      continue;
    }
    const storedFrom = `${hit.s.provider}, ${hit.s.fiscalPeriod} (period ending ${hit.s.periodEnd})`;
    const storedAmount: Decimal = hit.value.times(hit.s.unit);
    const inClaimUnit = storedAmount.div(unit);
    const shown = `${hit.s.currency} ${inClaimUnit.toFixed(decimalsOf(f.value) + 1)} ${f.unit === "units" ? "" : f.unit}`.trim();
    if (hit.s.currency !== f.currency) {
      counts.other_currency += 1;
      items.push({ ...base, status: "other_currency", stored: shown, storedFrom });
      continue;
    }
    const tolerance = toDecimal("0.5").times(toDecimal(10).pow(-decimalsOf(f.value))).times(unit);
    const status: FigureAuditStatus = toDecimal(f.value).times(unit).minus(storedAmount).abs().lte(tolerance) ? "matches" : "differs";
    counts[status] += 1;
    items.push({ ...base, status, stored: shown, storedFrom });
  }
  return { items, counts, noStatements: statements.length === 0 };
}
