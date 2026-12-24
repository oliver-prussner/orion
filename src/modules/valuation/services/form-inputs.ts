import { medianOfPasses, SCENARIO_NAMES, toDecimal } from "@/core/finance";
import { valuationInputsSchema, type ValuationInputs } from "@/core/valuation/inputs";
import { SCENARIO_LABELS, YEARLY_FIELDS } from "./form-fields";

/**
 * Converts the valuation form (plain strings, percentages as typed by ollie) to
 * the stored input snapshot, and back. Pure, so it is tested without a server.
 *
 * Per scenario, yearly assumptions are comma-separated lists with one value per
 * forecast year; a single value applies to every year.
 */
export type FormValues = Record<string, string>;

export class ValuationFormError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValuationFormError";
  }
}

export const MAX_YEARS = 15;
export { SCENARIO_LABELS, YEARLY_FIELDS } from "./form-fields";

const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;

export function cleanNumber(raw: string | undefined, name: string, { optional = false } = {}): string | undefined {
  const value = (raw ?? "").replace(/[\s,_]/g, "").replace(/%$/, "");
  if (value === "") {
    if (optional) return undefined;
    throw new ValuationFormError(`Enter ${name}.`);
  }
  if (!NUMBER.test(value)) throw new ValuationFormError(`${name} must be a plain number (got "${raw}").`);
  return value;
}

/** "8" (per cent) → "0.08". */
export function percent(raw: string | undefined, name: string): string {
  return toDecimal(cleanNumber(raw, name)!).dividedBy(100).toString();
}

function percentList(raw: string | undefined, name: string, years: number): string[] {
  const parts = (raw ?? "").split(/[;,]/).map((p) => p.trim()).filter((p) => p !== "");
  if (parts.length === 0) throw new ValuationFormError(`Enter ${name}.`);
  if (parts.length === 1) return Array.from({ length: years }, () => percent(parts[0], name));
  if (parts.length !== years) throw new ValuationFormError(`${name} has ${parts.length} values; give one value or one per year (${years}).`);
  return parts.map((p) => percent(p, name));
}

function yearLabels(firstLabel: string | undefined, years: number): string[] {
  const match = /^(\D*)(\d{4})$/.exec((firstLabel ?? "").trim());
  return Array.from({ length: years }, (_, i) => (match ? `${match[1]}${Number(match[2]) + i}` : `Year ${i + 1}`));
}

export function formToInputs(values: FormValues): ValuationInputs {
  const years = Number(values.years);
  if (!Number.isInteger(years) || years < 1 || years > MAX_YEARS) throw new ValuationFormError(`Forecast years must be a whole number from 1 to ${MAX_YEARS}.`);
  const labels = yearLabels(values.firstYear, years);

  const scenarios = Object.fromEntries(
    SCENARIO_NAMES.map((s) => {
      const name = (field: string) => `${SCENARIO_LABELS[s]} ${field}`;
      const lists = Object.fromEntries(YEARLY_FIELDS.map((f) => [f.field, percentList(values[`${s}.${f.key}`], name(f.label.toLowerCase()), years)]));
      const method = values[`${s}.terminalMethod`] === "exit_multiple" ? "exit_multiple" : "perpetuity_growth";
      const terminal =
        method === "exit_multiple"
          ? { method, evToEbitda: cleanNumber(values[`${s}.terminalValue`], name("exit EV/EBITDA multiple"))! }
          : { method, growthRate: percent(values[`${s}.terminalValue`], name("terminal growth %")) };
      return [
        s,
        {
          discountRate: percent(values[`${s}.discountRate`], name("discount rate %")),
          terminal,
          years: labels.map((label, i) => ({
            label,
            revenueGrowth: lists.revenueGrowth![i]!,
            ebitMargin: lists.ebitMargin![i]!,
            taxRate: lists.taxRate![i]!,
            depreciationToRevenue: lists.depreciationToRevenue![i]!,
            capexToRevenue: lists.capexToRevenue![i]!,
            netWorkingCapitalToRevenue: lists.netWorkingCapitalToRevenue![i]!,
          })),
          rationale: (values[`${s}.rationale`] ?? "").trim(),
        },
      ];
    }),
  );

  const weightsGiven = SCENARIO_NAMES.some((s) => (values[`weight.${s}`] ?? "").trim() !== "");
  const weights = weightsGiven ? (Object.fromEntries(SCENARIO_NAMES.map((s) => [s, percent(values[`weight.${s}`], `${SCENARIO_LABELS[s]} probability %`)])) as Record<(typeof SCENARIO_NAMES)[number], string>) : undefined;
  const price = cleanNumber(values.price, "the share price", { optional: true });
  const candidate = {
    format: 1,
    currency: (values.currency ?? "").trim().toUpperCase(),
    unit: values.unit === "1" || values.unit === "1000" ? values.unit : "1000000",
    timing: values.timing === "mid_year" ? "mid_year" : "end_of_year",
    baseRevenue: cleanNumber(values.baseRevenue, "base-year revenue"),
    baseNetWorkingCapital: cleanNumber(values.baseNetWorkingCapital, "base-year working capital"),
    debt: cleanNumber(values.debt, "debt"),
    cash: cleanNumber(values.cash, "cash"),
    otherClaims: cleanNumber(values.otherClaims, "other claims", { optional: true }) ?? "0",
    nonOperatingAssets: cleanNumber(values.nonOperatingAssets, "non-operating assets", { optional: true }) ?? "0",
    sharesOutstanding: cleanNumber(values.sharesOutstanding, "diluted shares"),
    scenarios,
    weights,
    weightPasses: passesStillMedian(values.weightPasses, weights),
    price,
    priceDate: price && values.priceDate ? values.priceDate : undefined,
    requiredMarginOfSafety: percent(values.requiredMarginOfSafety || "25", "required margin of safety %"),
    riskTier: values.riskTier ? values.riskTier : undefined,
    riskTierReason: (values.riskTierReason ?? "").trim() || undefined,
  };
  const parsed = valuationInputsSchema.safeParse(candidate);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    if (issue?.path[0] === "riskTierReason") throw new ValuationFormError(issue.message);
    throw new ValuationFormError(`${issue?.path.join(" ") ?? "Input"}: ${issue?.message ?? "invalid"}`);
  }
  return parsed.data;
}

