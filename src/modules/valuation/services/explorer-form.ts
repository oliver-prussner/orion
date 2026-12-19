import { SCENARIO_NAMES } from "@/core/finance";
import { explorerInputsSchema, type ExplorerInputs } from "@/core/valuation/explorer-inputs";
import { MAX_EXPLORER_PROJECTS } from "./form-fields";
import { cleanNumber, percent, pct, SCENARIO_LABELS, ValuationFormError, type FormValues } from "./form-inputs";

/**
 * Converts the explorer valuation form (issue #198) to the stored snapshot and
 * back. Projects are numbered rows `project.N.name` etc.; a row with no name
 * and no value is ignored. Percentages are typed as numbers (40 means 40%).
 */
export function formToExplorerInputs(values: FormValues): ExplorerInputs {
  const assets = [];
  for (let i = 1; i <= MAX_EXPLORER_PROJECTS; i++) {
    const name = (values[`project.${i}.name`] ?? "").trim();
    const value = (values[`project.${i}.value`] ?? "").trim();
    const chance = (values[`project.${i}.chance`] ?? "").trim();
    if (!name && !value && !chance) continue;
    if (!name) throw new ValuationFormError(`Name project ${i}.`);
    assets.push({
      name,
      unriskedValue: cleanNumber(value, `the value of ${name} if developed`)!,
      probability: percent(chance, `the chance ${name} is developed %`),
      rationale: (values[`project.${i}.rationale`] ?? "").trim(),
    });
  }
  if (assets.length === 0) throw new ValuationFormError("Add at least one project.");
  const weightsGiven = SCENARIO_NAMES.some((s) => (values[`weight.${s}`] ?? "").trim() !== "");
  const price = cleanNumber(values.price, "the share price", { optional: true });
  const issuePrice = cleanNumber(values.issuePrice, "the issue price", { optional: true });
  const candidate = {
    format: 1,
    method: "risked_nav",
    currency: (values.currency ?? "").trim().toUpperCase(),
    unit: values.unit || "1000000",
    assets,
    cash: cleanNumber(values.cash, "cash")!,
    debt: cleanNumber(values.debt, "borrowings")!,
    corporateCosts: cleanNumber(values.corporateCosts || "0", "head office costs")!,
    sharesOnIssue: cleanNumber(values.sharesOnIssue, "shares on issue")!,
    fundingNeeded: cleanNumber(values.fundingNeeded || "0", "funding still needed")!,
    ...(issuePrice ? { issuePrice } : {}),
    requiredReturn: percent(values.requiredReturn, "required yearly return %"),
    weights: weightsGiven ? Object.fromEntries(SCENARIO_NAMES.map((s) => [s, percent(values[`weight.${s}`], `${SCENARIO_LABELS[s]} probability %`)])) : undefined,
    price,
    priceDate: price && values.priceDate ? values.priceDate : undefined,
    requiredMarginOfSafety: percent(values.requiredMarginOfSafety || "25", "required margin of safety %"),
    riskTier: values.riskTier ? values.riskTier : undefined,
    riskTierReason: (values.riskTierReason ?? "").trim() || undefined,
    balanceSource: (values.balanceSource ?? "").trim(),
  };
  const parsed = explorerInputsSchema.safeParse(candidate);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    if (issue && ["riskTierReason", "balanceSource", "currency"].includes(String(issue.path[0]))) throw new ValuationFormError(issue.message);
    throw new ValuationFormError(`${issue?.path.join(" ") ?? "Input"}: ${issue?.message ?? "invalid"}`);
  }
  return parsed.data;
}

/** The form values that reproduce `inputs` (to start a new version from the latest one). */
export function explorerInputsToForm(inputs: ExplorerInputs): FormValues {
  const values: FormValues = {
    currency: inputs.currency,
    unit: inputs.unit,
    cash: inputs.cash,
    debt: inputs.debt,
    corporateCosts: inputs.corporateCosts,
    sharesOnIssue: inputs.sharesOnIssue,
    fundingNeeded: inputs.fundingNeeded,
    issuePrice: inputs.issuePrice ?? "",
    requiredReturn: pct(inputs.requiredReturn),
    price: inputs.price ?? "",
    priceDate: inputs.priceDate ?? "",
    requiredMarginOfSafety: pct(inputs.requiredMarginOfSafety),
    riskTier: inputs.riskTier ?? "",
    riskTierReason: inputs.riskTierReason ?? "",
    balanceSource: inputs.balanceSource,
  };
  inputs.assets.forEach((a, i) => {
    values[`project.${i + 1}.name`] = a.name;
    values[`project.${i + 1}.value`] = a.unriskedValue;
    values[`project.${i + 1}.chance`] = pct(a.probability);
    values[`project.${i + 1}.rationale`] = a.rationale;
  });
  if (inputs.weights) for (const s of SCENARIO_NAMES) values[`weight.${s}`] = pct(inputs.weights[s]);
  return values;
}
