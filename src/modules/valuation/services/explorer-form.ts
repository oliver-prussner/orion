import { SCENARIO_NAMES, toDecimal, ValuationError } from "@/core/finance";
import { explorerAssetTerms, explorerInputsSchema, type ExplorerInputs, type ExplorerMilestones } from "@/core/valuation/explorer-inputs";
import { MAX_EXPLORER_PROJECTS, MAX_MILESTONE_PHASES } from "./form-fields";
import { cleanNumber, percent, pct, SCENARIO_LABELS, ValuationFormError, type FormValues } from "./form-inputs";

const MILESTONE_KEYS = ["launchValue", "launchYears", "discountRate"] as const;

function years(raw: string | undefined, name: string): number {
  const n = Number(cleanNumber(raw, name));
  if (!Number.isFinite(n) || n < 0 || n > 50) throw new ValuationFormError(`${name} must be from 0 to 50 years.`);
  return n;
}

/** The milestone rows of project `i`, or undefined when none are filled in. */
function milestonesFrom(values: FormValues, i: number, name: string): ExplorerMilestones | undefined {
  const field = (k: string) => (values[`project.${i}.${k}`] ?? "").trim();
  const phases = [];
  for (let k = 1; k <= MAX_MILESTONE_PHASES; k++) {
    const phaseName = field(`phase.${k}.name`);
    const cost = field(`phase.${k}.cost`);
    const when = field(`phase.${k}.years`);
    const chance = field(`phase.${k}.chance`);
    if (!phaseName && !cost && !when && !chance) continue;
    if (!phaseName) throw new ValuationFormError(`Name phase ${k} of ${name}.`);
    phases.push({
      name: phaseName,
      cost: cleanNumber(cost, `the cost of ${phaseName} (${name})`)!,
      yearsFromNow: years(when, `Years until ${phaseName} (${name})`),
      probability: percent(chance, `the chance ${phaseName} passes % (${name})`),
    });
  }
  const used = phases.length > 0 || MILESTONE_KEYS.some((k) => field(k) !== "");
  if (!used) return undefined;
  if (phases.length === 0) throw new ValuationFormError(`Add at least one phase for ${name}, or clear its milestone fields.`);
  return {
    phases,
    valueAtLaunch: cleanNumber(field("launchValue"), `the value at launch of ${name}`)!,
    yearsToLaunch: years(field("launchYears"), `Years to launch (${name})`),
    discountRate: percent(field("discountRate"), `the discount rate % for ${name}`),
  };
}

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
    const milestoneFilled = Object.keys(values).some((k) => k.startsWith(`project.${i}.`) && !["name", "value", "chance", "rationale"].includes(k.slice(`project.${i}.`.length)) && (values[k] ?? "").trim() !== "");
    if (!name && !value && !chance && !milestoneFilled) continue;
    if (!name) throw new ValuationFormError(`Name project ${i}.`);
    const milestones = milestonesFrom(values, i, name);
    if (milestones) {
      if (value || chance) throw new ValuationFormError(`${name}: give either a value and chance, or milestones, not both.`);
      let terms;
      try {
        terms = explorerAssetTerms({ name, unriskedValue: "0", probability: "0", milestones }, toDecimal(cleanNumber(values.unit || "1000000", "the unit")!));
      } catch (error) {
        if (error instanceof ValuationError) throw new ValuationFormError(error.message);
        throw error;
      }
      assets.push({
        name,
        unriskedValue: terms.unriskedValue.toString(),
        probability: terms.probability.toString(),
        rationale: (values[`project.${i}.rationale`] ?? "").trim(),
        milestones,
      });
      continue;
    }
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
    const p = `project.${i + 1}`;
    values[`${p}.name`] = a.name;
    values[`${p}.rationale`] = a.rationale;
    if (!a.milestones) {
      values[`${p}.value`] = a.unriskedValue;
      values[`${p}.chance`] = pct(a.probability);
      return;
    }
    values[`${p}.launchValue`] = a.milestones.valueAtLaunch;
    values[`${p}.launchYears`] = String(a.milestones.yearsToLaunch);
    values[`${p}.discountRate`] = pct(a.milestones.discountRate);
    a.milestones.phases.forEach((ph, k) => {
      values[`${p}.phase.${k + 1}.name`] = ph.name;
      values[`${p}.phase.${k + 1}.cost`] = ph.cost;
      values[`${p}.phase.${k + 1}.years`] = String(ph.yearsFromNow);
      values[`${p}.phase.${k + 1}.chance`] = pct(ph.probability);
    });
  });
  if (inputs.weights) for (const s of SCENARIO_NAMES) values[`weight.${s}`] = pct(inputs.weights[s]);
  return values;
}