export const pct = (fraction: string) => toDecimal(fraction).times(100).toDecimalPlaces(6).toString();

/** The form values that reproduce `inputs` (used to start a new version from the latest one). */
/**
 * Three passes at the probabilities from a connector draft (issue #242) are
 * kept only while the probabilities on the form are still their median; once
 * ollie changes them, the passes no longer describe the forecast and are dropped.
 */
function passesStillMedian(raw: string | undefined, weights: Record<string, string> | undefined): ValuationInputs["weightPasses"] {
  if (!raw?.trim() || !weights) return undefined;
  let passes: ValuationInputs["weightPasses"];
  try {
    passes = JSON.parse(raw);
    const median = medianOfPasses(passes!);
    return SCENARIO_NAMES.every((n) => toDecimal(weights[n]!).equals(median.weights[n])) ? passes : undefined;
  } catch {
    return undefined;
  }
}

export function inputsToForm(inputs: ValuationInputs): FormValues {
  const base = inputs.scenarios.base;
  const values: FormValues = {
    currency: inputs.currency,
    unit: inputs.unit,
    timing: inputs.timing,
    years: String(base.years.length),
    firstYear: base.years[0]!.label,
    baseRevenue: inputs.baseRevenue,
    baseNetWorkingCapital: inputs.baseNetWorkingCapital,
    debt: inputs.debt,
    cash: inputs.cash,
    otherClaims: inputs.otherClaims,
    nonOperatingAssets: inputs.nonOperatingAssets,
    sharesOutstanding: inputs.sharesOutstanding,
    price: inputs.price ?? "",
    priceDate: inputs.priceDate ?? "",
    requiredMarginOfSafety: pct(inputs.requiredMarginOfSafety),
    riskTier: inputs.riskTier ?? "",
    riskTierReason: inputs.riskTierReason ?? "",
  };
  for (const s of SCENARIO_NAMES) {
    const sc = inputs.scenarios[s];
    values[`${s}.discountRate`] = pct(sc.discountRate);
    values[`${s}.terminalMethod`] = sc.terminal.method;
    values[`${s}.terminalValue`] = sc.terminal.method === "perpetuity_growth" ? pct(sc.terminal.growthRate) : sc.terminal.evToEbitda;
    values[`${s}.rationale`] = sc.rationale;
    for (const f of YEARLY_FIELDS) {
      const list = sc.years.map((y) => pct(y[f.field]));
      values[`${s}.${f.key}`] = list.every((v) => v === list[0]) ? list[0]! : list.join(", ");
    }
    if (inputs.weights) values[`weight.${s}`] = pct(inputs.weights[s]);
  }
  if (inputs.weightPasses) values.weightPasses = JSON.stringify(inputs.weightPasses);
  return values;
}
