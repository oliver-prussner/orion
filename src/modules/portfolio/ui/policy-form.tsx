"use client";

import { useActionState } from "react";
import { savePolicyAction, type FormState } from "./actions";

const INITIAL: FormState = { status: "idle", message: "" };
const field = "rounded border border-border bg-transparent px-2 py-1.5 text-sm";

export interface PolicyFormValues {
  goals: string;
  horizonYears: string;
  maxPositionPercent: string;
  maxSectorPercent: string;
  maxSpeculativePercent: string;
  requiredReturnPercent: string;
  bearCaseMaxAgeDays: string;
  averagingDownFallPercent: string;
  marginalTaxRatePercent: string;
  otherRules: string;
}

function Limit({ label, name, value, hint }: { label: string; name: string; value: string; hint: string }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      {label}
      <input name={name} defaultValue={value} inputMode="decimal" className={field} />
      <span className="text-xs text-muted">{hint}</span>
    </label>
  );
}

/** Edits the investment policy; every save is a new version. */
export function PolicyForm({ current }: { current: PolicyFormValues }) {
  const [state, action, pending] = useActionState(savePolicyAction, INITIAL);
  return (
    <form action={action} aria-label="Change the investment policy" className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm">
        Goals
        <textarea name="goals" required rows={3} maxLength={2000} defaultValue={current.goals} className={field} />
        <span className="text-xs text-muted">What the money is for and what success looks like.</span>
      </label>
      <div className="grid gap-3 sm:grid-cols-3">
        <Limit label="Horizon (years)" name="horizonYears" value={current.horizonYears} hint="Whole years, or blank." />
        <Limit label="Largest position %" name="maxPositionPercent" value={current.maxPositionPercent} hint="Of the portfolio. Blank: no limit." />
        <Limit label="Largest sector %" name="maxSectorPercent" value={current.maxSectorPercent} hint="Of the portfolio. Blank: no limit." />
        <Limit label="Speculative ideas %" name="maxSpeculativePercent" value={current.maxSpeculativePercent} hint="Combined share. Blank: no limit." />
        <Limit label="Required return % a year" name="requiredReturnPercent" value={current.requiredReturnPercent} hint="What a new idea must be expected to beat." />
        <Limit label="Bear case age for a buy, days" name="bearCaseMaxAgeDays" value={current.bearCaseMaxAgeDays} hint="How fresh the bear case must be. Blank: 180 days." />
        <Limit label="Averaging-down flag at a fall of %" name="averagingDownFallPercent" value={current.averagingDownFallPercent} hint="Buying again this far below the last buy, with nothing new, is flagged. Blank: 10%." />
        <Limit
          label="Your marginal tax rate %"
          name="marginalTaxRatePercent"
          value={current.marginalTaxRatePercent}
          hint="Optional. Used only to show sell decisions after capital gains tax, with the 50% discount for shares held over 12 months. A calculation, not tax advice. Blank: tax not counted."
        />
      </div>
      <label className="flex flex-col gap-1 text-sm">
        Other rules, one per line
        <textarea name="otherRules" rows={3} maxLength={4000} defaultValue={current.otherRules} className={field} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        What changed and why
        <input name="changeSummary" required maxLength={2000} className={field} />
      </label>
      <div>
        <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
          {pending ? "Saving…" : "Save as new policy version"}
        </button>
      </div>
      {state.message && (
        <p role="status" className={state.status === "error" ? "text-sm text-negative" : "text-sm"}>
          {state.message}
        </p>
      )}
    </form>
  );
}
