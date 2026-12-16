import { toDecimal, type Decimal, type DecimalInput } from "../decimal";
import { discountedCashFlow, type DcfInputs } from "./dcf";
import { ValuationError } from "./errors";

/**
 * Sensitivity tables (PRODUCT_SPEC §5): value per share as two inputs change.
 *
 * - `discountRate`, `terminalGrowth` and `exitMultiple` replace the input with each value.
 * - `revenueGrowthShift` and `ebitMarginShift` add each value to every forecast
 *   year's growth or margin (e.g. -0.02 = two percentage points lower each year).
 *
 * A cell whose inputs are impossible (e.g. growth at or above the discount
 * rate) holds the reason instead of a value; the table never hides it.
 */
export type SensitivityVariable = "discountRate" | "terminalGrowth" | "exitMultiple" | "revenueGrowthShift" | "ebitMarginShift";

export interface SensitivityAxis {
  readonly variable: SensitivityVariable;
  readonly values: readonly DecimalInput[];
}

export type SensitivityCell = { readonly valuePerShare: Decimal } | { readonly error: string };

export interface SensitivityTable {
  readonly rows: { readonly variable: SensitivityVariable; readonly values: readonly Decimal[] };
  readonly columns: { readonly variable: SensitivityVariable; readonly values: readonly Decimal[] };
  /** cells[row][column]. */
  readonly cells: readonly (readonly SensitivityCell[])[];
}

export const MAX_SENSITIVITY_STEPS = 15;

/** Returns `inputs` with one variable changed. Exported for what-if tools (e.g. Chat). */
export function applySensitivity(inputs: DcfInputs, variable: SensitivityVariable, value: Decimal): DcfInputs {
  switch (variable) {
    case "discountRate":
      return { ...inputs, discountRate: value };
    case "terminalGrowth":
      if (inputs.terminal.method !== "perpetuity_growth") {
        throw new ValuationError("Terminal growth only applies to the perpetuity growth method.");
      }
      return { ...inputs, terminal: { method: "perpetuity_growth", growthRate: value } };
    case "exitMultiple":
      if (inputs.terminal.method !== "exit_multiple") throw new ValuationError("Exit multiple only applies to the exit multiple method.");
      return { ...inputs, terminal: { method: "exit_multiple", evToEbitda: value } };
    case "revenueGrowthShift":
      return { ...inputs, years: inputs.years.map((y) => ({ ...y, revenueGrowth: toDecimal(y.revenueGrowth).plus(value) })) };
    case "ebitMarginShift":
      return { ...inputs, years: inputs.years.map((y) => ({ ...y, ebitMargin: toDecimal(y.ebitMargin).plus(value) })) };
  }
}

export function sensitivityTable(inputs: DcfInputs, rows: SensitivityAxis, columns: SensitivityAxis): SensitivityTable {
  if (rows.variable === columns.variable) throw new ValuationError("Choose two different variables for a sensitivity table.");
  for (const axis of [rows, columns]) {
    if (axis.values.length === 0 || axis.values.length > MAX_SENSITIVITY_STEPS) {
      throw new ValuationError(`Each sensitivity axis needs 1 to ${MAX_SENSITIVITY_STEPS} values.`);
    }
  }
  const rowValues = rows.values.map((v) => toDecimal(v));
  const columnValues = columns.values.map((v) => toDecimal(v));
  // Check once that both variables fit the terminal method, so a wrong choice fails loudly instead of filling the table with errors.
  applySensitivity(applySensitivity(inputs, rows.variable, rowValues[0]!), columns.variable, columnValues[0]!);

  const cells = rowValues.map((r) =>
    columnValues.map((c): SensitivityCell => {
      try {
        const changed = applySensitivity(applySensitivity(inputs, rows.variable, r), columns.variable, c);
        return { valuePerShare: discountedCashFlow(changed).valuePerShare };
      } catch (error) {
        if (error instanceof ValuationError) return { error: error.message };
        throw error;
      }
    }),
  );
  return {
    rows: { variable: rows.variable, values: rowValues },
    columns: { variable: columns.variable, values: columnValues },
    cells,
  };
}
