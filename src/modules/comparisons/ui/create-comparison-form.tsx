"use client";

import { useActionState } from "react";
import { createComparisonAction, type FormState } from "./actions";

const INITIAL: FormState = { status: "idle", message: "" };
const field = "rounded border border-border bg-transparent px-2 py-1.5";

export interface CompanyChoice {
  id: string;
  label: string;
  /** "held", "watched" or "held, watched" */
  why: string;
}

export function CreateComparisonForm({ choices = [] }: { choices?: CompanyChoice[] }) {
  const [state, action, pending] = useActionState(createComparisonAction, INITIAL);
  return (
    <form key={state.message} action={action} className="flex max-w-xl flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm">
        Comparison name
        <input name="name" required maxLength={80} defaultValue={state.values?.name} placeholder="e.g. Copper miners" className={field} />
      </label>
      {choices.length > 0 && (
        <fieldset className="flex flex-col gap-1 text-sm">
          <legend className="mb-1">Your holdings and watchlists</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {choices.map((c) => (
              <label key={c.id} className="flex items-center gap-1.5">
                <input type="checkbox" name="pick" value={c.id} />
                {c.label} <span className="text-xs text-muted">({c.why})</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <label className="flex flex-col gap-1 text-sm">
        Companies
        <input name="companies" maxLength={400} defaultValue={state.values?.companies} placeholder="e.g. BHP, RIO, NYSE:FCX" className={field} />
        <span className="text-xs text-muted">Two to ten companies in all, ticked or typed. Bare codes are ASX; prefix US codes with NYSE: or NASDAQ:. The first company anchors the financial years.</span>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        What do you want to find out? (optional)
        <textarea name="purpose" maxLength={500} rows={2} defaultValue={state.values?.purpose} className={field} />
      </label>
      <div>
        <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
          {pending ? "Creating…" : "Create comparison"}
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
