"use client";

import { useActionState } from "react";
import { MAX_EXPLORER_PROJECTS, MAX_MILESTONE_PHASES, RISK_TIER_OPTIONS, SCENARIO_LABELS } from "../services/form-fields";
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

/** Milestone rows for project `n`: open when any are filled in. */
function MilestoneFields({ n, values }: { n: number; values: FormValues }) {
  const p = `project.${n}`;
  const filled = Object.keys(values).some((k) => k.startsWith(`${p}.`) && /\.(launchValue|launchYears|discountRate|phase\.)/.test(k) && (values[k] ?? "") !== "");
  return (
    <details open={filled} className="w-full text-sm">
      <summary className="cursor-pointer">Milestones (drug candidate or other gated project)</summary>
      <p className="mt-2 text-xs text-muted">
        Each phase costs money and passes with a chance; a phase is only paid for if every earlier one passed. Orion works out the value if every phase passes and the
        risk-adjusted value (rNPV), which becomes the base case. Amounts are in the unit chosen below, for the company&apos;s share.
      </p>
      <div className="mt-2 flex flex-wrap gap-3">
        <Field name={`${p}.launchValue`} label="Value at launch" values={values} hint="Value of sales after launch, at the launch date" />
        <Field name={`${p}.launchYears`} label="Years to launch" values={values} />
        <Field name={`${p}.discountRate`} label="Discount rate %" values={values} />
      </div>
      <div className="mt-2 flex flex-col gap-2">
        {Array.from({ length: MAX_MILESTONE_PHASES }, (_, i) => i + 1).map((k) => (
          <div key={k} className="flex flex-wrap items-end gap-3">
            <Field name={`${p}.phase.${k}.name`} label={`Phase ${k}`} values={values} />
            <Field name={`${p}.phase.${k}.cost`} label="Cost" values={values} />
            <Field name={`${p}.phase.${k}.years`} label="Years from now" values={values} />
            <Field name={`${p}.phase.${k}.chance`} label="Chance it passes %" values={values} />
          </div>
        ))}
      </div>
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
    <form key={JSON.stringify(state)} action={action} aria-label="Explorer valuation" className="flex flex-col gap-6">
      <input type="hidden" name="securityId" value={props.securityId} />
      <input type="hidden" name="dataSnapshot" value={props.dataSnapshot} />
      <input type="hidden" name="method" value="risked_nav" />

      <fieldset>
        <legend className="mb-2 font-medium">Projects</legend>
        <p className="mb-3 text-sm text-muted">
          Value each project as if it is developed: the company&apos;s share, after its own build cost, from a study, a peer deal or your estimate. Then give the chance it is
          developed (40 means 40%). For a drug candidate or another project that must pass gates, leave value and chance empty and fill in its milestones instead.
          Leave unused rows empty.
        </p>
        <div className="flex flex-col gap-3">
          {Array.from({ length: MAX_EXPLORER_PROJECTS }, (_, i) => i + 1).map((n) => (
            <div key={n} className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3">
              <Field name={`project.${n}.name`} label={`Project ${n}`} values={values} />
              <Field name={`project.${n}.value`} label="Value if developed" values={values} />
              <Field name={`project.${n}.chance`} label="Chance developed %" values={values} />
              <label className="flex min-w-64 flex-1 flex-col gap-1 text-sm">
                Where the value and chance come from
                <input name={`project.${n}.rationale`} maxLength={1000} defaultValue={values[`project.${n}.rationale`] ?? ""} className={`${input} w-full`} />
              </label>
              <MilestoneFields n={n} values={values} />
            </div>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-wrap gap-4">
        <legend className="mb-2 font-medium">Balance sheet and funding</legend>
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
        <Field name="cash" label="Cash" values={values} />
        <Field name="debt" label="Borrowings" values={values} />
        <Field name="corporateCosts" label="Head office costs, present value" values={values} hint="Optional" />
        <Field name="sharesOnIssue" label="Shares on issue (actual number)" values={values} />
        <Field name="fundingNeeded" label="Cash still to raise" values={values} hint="0 if funded" />
        <Field name="issuePrice" label="Assumed raise price per share" values={values} hint="Needed when cash is still to raise" />
        <label className="flex min-w-64 flex-1 flex-col gap-1 text-sm">
          Where cash, borrowings and shares come from
          <input name="balanceSource" maxLength={500} defaultValue={values.balanceSource ?? ""} className={`${input} w-full`} placeholder="e.g. quarterly cash flow report, Sep 2027" />
        </label>
      </fieldset>

      <fieldset className="flex flex-wrap gap-4">
        <legend className="mb-2 font-medium">Return and probabilities</legend>
        <Field name="requiredReturn" label="Required yearly return %" values={values} />
        {SCENARIOS.map((s) => (
          <Field key={s} name={`weight.${s}`} label={`${SCENARIO_LABELS[s]} probability % (optional)`} values={values} />
        ))}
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
          {pending ? "Valuing…" : "Value projects and save version"}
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
