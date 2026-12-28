"use client";

import { useActionState } from "react";
import type { FormState } from "./actions";
import { addCatalystAction } from "./catalyst-actions";
import { CATALYST_KIND_LABELS } from "./catalyst-labels";

const INITIAL: FormState = { status: "idle", message: "" };
const input = "min-h-11 w-full min-w-0 rounded border border-border px-3";
const label = "flex min-w-0 flex-col gap-1.5 text-sm font-medium";

export function NewCatalystForm() {
  const [state, action, pending] = useActionState(addCatalystAction, INITIAL);
  return (
    <form action={action} className="flex flex-col gap-4" aria-label="New catalyst date">
      <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2">
        <label className={label}>
          ASX code
          <input name="code" required maxLength={6} autoComplete="off" placeholder="e.g. BHP" className={`${input} uppercase`} />
        </label>
        <label className={label}>
          Event
          <select name="kind" defaultValue="results" className={input}>
            {Object.entries(CATALYST_KIND_LABELS).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          Date
          <input name="eventDate" type="date" required className={input} />
        </label>
        <label className={label}>
          Status
          <select name="confirmed" defaultValue="confirmed" className={input}>
            <option value="confirmed">Confirmed</option>
            <option value="expected">Expected (not confirmed)</option>
          </select>
        </label>
      </div>
      <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2">
        <label className={label}>
          Title
          <input name="title" required maxLength={200} placeholder="e.g. Half-year results" className={input} />
        </label>
        <label className={label}>
          Source
          <input name="sourceDescription" required maxLength={500} placeholder="e.g. ASX announcement 3 Feb" className={input} />
        </label>
        <label className={label}>
          Link (optional)
          <input name="sourceUrl" type="url" maxLength={1000} placeholder="https://" className={input} />
        </label>
        <button type="submit" disabled={pending} className="btn-primary">
          {pending ? "Adding…" : "Add date"}
        </button>
      </div>
      {state.message && (
        <p role="status" className={state.status === "error" ? "text-[0.9375rem] text-negative" : "text-[0.9375rem] font-medium text-positive"}>
          {state.message}
        </p>
      )}
    </form>
  );
}
