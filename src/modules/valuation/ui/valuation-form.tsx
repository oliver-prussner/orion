"use client";

import { useActionState } from "react";
import { RISK_TIER_OPTIONS, SCENARIO_LABELS, YEARLY_FIELDS } from "../services/form-fields";
import { saveValuationAction, type ValuationFormState } from "./actions";

type FormValues = Record<string, string>;

const SCENARIOS = ["bear", "base", "bull"] as const;
const input = "rounded border border-border bg-transparent px-2 py-1.5";

function Field({ name, label, values, hint, wide, type = "text" }: { name: string; label: string; values: FormValues; hint?: string; wide?: boolean; type?: string }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      {label}
      <input name={name} type={type} inputMode={type === "text" ? "decimal" : undefined} autoComplete="off" defaultValue={values[name] ?? ""} className={`${input} ${wide ? "w-full" : "w-36"}`} />
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

export function ValuationForm(props: {
  securityId: string;
  defaults: FormValues;
  dataSnapshot: string;
  asOf: string;
  isFirstVersion: boolean;
  /** A connector draft (issue #249) the form was filled from; marked used when the version is saved. */
  draftId?: string;
}) {
  const initial: ValuationFormState = { status: "idle", message: "" };
  const [state, action, pending] = useActionState(saveValuationAction, initial);
  const values = state.values ?? { ...props.defaults, asOf: props.asOf };

  return (
    <form key={JSON.stringify(state)} action={action} className="flex flex-col gap-6">
      <input type="hidden" name="securityId" value={props.securityId} />
      <input type="hidden" name="dataSnapshot" value={props.dataSnapshot} />
      {props.draftId && <input type="hidden" name="draftId" value={props.draftId} />}
      {values.weightPasses && <input type="hidden" name="weightPasses" value={values.weightPasses} />}

      <fieldset className="flex flex-wrap gap-4">
        <legend className="mb-2 font-medium">Base year and balance sheet</legend>
        <Field name="asOf" label="Valuation date" type="date" values={values} />
        <Field name="currency" label="Currency" values={values} hint="e.g. AUD or USD" />
        <label className="flex flex-col gap-1 text-sm">
          Amounts in
          <select name="unit" defaultValue={values.unit ?? "1000000"} className={input}>
            <option value="1000000">Millions</option>
            <option value="1000">Thousands</option>
            <option value="1">Units</option>
          </select>
        </label>
        <Field name="baseRevenue" label="Revenue, last full year" values={values} />
        <Field name="baseNetWorkingCapital" label="Working capital, last year end" values={values} />
        <Field name="debt" label="Borrowings" values={values} />
        <Field name="cash" label="Cash" values={values} />
        <Field name="otherClaims" label="Minorities and other claims" values={values} hint="Optional" />
        <Field name="nonOperatingAssets" label="Non-operating assets" values={values} hint="Optional, e.g. investments" />
        <Field name="sharesOutstanding" label="Diluted shares (actual number)" values={values} />
      </fieldset>

      <fieldset className="flex flex-wrap gap-4">
        <legend className="mb-2 font-medium">Forecast period</legend>
        <Field name="years" label="Forecast years" values={values} hint="1 to 15" />
        <Field name="firstYear" label="First forecast year" values={values} hint="e.g. FY2027" />
        <label className="flex flex-col gap-1 text-sm">
          Cash flow timing
          <select name="timing" defaultValue={values.timing ?? "end_of_year"} className={input}>
            <option value="end_of_year">End of each year</option>
            <option value="mid_year">Middle of each year</option>
          </select>
        </label>
      </fieldset>

      <fieldset>
        <legend className="mb-2 font-medium">Scenarios</legend>
        <p className="mb-3 text-sm text-muted">
          Percentages as numbers (8 means 8%). For yearly lines give one value for every year, or one value per year separated by commas. Each scenario is a full
          set of assumptions, not a haircut of the base case.
        </p>
        <div className="grid gap-6 md:grid-cols-3">
          {SCENARIOS.map((s) => (
            <div key={s} className="flex flex-col gap-3 rounded-lg border border-border p-4">
              <h3 className="font-medium">{SCENARIO_LABELS[s]} case</h3>
              {YEARLY_FIELDS.map((f) => (
                <Field key={f.key} name={`${s}.${f.key}`} label={f.label} values={values} wide />
              ))}
              <Field name={`${s}.discountRate`} label="Discount rate %" values={values} wide />
              <label className="flex flex-col gap-1 text-sm">
                Terminal value
                <select name={`${s}.terminalMethod`} defaultValue={values[`${s}.terminalMethod`] ?? "perpetuity_growth"} className={input}>
                  <option value="perpetuity_growth">Growth forever after the forecast (%)</option>
                  <option value="exit_multiple">Sale at an EV/EBITDA multiple (x)</option>
                </select>
              </label>
              <Field name={`${s}.terminalValue`} label="Terminal growth % or exit multiple" values={values} wide />
              <Field name={`weight.${s}`} label="Probability % (optional)" values={values} wide />
              <label className="flex flex-col gap-1 text-sm">
                Why these assumptions
                <textarea name={`${s}.rationale`} rows={3} maxLength={2000} defaultValue={values[`${s}.rationale`] ?? ""} className={input} />
              </label>
            </div>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-wrap gap-4">
        <legend className="mb-2 font-medium">Price</legend>
        <Field name="price" label="Share price" values={values} hint="Optional; filled from the last stored close" />
        <Field name="priceDate" label="Price date" type="date" values={values} />
        <Field name="requiredMarginOfSafety" label="Required margin of safety %" values={values} />
      </fieldset>

      <fieldset className="flex flex-wrap gap-4">
        <legend className="mb-2 font-medium">Risk tier</legend>
        <label className="flex flex-col gap-1 text-sm">
          Tier (your judgement)
          <select name="riskTier" defaultValue={values.riskTier ?? ""} className={input}>
            <option value="">Not chosen</option>
            {RISK_TIER_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-64 flex-1 flex-col gap-1 text-sm">
          Why this tier
          <input name="riskTierReason" maxLength={1000} defaultValue={values.riskTierReason ?? ""} className={`${input} w-full`} />
        </label>
      </fieldset>

      <label className="flex flex-col gap-1 text-sm">
        Notes: reasons, limitations and uncertainties
        <textarea name="notes" rows={4} maxLength={5000} defaultValue={values.notes ?? ""} className={input} />
      </label>
      {!props.isFirstVersion && (
        <label className="flex flex-col gap-1 text-sm">
          What changed since the previous version
          <input name="changeSummary" required maxLength={500} defaultValue={values.changeSummary ?? ""} className={`${input} w-full`} />
        </label>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
          {pending ? "Valuing…" : "Value and save version"}
        </button>
        <span className="text-xs text-muted">Saved versions cannot be changed; a correction is a new version.</span>
      </div>
      {state.message && (
        <p role="status" className="text-sm text-red-600">
          {state.message}
        </p>
      )}
    </form>
  );
}
