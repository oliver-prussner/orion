import { savePolicyAction } from "./actions";
import { ResultForm } from "@/lib/ui/result-form";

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

/** A setting on one line: what it is on the left, its number on the right. */
function Limit({ label, name, value, unit = "%", hint }: { label: string; name: string; value: string; unit?: string; hint: string }) {
  const id = `policy-${name}`;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
      <span className="min-w-0 flex-1 basis-32">
        <label htmlFor={id} className="block text-[0.9375rem] font-semibold">
          {label}
        </label>
        <span id={`${id}-hint`} className="block text-[0.84375rem] text-muted">
          {hint}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-2 text-sm text-muted">
        <input id={id} name={name} aria-describedby={`${id}-hint`} defaultValue={value} inputMode="decimal" className={`${field} figure w-18 text-right text-foreground`} />
        <span className="w-9">{unit}</span>
      </span>
    </div>
  );
}

/** Edits the investment policy; every save is a new version. */
export function PolicyForm({ current, suggested }: { current: PolicyFormValues; suggested: boolean }) {
  return (
    <ResultForm action={savePolicyAction} label="Your rules" button="Save your rules" primary className="card flex flex-col gap-4 px-4 pb-4">
      <div className="divide-y divide-border">
        <Limit label="Most in one company" name="maxPositionPercent" value={current.maxPositionPercent} hint="Of everything you own. Empty: no limit." />
        <Limit label="Most in one sector" name="maxSectorPercent" value={current.maxSectorPercent} hint="Of everything you own. Empty: no limit." />
        <Limit label="Most in speculative ideas" name="maxSpeculativePercent" value={current.maxSpeculativePercent} hint="All of them together. Empty: no limit." />
        <Limit label="Return a new idea must beat" name="requiredReturnPercent" value={current.requiredReturnPercent} hint="A year, from its valuation." />
        <Limit label="How long you are investing for" name="horizonYears" value={current.horizonYears} unit="years" hint="Whole years, or empty." />
        <Limit label="Oldest case against for a buy" name="bearCaseMaxAgeDays" value={current.bearCaseMaxAgeDays} unit="days" hint="Older than this needs a fresh one. Empty: 180." />
        <Limit label="Flag buying more after a fall of" name="averagingDownFallPercent" value={current.averagingDownFallPercent} hint="Since your last buy, with nothing new. Empty: 10%." />
        <Limit label="Your marginal tax rate" name="marginalTaxRatePercent" value={current.marginalTaxRatePercent} hint="Only to show a sale after tax. A calculation, not tax advice. Empty: tax not counted." />
      </div>
      <div className="flex flex-col gap-4 border-t border-border pt-4">
        <label className="flex flex-col gap-1 text-[0.9375rem] font-semibold">
          What the money is for
          <textarea name="goals" required rows={4} maxLength={2000} defaultValue={current.goals} className={`${field} font-normal`} />
        </label>
        <label className="flex flex-col gap-1 text-[0.9375rem] font-semibold">
          Other rules, one per line
          <textarea name="otherRules" rows={3} maxLength={4000} defaultValue={current.otherRules} className={`${field} font-normal`} />
        </label>
        <label className="flex flex-col gap-1 text-[0.9375rem] font-semibold">
          What changed and why
          <input name="changeSummary" required maxLength={2000} defaultValue={suggested ? "Started from Orion's suggested rules" : ""} className={`${field} font-normal`} />
        </label>
      </div>
    </ResultForm>
  );
}
