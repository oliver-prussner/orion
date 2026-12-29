import type { CurrencyCode } from "../currency";
import { toDecimal, type Decimal, type DecimalInput } from "../decimal";
import { ValuationError } from "./errors";

/**
 * Discounted cash flow valuation (PRODUCT_SPEC §5). Pure and decimal only; the
 * same inputs always give the same outputs, so a stored input snapshot
 * reproduces a valuation exactly.
 *
 * Method (free cash flow to the firm, annual periods):
 *   revenue_t   = revenue_(t-1) x (1 + growth_t)
 *   EBIT_t      = revenue_t x EBIT margin_t
 *   NOPAT_t     = EBIT_t x (1 - tax_t)              (losses get a tax credit at the same rate)
 *   D&A_t       = revenue_t x D&A %_t
 *   capex_t     = revenue_t x capex %_t
 *   NWC_t       = revenue_t x NWC %_t;  ΔNWC_t = NWC_t - NWC_(t-1)
 *   FCF_t       = NOPAT_t + D&A_t - capex_t - ΔNWC_t
 *   PV_t        = FCF_t / (1 + r)^t   (t - 0.5 with the mid-year convention)
 * Terminal value at the end of year N:
 *   perpetuity growth: FCF_N x (1 + g) / (r - g), discounted at N (N - 0.5 mid-year,
 *     because the cash flows it stands for also arrive mid-year);
 *   exit multiple:     EBITDA_N x multiple, discounted at N (a sale at year end).
 * Bridge: equity = EV - debt + cash - other claims + non-operating assets.
 * Value per share = equity x unit / shares.
 *
 * Limitations (shown with every valuation): the first forecast year is a full
 * year from the valuation date (no stub period); tax is a flat rate on EBIT;
 * the terminal year must represent a steady state.
 */

/** Rates and percentages are fractions: 0.1 = 10%. */
export interface ForecastYearAssumptions {
  /** Label shown in tables, e.g. "FY2027". */
  readonly label: string;
  readonly revenueGrowth: DecimalInput;
  readonly ebitMargin: DecimalInput;
  readonly taxRate: DecimalInput;
  /** Depreciation and amortisation as a share of revenue. */
  readonly depreciationToRevenue: DecimalInput;
  /** Capital expenditure as a share of revenue (positive = spending). */
  readonly capexToRevenue: DecimalInput;
  /** Net working capital (receivables + inventory - payables) as a share of revenue. */
  readonly netWorkingCapitalToRevenue: DecimalInput;
}

export type TerminalValueMethod =
  | { readonly method: "perpetuity_growth"; readonly growthRate: DecimalInput }
  | { readonly method: "exit_multiple"; readonly evToEbitda: DecimalInput };

export type DiscountTiming = "end_of_year" | "mid_year";

export interface DcfInputs {
  /** Currency of every amount (revenue, debt, cash, value per share). */
  readonly currency: CurrencyCode;
  /** Multiplier for every amount except shares, e.g. "1000000" when figures are in millions. */
  readonly unit: DecimalInput;
  /** Revenue of the last reported year (the base year). */
  readonly baseRevenue: DecimalInput;
  /** Net working capital at the end of the base year. */
  readonly baseNetWorkingCapital: DecimalInput;
  readonly years: readonly ForecastYearAssumptions[];
  /** Usually the WACC. */
  readonly discountRate: DecimalInput;
  readonly timing: DiscountTiming;
  readonly terminal: TerminalValueMethod;
  /** Borrowings (and lease liabilities if they are treated as debt). */
  readonly debt: DecimalInput;
  readonly cash: DecimalInput;
  /** Minority interests, preference shares and other claims ranking ahead of ordinary shareholders. */
  readonly otherClaims?: DecimalInput;
  /** Investments and other assets whose cash flows are not in the forecast. */
  readonly nonOperatingAssets?: DecimalInput;
  /** Diluted share count, as an actual number of shares (not scaled by `unit`). */
  readonly sharesOutstanding: DecimalInput;
}

