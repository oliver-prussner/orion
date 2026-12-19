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
});
