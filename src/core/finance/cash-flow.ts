import { Decimal } from "./decimal";

/**
 * Free cash flow = net cash from operating activities - capital expenditure.
 * One sign convention for the whole platform: `capital_expenditure` is stored
 * as a positive payment (see statement-lines.ts; statement checks reject a
 * negative figure). Returns null for a negative capex rather than guessing
 * which way it was meant.
 */
export function freeCashFlow(operatingCashFlow: Decimal, capitalExpenditure: Decimal): Decimal | null {
  if (capitalExpenditure.isNegative()) return null;
  return operatingCashFlow.minus(capitalExpenditure);
}