export interface ForecastYearResult {
  readonly label: string;
  /** 1 for the first forecast year. */
  readonly year: number;
  readonly revenue: Decimal;
  readonly ebit: Decimal;
  readonly nopat: Decimal;
  readonly depreciation: Decimal;
  readonly capex: Decimal;
  readonly netWorkingCapital: Decimal;
  readonly changeInNetWorkingCapital: Decimal;
  readonly ebitda: Decimal;
  readonly freeCashFlow: Decimal;
  /** Years used for discounting (t, or t - 0.5 mid-year). */
  readonly discountPeriod: Decimal;
  readonly discountFactor: Decimal;
  readonly presentValue: Decimal;
}

export interface DcfResult {
  readonly currency: CurrencyCode;
  readonly unit: Decimal;
  readonly years: readonly ForecastYearResult[];
  readonly sumOfPresentValues: Decimal;
  /** Value at the end of the last forecast year. */
  readonly terminalValue: Decimal;
  readonly terminalDiscountFactor: Decimal;
  readonly presentValueOfTerminalValue: Decimal;
  readonly enterpriseValue: Decimal;
  /** Share of enterprise value that comes from the terminal value (a reliance warning when high). */
  readonly terminalShareOfEnterpriseValue: Decimal;
  readonly netDebt: Decimal;
  readonly equityValue: Decimal;
  /** In `currency` per share (unscaled). */
  readonly valuePerShare: Decimal;
  /** Cross-check: the EV/EBITDA the terminal value implies (perpetuity method) or the given multiple. */
  readonly impliedTerminalMultiple: Decimal | null;
  /** Cross-check: the perpetual growth the terminal value implies (exit multiple method) or the given rate. */
  readonly impliedTerminalGrowth: Decimal | null;
}

export const MAX_FORECAST_YEARS = 30;

function fraction(name: string, value: DecimalInput, { min, max }: { min?: string; max?: string }): Decimal {
  const d = toDecimal(value);
  if (min !== undefined && d.lessThan(min)) throw new ValuationError(`${name} must be at least ${min} (got ${d.toString()}).`);
  if (max !== undefined && d.greaterThan(max)) throw new ValuationError(`${name} must be at most ${max} (got ${d.toString()}).`);
  return d;
}

/**
 * What 1 in `period` years is worth today. A power with a half year in it is by
 * far the slowest step of a DCF, and a search over growth or price asks for the
 * same few again and again, so the last ones worked out are kept.
 */
const factors = new Map<string, Decimal>();
const MAX_KEPT_FACTORS = 1000;
function discountFactorFor(rate: Decimal, period: Decimal): Decimal {
  const key = `${rate}|${period}`;
  let factor = factors.get(key);
  if (!factor) {
    if (factors.size >= MAX_KEPT_FACTORS) factors.clear();
    factors.set(key, (factor = toDecimal(1).dividedBy(rate.plus(1).pow(period))));
  }
  return factor;
}

