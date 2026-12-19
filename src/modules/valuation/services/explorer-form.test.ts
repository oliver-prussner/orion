import { describe, expect, it } from "vitest";
import { runExplorerValuation } from "@/core/valuation/explorer-inputs";
import { explorerInputsToForm, formToExplorerInputs } from "./explorer-form";
import { ValuationFormError } from "./form-inputs";

// Made-up explorer, amounts in millions; percentages typed as numbers.
const form = {
  currency: "aud",
  unit: "1000000",
  "project.1.name": "Project A",
  "project.1.value": "100",
  "project.1.chance": "40",
  "project.1.rationale": "Made-up study.",
  "project.3.name": "Project B",
  "project.3.value": "50",
  "project.3.chance": "20%",
  cash: "10",
  debt: "5",
  corporateCosts: "15",
  sharesOnIssue: "100,000,000",
  fundingNeeded: "20",
  issuePrice: "0.40",
  requiredReturn: "15",
  "weight.bear": "25",
  "weight.base": "50",
  "weight.bull": "25",
  price: "0.30",
  priceDate: "2026-12-18",
  balanceSource: "Made-up quarterly report.",
};

describe("explorer valuation form", () => {
  it("reads projects, skipping empty rows, and percentages", () => {
    const inputs = formToExplorerInputs(form);
    expect(inputs.method).toBe("risked_nav");
    expect(inputs.currency).toBe("AUD");
    expect(inputs.assets.map((a) => [a.name, a.unriskedValue, a.probability])).toEqual([
      ["Project A", "100", "0.4"],
      ["Project B", "50", "0.2"],
    ]);
    expect(inputs.sharesOnIssue).toBe("100000000");
    expect(inputs.requiredReturn).toBe("0.15");
    expect(inputs.requiredMarginOfSafety).toBe("0.25");
    expect(inputs.weights).toEqual({ bear: "0.25", base: "0.5", bull: "0.25" });
  });

  it("round-trips the stored snapshot through the form", () => {
    const inputs = formToExplorerInputs(form);
    const again = formToExplorerInputs(explorerInputsToForm(inputs));
    expect(runExplorerValuation(again)).toEqual(runExplorerValuation(inputs));
  });

  it("explains what is missing", () => {
    expect(() => formToExplorerInputs({ ...form, "project.1.name": "" })).toThrow("Name project 1.");
    expect(() => formToExplorerInputs({ ...form, "project.1.name": "", "project.1.value": "", "project.1.chance": "", "project.3.name": "", "project.3.value": "", "project.3.chance": "" })).toThrow(
      "Add at least one project.",
    );
    expect(() => formToExplorerInputs({ ...form, balanceSource: "" })).toThrow(ValuationFormError);
    expect(() => formToExplorerInputs({ ...form, cash: "ten" })).toThrow(/plain number/);
  });

  // Made-up drug candidate (same figures as the milestones golden test), in millions at 10%.
  const drug = {
    ...form,
    "project.1.name": "Made-up candidate",
    "project.1.value": "",
    "project.1.chance": "",
    "project.1.launchValue": "500",
    "project.1.launchYears": "5",
    "project.1.discountRate": "10",
    "project.1.phase.1.name": "Phase 2",
    "project.1.phase.1.cost": "10",
    "project.1.phase.1.years": "0",
    "project.1.phase.1.chance": "40",
    "project.1.phase.2.name": "Phase 3",
    "project.1.phase.2.cost": "50",
    "project.1.phase.2.years": "2",
    "project.1.phase.2.chance": "60",
    "project.1.phase.3.name": "Approval",
    "project.1.phase.3.cost": "5",
    "project.1.phase.3.years": "4",
    "project.1.phase.3.chance": "90",
  };

  it("values a milestone project from its phases: base case is the rNPV, bull case every phase passing", () => {
    const inputs = formToExplorerInputs(drug);
    const a = inputs.assets[0]!;
    expect(a.milestones?.phases.map((p) => [p.name, p.cost, p.yearsFromNow, p.probability])).toEqual([
      ["Phase 2", "10", 0, "0.4"],
      ["Phase 3", "50", 2, "0.6"],
      ["Approval", "5", 4, "0.9"],
    ]);
    expect(Number(a.unriskedValue).toFixed(6)).toBe("255.723280");
    expect(Number(a.probability).toFixed(6)).toBe("0.155289");
    const out = runExplorerValuation(inputs);
    // Project B adds 50 x 0.2 = 10 to the base case; the candidate adds its rNPV of 39.710961.
    expect(Number(out.scenarios.base.riskedAssetValue).toFixed(6)).toBe("49.710961");
    expect(Number(out.scenarios.bull.riskedAssetValue).toFixed(6)).toBe("305.723280");
    expect(formToExplorerInputs(explorerInputsToForm(inputs))).toEqual(inputs);
  });

  it("refuses a project with both a value and milestones, and unnamed phases", () => {
    expect(() => formToExplorerInputs({ ...drug, "project.1.value": "100", "project.1.chance": "40" })).toThrow(/either a value and chance, or milestones/);
    expect(() => formToExplorerInputs({ ...drug, "project.1.phase.2.name": "" })).toThrow(/Name phase 2/);
    expect(() => formToExplorerInputs({ ...drug, "project.1.launchYears": "3" })).toThrow(/before the last phase/);
  });
});
