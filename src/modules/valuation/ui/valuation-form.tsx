"use client";

import { useActionState } from "react";
import { SCENARIO_LABELS, YEARLY_FIELDS } from "../services/form-fields";
import { saveValuationAction, type ValuationFormState } from "./actions";
import { Area, Choice, Field, Fields, RiskTier, SaveVersion, UNIT_OPTIONS, type FormValues } from "./form-parts";

const SCENARIOS = ["bear", "base", "bull"] as const;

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
    <form key={JSON.stringify(state)} action={action} className="flex flex-col gap-8">
      <input type="hidden" name="securityId" value={props.securityId} />
      <input type="hidden" name="dataSnapshot" value={props.dataSnapshot} />
      {props.draftId && <input type="hidden" name="draftId" value={props.draftId} />}
      {values.weightPasses && <input type="hidden" name="weightPasses" value={values.weightPasses} />}

      <Fields title="Base year and balance sheet">
        <Field name="asOf" label="Valuation date" type="date" values={values} wide />
        <Field name="currency" label="Currency, e.g. AUD" values={values} />
        <Choice name="unit" label="Amounts in" values={values} fallback="1000000" options={UNIT_OPTIONS} />
        <Field name="baseRevenue" label="Revenue, last full year" values={values} />
        <Field name="baseNetWorkingCapital" label="Working capital, last year end" values={values} />
        <Field name="debt" label="Borrowings" values={values} />
        <Field name="cash" label="Cash" values={values} />
        <Field name="otherClaims" label="Minorities and other claims (optional)" values={values} />
        <Field name="nonOperatingAssets" label="Non-operating assets (optional)" values={values} />
        <Field name="sharesOutstanding" label="Diluted shares (actual number)" values={values} wide />
      </Fields>

      <Fields title="Forecast period">
        <Field name="years" label="Forecast years (1 to 15)" values={values} />
        <Field name="firstYear" label="First year, e.g. FY2027" values={values} />
        <Choice
          name="timing"
          label="Cash flow timing"
          values={values}
          fallback="end_of_year"
          options={[
            { value: "end_of_year", label: "End of each year" },
            { value: "mid_year", label: "Middle of each year" },
          ]}
          wide
        />
      </Fields>

      <fieldset className="min-w-0">
        <legend className="text-lg font-semibold">The three cases</legend>
        <p className="mt-1 text-[0.9375rem] text-muted">
          Type 8 for 8%. For the yearly lines give one figure for every year, or one per year with commas between. Each case is its own full set of assumptions, not a
          haircut of the base case.
        </p>
        <div className="mt-3 grid gap-4 lg:grid-cols-3">
          {SCENARIOS.map((s) => (
            <div key={s} className="card grid grid-cols-2 content-start items-end gap-x-3 gap-y-4 p-4">
              <h3 className="col-span-full font-semibold">{SCENARIO_LABELS[s]} case</h3>
              {YEARLY_FIELDS.map((f) => (
                <Field key={f.key} name={`${s}.${f.key}`} label={f.label} values={values} />
              ))}
              <Field name={`${s}.discountRate`} label="Discount rate %" values={values} />
              <Field name={`weight.${s}`} label="Probability % (optional)" values={values} />
              <Choice
                name={`${s}.terminalMethod`}
                label="Terminal value"
                values={values}
                fallback="perpetuity_growth"
                options={[
                  { value: "perpetuity_growth", label: "Growth forever after the forecast (%)" },
                  { value: "exit_multiple", label: "Sale at an EV/EBITDA multiple (x)" },
                ]}
                wide
              />
              <Field name={`${s}.terminalValue`} label="Terminal growth % or exit multiple" values={values} wide />
              <Area name={`${s}.rationale`} label="Why these assumptions" values={values} rows={3} maxLength={2000} />
            </div>
          ))}
        </div>
      </fieldset>

      <Fields title="Price" intro="Filled from the last stored close when there is one. Leave it empty to value without a price.">
        <Field name="price" label="Share price" values={values} />
        <Field name="requiredMarginOfSafety" label="Required margin of safety %" values={values} />
        <Field name="priceDate" label="Price date" type="date" values={values} wide />
      </Fields>

      <RiskTier values={values} />
      <SaveVersion values={values} isFirstVersion={props.isFirstVersion} pending={pending} label="Value and save version" message={state.message} />
    </form>
  );
}
