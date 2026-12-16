import { toDecimal, type Decimal, type DecimalInput } from "../decimal";
import { ValuationError } from "./errors";

/**
 * Weighted average cost of capital (PRODUCT_SPEC §5: "discount rate (WACC with
 * its inputs shown)"). Pure and decimal only. Rates are fractions: 0.045 = 4.5%.
 */
export interface WaccInputs {
  /** Yield on a long government bond in the valuation currency. */
  readonly riskFreeRate: DecimalInput;
  /** Extra return investors demand for holding shares instead of bonds. */
  readonly equityRiskPremium: DecimalInput;
  /** Sensitivity of the share to the market (1 = moves with the market). */
  readonly beta: DecimalInput;
  /** Any extra premium (size, country, company specific). Defaults to 0. */
  readonly additionalPremium?: DecimalInput;
  /** Interest rate the company would pay on new debt, before tax. */
  readonly preTaxCostOfDebt: DecimalInput;
  /** Tax rate at which interest is deductible. */
  readonly taxRate: DecimalInput;
  /** Market value of equity (market capitalisation). Same currency and unit as debt. */
  readonly equityValue: DecimalInput;
  /** Market (or book, if no market value) value of debt. Same currency and unit as equity. */
  readonly debtValue: DecimalInput;
}

export interface WaccResult {
  /** riskFreeRate + beta x equityRiskPremium + additionalPremium (CAPM). */
  readonly costOfEquity: Decimal;
  /** preTaxCostOfDebt x (1 - taxRate). */
  readonly afterTaxCostOfDebt: Decimal;
  /** E / (E + D). */
  readonly equityWeight: Decimal;
  /** D / (E + D). */
  readonly debtWeight: Decimal;
  readonly wacc: Decimal;
}

export function costOfEquity(inputs: Pick<WaccInputs, "riskFreeRate" | "equityRiskPremium" | "beta" | "additionalPremium">): Decimal {
  return toDecimal(inputs.riskFreeRate)
    .plus(toDecimal(inputs.beta).times(toDecimal(inputs.equityRiskPremium)))
    .plus(toDecimal(inputs.additionalPremium ?? 0));
}

export function wacc(inputs: WaccInputs): WaccResult {
  const tax = toDecimal(inputs.taxRate);
  if (tax.isNegative() || tax.greaterThanOrEqualTo(1)) throw new ValuationError("Tax rate must be at least 0 and below 1.");
  const equity = toDecimal(inputs.equityValue);
  const debt = toDecimal(inputs.debtValue);
  if (equity.isNegative() || debt.isNegative()) throw new ValuationError("Equity and debt values cannot be negative.");
  const total = equity.plus(debt);
  if (total.isZero()) throw new ValuationError("Equity plus debt must be above zero.");

  const ke = costOfEquity(inputs);
  const kd = toDecimal(inputs.preTaxCostOfDebt).times(toDecimal(1).minus(tax));
  const equityWeight = equity.dividedBy(total);
  const debtWeight = debt.dividedBy(total);
  return {
    costOfEquity: ke,
    afterTaxCostOfDebt: kd,
    equityWeight,
    debtWeight,
    wacc: equityWeight.times(ke).plus(debtWeight.times(kd)),
  };
}