export function discountedCashFlow(inputs: DcfInputs): DcfResult {
  const n = inputs.years.length;
  if (n === 0) throw new ValuationError("Add at least one forecast year.");
  if (n > MAX_FORECAST_YEARS) throw new ValuationError(`At most ${MAX_FORECAST_YEARS} forecast years.`);
  const unit = toDecimal(inputs.unit);
  if (!unit.greaterThan(0)) throw new ValuationError("Unit must be above zero.");
  const shares = toDecimal(inputs.sharesOutstanding);
  if (!shares.greaterThan(0)) throw new ValuationError("Shares outstanding must be above zero.");
  const rate = fraction("Discount rate", inputs.discountRate, { min: "0", max: "1" });
  if (rate.isZero()) throw new ValuationError("Discount rate must be above zero.");
  const baseRevenue = toDecimal(inputs.baseRevenue);
  if (baseRevenue.isNegative()) throw new ValuationError("Base revenue cannot be negative.");

  const one = toDecimal(1);
  const half = toDecimal("0.5");
  const factor = (period: Decimal) => discountFactorFor(rate, period);

  let revenue = baseRevenue;
  let nwc = toDecimal(inputs.baseNetWorkingCapital);
  const years: ForecastYearResult[] = inputs.years.map((y, i) => {
    const label = y.label.trim() || `Year ${i + 1}`;
    const growth = fraction(`${label} revenue growth`, y.revenueGrowth, { min: "-1" });
    const margin = fraction(`${label} EBIT margin`, y.ebitMargin, { min: "-10", max: "1" });
    const tax = fraction(`${label} tax rate`, y.taxRate, { min: "0", max: "0.99" });
    const da = fraction(`${label} D&A to revenue`, y.depreciationToRevenue, { min: "0", max: "10" });
    const capexRatio = fraction(`${label} capex to revenue`, y.capexToRevenue, { min: "0", max: "10" });
    const nwcRatio = fraction(`${label} working capital to revenue`, y.netWorkingCapitalToRevenue, { min: "-10", max: "10" });

    revenue = revenue.times(one.plus(growth));
    const ebit = revenue.times(margin);
    const nopat = ebit.times(one.minus(tax));
    const depreciation = revenue.times(da);
    const capex = revenue.times(capexRatio);
    const newNwc = revenue.times(nwcRatio);
    const changeInNetWorkingCapital = newNwc.minus(nwc);
    nwc = newNwc;
    const freeCashFlow = nopat.plus(depreciation).minus(capex).minus(changeInNetWorkingCapital);
    const t = toDecimal(i + 1);
    const discountPeriod = inputs.timing === "mid_year" ? t.minus(half) : t;
    const discountFactor = factor(discountPeriod);
    return {
      label,
      year: i + 1,
      revenue,
      ebit,
      nopat,
      depreciation,
      capex,
      netWorkingCapital: newNwc,
      changeInNetWorkingCapital,
      ebitda: ebit.plus(depreciation),
      freeCashFlow,
      discountPeriod,
      discountFactor,
      presentValue: freeCashFlow.times(discountFactor),
    };
  });

  const last = years.at(-1)!;
  const nYears = toDecimal(n);
  let terminalValue: Decimal;
  let terminalDiscountFactor: Decimal;
  let impliedTerminalMultiple: Decimal | null;
  let impliedTerminalGrowth: Decimal | null;
  if (inputs.terminal.method === "perpetuity_growth") {
    const g = fraction("Terminal growth", inputs.terminal.growthRate, { min: "-0.5" });
    if (!g.lessThan(rate)) {
      throw new ValuationError(`Terminal growth (${g.toString()}) must be below the discount rate (${rate.toString()}).`);
    }
    terminalValue = last.freeCashFlow.times(one.plus(g)).dividedBy(rate.minus(g));
    terminalDiscountFactor = factor(inputs.timing === "mid_year" ? nYears.minus(half) : nYears);
    impliedTerminalMultiple = last.ebitda.greaterThan(0) ? terminalValue.dividedBy(last.ebitda) : null;
    impliedTerminalGrowth = g;
  } else {
    const multiple = fraction("Exit EV/EBITDA multiple", inputs.terminal.evToEbitda, { min: "0" });
    terminalValue = last.ebitda.times(multiple);
    terminalDiscountFactor = factor(nYears);
    impliedTerminalMultiple = multiple;
    // Solve TV = FCF x (1 + g) / (r - g) for g.
    const denominator = terminalValue.plus(last.freeCashFlow);
    impliedTerminalGrowth = denominator.isZero() ? null : terminalValue.times(rate).minus(last.freeCashFlow).dividedBy(denominator);
  }

  const sumOfPresentValues = years.reduce((s, y) => s.plus(y.presentValue), toDecimal(0));
  const presentValueOfTerminalValue = terminalValue.times(terminalDiscountFactor);
  const enterpriseValue = sumOfPresentValues.plus(presentValueOfTerminalValue);
  const netDebt = toDecimal(inputs.debt).minus(toDecimal(inputs.cash));
  const equityValue = enterpriseValue
    .minus(netDebt)
    .minus(toDecimal(inputs.otherClaims ?? 0))
    .plus(toDecimal(inputs.nonOperatingAssets ?? 0));

  return {
    currency: inputs.currency,
    unit,
    years,
    sumOfPresentValues,
    terminalValue,
    terminalDiscountFactor,
    presentValueOfTerminalValue,
    enterpriseValue,
    terminalShareOfEnterpriseValue: enterpriseValue.isZero() ? toDecimal(0) : presentValueOfTerminalValue.dividedBy(enterpriseValue),
    netDebt,
    equityValue,
    valuePerShare: equityValue.times(unit).dividedBy(shares),
    impliedTerminalMultiple,
    impliedTerminalGrowth,
  };
}
