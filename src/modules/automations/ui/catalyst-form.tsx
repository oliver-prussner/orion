"use client";

import { useActionState } from "react";
import type { FormState } from "./actions";
import { addCatalystAction } from "./catalyst-actions";
import { CATALYST_KIND_LABELS } from "./catalyst-labels";

const INITIAL: FormState = { status: "idle", message: "" };
const input = "rounded border border-border bg-transparent px-2 py-1.5";
const label = "flex flex-col gap-1 text-sm";

export function NewCatalystForm() {
  const [state, action, pending] = useActionState(addCatalystAction, INITIAL);
  return (
    <form action={action} className="flex flex-col gap-3" aria-label="New catalyst date">
      <div className="flex flex-wrap items-end gap-3">
        <label className={label}>
          ASX code
          <input name="code" required maxLength={6} autoComplete="off" placeholder="e.g. BHP" className={`${input} w-28 uppercase`} />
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
      <div className="flex flex-wrap items-end gap-3">
        <label className={label}>
          Title
          <input name="title" required maxLength={200} placeholder="e.g. Half-year results" className={`${input} w-64`} />
        </label>
        <label className={label}>
          Source
          <input name="sourceDescription" required maxLength={500} placeholder="e.g. ASX announcement 3 Feb" className={`${input} w-64`} />
        </label>
        <label className={label}>
          Link (optional)
          <input name="sourceUrl" type="url" maxLength={1000} placeholder="https://" className={`${input} w-64`} />
        </label>
        <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
          {pending ? "Adding…" : "Add date"}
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
