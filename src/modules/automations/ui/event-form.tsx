"use client";

import { useActionState } from "react";
import type { FormState } from "./actions";
import { addEventAction } from "./event-actions";
import { EVENT_CATEGORY_LABELS } from "./event-labels";

const INITIAL: FormState = { status: "idle", message: "" };
const input = "rounded border border-border bg-transparent px-2 py-1.5";
const label = "flex flex-col gap-1 text-sm";

export function NewEventForm() {
  const [state, action, pending] = useActionState(addEventAction, INITIAL);
  return (
    <form action={action} className="flex flex-col gap-3" aria-label="Record an announcement">
      <div className="flex flex-wrap items-end gap-3">
        <label className={label}>
          ASX code
          <input name="code" required maxLength={6} autoComplete="off" placeholder="e.g. BHP" className={`${input} w-28 uppercase`} />
        </label>
        <label className={label}>
          Released
          <input name="occurredOn" type="date" required className={input} />
        </label>
        <label className={label}>
          About
          <select name="category" defaultValue="other" className={input}>
            {Object.entries(EVENT_CATEGORY_LABELS).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="priceSensitive" />
          Price sensitive
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className={label}>
          Headline
          <input name="title" required maxLength={300} placeholder="e.g. Quarterly activities report" className={`${input} w-72`} />
        </label>
        <label className={label}>
          Where you read it
          <input name="sourceDescription" required maxLength={500} placeholder="e.g. ASX announcements page" className={`${input} w-64`} />
        </label>
        <label className={label}>
          Link (optional)
          <input name="url" type="url" maxLength={1000} placeholder="https://" className={`${input} w-64`} />
        </label>
        <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
          {pending ? "Saving…" : "Record announcement"}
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
