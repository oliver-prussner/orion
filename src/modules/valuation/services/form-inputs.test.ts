import { describe, expect, it } from "vitest";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { runValuation } from "@/core/valuation/inputs";
import { formToInputs, inputsToForm, ValuationFormError } from "./form-inputs";

describe("valuation form", () => {
  it("round-trips the stored snapshot through the form", () => {
    // Numbers may be written differently ("0.1" for "0.10") but value identically.
    const again = formToInputs(inputsToForm(exampleValuationInputs));
    expect(runValuation(again)).toEqual(runValuation(exampleValuationInputs));
    expect(inputsToForm(again)).toEqual(inputsToForm(exampleValuationInputs));
  });

  it("keeps three probability passes while the probabilities are still their median (issue #242)", () => {
    const weightPasses = [
      { bear: "0.2", base: "0.5", bull: "0.3" },
      { bear: "0.25", base: "0.55", bull: "0.2" },
      { bear: "0.3", base: "0.45", bull: "0.25" },
    ];
    const withPasses = { ...exampleValuationInputs, weights: { bear: "0.25", base: "0.5", bull: "0.25" }, weightPasses };
    expect(formToInputs(inputsToForm(withPasses)).weightPasses).toEqual(weightPasses);
    // ollie changes the probabilities on the form: the passes no longer describe them and are dropped.
    const changed = { ...inputsToForm(withPasses), "weight.bear": "30", "weight.base": "45" };
    expect(formToInputs(changed).weightPasses).toBeUndefined();
  });

  it("reads percentages, per-year lists and fiscal-year labels", () => {
    const form = { ...inputsToForm(exampleValuationInputs), "base.growth": "12, 8", firstYear: "FY2030" };
    const inputs = formToInputs(form);
    expect(inputs.scenarios.base.years.map((y) => [y.label, y.revenueGrowth])).toEqual([
      ["FY2030", "0.12"],
      ["FY2031", "0.08"],
    ]);
  });

  it("explains mistakes in plain words", () => {
    const form = inputsToForm(exampleValuationInputs);
    expect(() => formToInputs({ ...form, "bear.growth": "1, 2, 3" })).toThrow(/3 values; give one value or one per year \(2\)/);
    expect(() => formToInputs({ ...form, baseRevenue: "abc" })).toThrow(ValuationFormError);
    expect(() => formToInputs({ ...form, years: "0" })).toThrow(/Forecast years/);
  });
});
