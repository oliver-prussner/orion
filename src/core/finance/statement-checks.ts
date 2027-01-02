import type { Decimal } from "./decimal";
import { toDecimal } from "./decimal";
import { standardLine, type StandardStatement } from "./statement-lines";

/**
 * Checks on company-reported statements typed in from an annual report
 * (issue #188). Errors mean the figures cannot be right (or were typed in
 * wrongly) and block the import; warnings are worth a look but have ordinary
 * explanations, such as non-controlling interests.
 */

export interface CheckedLine {
  readonly label: string;
  readonly code: string | null;
  readonly value: Decimal;
}

export interface CheckedStatement {
  readonly type: StandardStatement;
  readonly fiscalPeriod: string;
  /** Whole currency units (or shares) per 1 in the lines. */
  readonly unit?: Decimal;
  readonly lines: readonly CheckedLine[];
}

export interface StatementCheckResult {
  readonly errors: string[];
  readonly warnings: string[];
}

/** Above this share of total assets, an unbalanced balance sheet is an error rather than a warning. */
export const BALANCE_TOLERANCE = toDecimal("0.10");

/** No company Orion follows is near this many shares, so more means whole shares were typed into a file in thousands or millions. */
export const MAX_SHARES = toDecimal("100000000000");

const STATEMENT_NAMES: Record<StandardStatement, string> = {
  income: "income statement",
  balance_sheet: "balance sheet",
  cash_flow: "cash flow statement",
};

export function checkStatement(statement: CheckedStatement): StatementCheckResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const where = `${statement.fiscalPeriod} ${STATEMENT_NAMES[statement.type]}`;
  const byCode = new Map<string, Decimal>();

  for (const line of statement.lines) {
    if (line.code === null) continue;
    const definition = standardLine(line.code);
    if (!definition) {
      errors.push(`${where}: "${line.code}" is not one of Orion's line codes.`);
      continue;
    }
    if (definition.statement !== statement.type) {
      errors.push(`${where}: "${line.code}" belongs on the ${STATEMENT_NAMES[definition.statement]}.`);
      continue;
    }
    if (byCode.has(line.code)) {
      errors.push(`${where}: "${line.code}" is used on more than one line.`);
      continue;
    }
    byCode.set(line.code, line.value);
  }

  const get = (code: string) => byCode.get(code);
  const notAbove = (part: string, whole: string, partName: string, wholeName: string) => {
    const p = get(part);
    const w = get(whole);
    if (p && w && p.greaterThan(w)) errors.push(`${where}: ${partName} (${p.toString()}) is more than ${wholeName} (${w.toString()}).`);
  };
  const notNegative = (code: string, name: string) => {
    const v = get(code);
    if (v && v.isNegative()) errors.push(`${where}: ${name} is negative (${v.toString()}); Orion stores it as a positive amount.`);
  };

  if (statement.type === "balance_sheet") {
    const assets = get("total_assets");
    const liabilities = get("total_liabilities");
    const equity = get("shareholders_equity");
    if (!assets) errors.push(`${where}: total assets are missing.`);
    if (assets && liabilities && equity) {
      const gap = assets.minus(liabilities).minus(equity).minus(get("other_equity_claims") ?? 0);
      if (!gap.isZero()) {
        const large = assets.isZero() || gap.abs().greaterThan(assets.abs().times(BALANCE_TOLERANCE));
        const message = `${where}: total assets (${assets.toString()}) differ from liabilities plus shareholders' equity by ${gap.toString()}`;
        if (large) errors.push(`${message}. Check the figures were copied correctly.`);
        else warnings.push(`${message}. This is usually non-controlling interests; check it is not a typing slip.`);
      }
    }
    notAbove("cash", "current_assets", "cash", "total current assets");
    notAbove("current_assets", "total_assets", "total current assets", "total assets");
    notAbove("current_liabilities", "total_liabilities", "total current liabilities", "total liabilities");
    notAbove("current_debt", "current_liabilities", "current borrowings", "total current liabilities");
    notNegative("cash", "cash");
    notNegative("short_term_investments", "term deposits and short-term investments");
    const deposits = get("short_term_investments");
    const held = get("cash");
    const current = get("current_assets");
    if (deposits && held && current && held.plus(deposits).greaterThan(current)) errors.push(`${where}: cash plus term deposits and short-term investments (${held.plus(deposits).toString()}) is above total current assets (${current.toString()}).`);
  }

  if (statement.type === "income") {
    if (!get("net_income")) warnings.push(`${where}: no line is marked as net income.`);
    if (!get("revenue")) warnings.push(`${where}: no line is marked as revenue.`);
    const pretax = get("pretax_income");
    const tax = get("income_tax");
    const net = get("net_income");
    if (pretax && tax && net && !pretax.minus(tax).plus(get("discontinued_operations") ?? 0).equals(net)) {
      warnings.push(
        `${where}: profit before tax less tax${get("discontinued_operations") ? " and with businesses sold" : ""} (${pretax.minus(tax).plus(get("discontinued_operations") ?? 0).toString()}) is not net income (${net.toString()}). Non-controlling interests or discontinued operations usually explain this.`,
      );
    }
    notNegative("cost_of_revenue", "cost of revenue");
    notNegative("impairment", "write-downs of assets");
    notNegative("diluted_shares", "diluted shares");
    const shares = get("diluted_shares");
    if (shares && statement.unit?.greaterThan(1) && shares.times(statement.unit).greaterThan(MAX_SHARES)) {
      errors.push(`${where}: diluted shares (${shares.toString()}) are not in the file's unit; write them in the same unit as the money lines.`);
    }
  }

  if (statement.type === "cash_flow") {
    if (!get("operating_cash_flow")) warnings.push(`${where}: no line is marked as net cash from operating activities.`);
    notNegative("capital_expenditure", "capital expenditure");
    notNegative("other_capital_expenditure", "spending on software, development and mines");
    notNegative("dividends_paid", "dividends paid");
  }

  return { errors, warnings };
}
