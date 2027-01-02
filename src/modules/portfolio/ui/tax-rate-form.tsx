import { ResultForm } from "@/lib/ui/result-form";
import { RESIDENT_TAX_BRACKETS } from "../services/tax-brackets";
import { saveTaxRateAction } from "./actions";

/** Asks once for the income band, where the tax rate is missed (D-204). `suggested`: ollie has saved no rules of their own yet. */
export function TaxRateForm({ suggested, why }: { suggested: boolean; why: string }) {
  return (
    <ResultForm action={saveTaxRateAction} label="Your tax rate" button="Save" className="flex flex-col gap-3 text-[0.9375rem]">
      <label className="flex flex-col gap-1">
        <span className="font-semibold">Your taxable income a year</span>
        <span className="text-sm text-muted">{why}</span>
        <select name="rate" required defaultValue="" className="mt-1 rounded border border-border bg-transparent px-2 py-1.5">
          <option value="" disabled>
            Choose
          </option>
          {RESIDENT_TAX_BRACKETS.map((b) => (
            <option key={b.ratePercent} value={b.ratePercent}>
              {b.income}: {b.ratePercent}%
            </option>
          ))}
        </select>
      </label>
      <p className="text-sm text-muted">
        Rates for Australian residents in 2026–27, before the 2% Medicare levy. Only the rate is kept, not your income.
        {suggested && " You have no rules saved yet, so this also saves the limits Orion suggests. You can change any of them later."}
      </p>
    </ResultForm>
  );
}
