"use client";

import { useActionState } from "react";
import { MAX_EXPLORER_PROJECTS, MAX_MILESTONE_PHASES, SCENARIO_LABELS } from "../services/form-fields";
import { saveValuationAction, type ValuationFormState } from "./actions";
import { Choice, Field, Fields, RiskTier, SaveVersion, TextField, UNIT_OPTIONS, type FormValues } from "./form-parts";

const SCENARIOS = ["bear", "base", "bull"] as const;

/** Milestone rows for project `n`: open when any are filled in. */
function MilestoneFields({ n, values }: { n: number; values: FormValues }) {
  const p = `project.${n}`;
  const filled = Object.keys(values).some((k) => k.startsWith(`${p}.`) && /\.(launchValue|launchYears|discountRate|phase\.)/.test(k) && (values[k] ?? "") !== "");
  return (
    <details open={filled} className="col-span-full text-[0.9375rem]">
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-accent">Milestones (drug candidate or other gated project)</summary>
      <p className="text-sm text-muted">
        Each phase costs money and passes with a chance; a phase is only paid for if every earlier one passed. Orion works out the value if every phase passes and the
        risk-adjusted value (rNPV), which becomes the base case. Amounts are in the unit chosen below, for the company&apos;s share.
      </p>
      <div className="mt-3 grid grid-cols-2 items-end gap-x-3 gap-y-4 md:grid-cols-4">
        <Field name={`${p}.launchValue`} label="Value of sales at launch" values={values} />
        <Field name={`${p}.launchYears`} label="Years to launch" values={values} />
        <Field name={`${p}.discountRate`} label="Discount rate %" values={values} />
      </div>
      {Array.from({ length: MAX_MILESTONE_PHASES }, (_, i) => i + 1).map((k) => (
        <div key={k} className="mt-4 grid grid-cols-2 items-end gap-x-3 gap-y-4 border-t border-border pt-4 md:grid-cols-4">
          <Field name={`${p}.phase.${k}.name`} label={`Phase ${k}`} values={values} />
          <Field name={`${p}.phase.${k}.cost`} label="Cost" values={values} />
          <Field name={`${p}.phase.${k}.years`} label="Years from now" values={values} />
          <Field name={`${p}.phase.${k}.chance`} label="Chance it passes %" values={values} />
        </div>
      ))}
    </details>
  );
}

/**
 * The explorer valuation form (issue #198): for a company with projects but no
 * cash flows to forecast. Each project is valued as if developed and risked by
 * the chance it is; the bear case is every project failing, the bull case every
 * project built.
 */
export function ExplorerForm(props: { securityId: string; defaults: FormValues; dataSnapshot: string; asOf: string; isFirstVersion: boolean }) {
  const initial: ValuationFormState = { status: "idle", message: "" };
  const [state, action, pending] = useActionState(saveValuationAction, initial);
  const values = state.values ?? { ...props.defaults, asOf: props.asOf };

  return (
    <form key={JSON.stringify(state)} action={action} aria-label="Explorer valuation" className="flex flex-col gap-8">
      <input type="hidden" name="securityId" value={props.securityId} />
      <input type="hidden" name="dataSnapshot" value={props.dataSnapshot} />
      <input type="hidden" name="method" value="risked_nav" />

      <fieldset className="min-w-0">
        <legend className="text-lg font-semibold">Projects</legend>
        <p className="mt-1 text-[0.9375rem] text-muted">
          Value each project as if it is developed: the company&apos;s share, after its own build cost, from a study, a peer deal or your estimate. Then give the chance it is
          developed (40 means 40%). For a project that must pass gates, such as a drug candidate, leave value and chance empty and fill in its milestones instead. Leave
          unused projects empty.
        </p>
        <div className="mt-3 flex flex-col gap-4">
          {Array.from({ length: MAX_EXPLORER_PROJECTS }, (_, i) => i + 1).map((n) => (
            <div key={n} className="card grid grid-cols-2 items-end gap-x-3 gap-y-4 p-4 pb-2 md:grid-cols-3">
              <div className="col-span-full md:col-span-1">
                <Field name={`project.${n}.name`} label={`Project ${n}`} values={values} />
              </div>
              <Field name={`project.${n}.value`} label="Value if developed" values={values} />
              <Field name={`project.${n}.chance`} label="Chance developed %" values={values} />
              <TextField name={`project.${n}.rationale`} label="Where the value and chance come from" values={values} maxLength={1000} />
              <MilestoneFields n={n} values={values} />
            </div>
          ))}
        </div>
      </fieldset>

      <Fields title="Balance sheet and funding">
        <Field name="asOf" label="Valuation date" type="date" values={values} wide />
        <Field name="currency" label="Currency, e.g. AUD" values={values} />
        <Choice name="unit" label="Amounts in" values={values} fallback="1000000" options={UNIT_OPTIONS} />
        <Field name="cash" label="Cash" values={values} />
        <Field name="debt" label="Borrowings" values={values} />
        <Field name="corporateCosts" label="Head office costs, present value (optional)" values={values} />
        <Field name="sharesOnIssue" label="Shares on issue (actual number)" values={values} />
        <Field name="fundingNeeded" label="Cash still to raise, 0 if funded" values={values} />
        <Field name="issuePrice" label="Assumed raise price per share" values={values} />
        <TextField name="balanceSource" label="Where cash, borrowings and shares come from" values={values} maxLength={500} placeholder="e.g. quarterly cash flow report, Sep 2027" />
      </Fields>

      <Fields title="Return and probabilities">
        <Field name="requiredReturn" label="Required yearly return %" values={values} />
        {SCENARIOS.map((s) => (
          <Field key={s} name={`weight.${s}`} label={`${SCENARIO_LABELS[s]} probability % (optional)`} values={values} />
        ))}
      </Fields>

      <Fields title="Price" intro="Filled from the last stored close when there is one. Leave it empty to value without a price.">
        <Field name="price" label="Share price" values={values} />
        <Field name="requiredMarginOfSafety" label="Required margin of safety %" values={values} />
        <Field name="priceDate" label="Price date" type="date" values={values} wide />
      </Fields>

      <RiskTier values={values} />
      <SaveVersion values={values} isFirstVersion={props.isFirstVersion} pending={pending} label="Value projects and save version" message={state.message} />
    </form>
  );
}
