"use client";

import { useActionState } from "react";
import type { FormState } from "./actions";
import { addEventAction } from "./event-actions";
import { EVENT_CATEGORY_LABELS } from "./event-labels";

const INITIAL: FormState = { status: "idle", message: "" };
const input = "min-h-11 w-full min-w-0 rounded border border-border px-3";
const label = "flex min-w-0 flex-col gap-1.5 text-sm font-medium";

export function NewEventForm() {
  const [state, action, pending] = useActionState(addEventAction, INITIAL);
  return (
    <form action={action} className="flex flex-col gap-4" aria-label="Record an announcement">
      <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2">
        <label className={label}>
          ASX code
          <input name="code" required maxLength={6} autoComplete="off" placeholder="e.g. BHP" className={`${input} uppercase`} />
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
        <label className="flex min-h-11 items-center gap-3 text-[0.9375rem]">
          <input type="checkbox" name="priceSensitive" />
          Price sensitive
        </label>
      </div>
      <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2">
        <label className={label}>
          Headline
          <input name="title" required maxLength={300} placeholder="e.g. Quarterly activities report" className={input} />
        </label>
        <label className={label}>
          Where you read it
          <input name="sourceDescription" required maxLength={500} placeholder="e.g. ASX announcements page" className={input} />
        </label>
        <label className={label}>
          Link (optional)
          <input name="url" type="url" maxLength={1000} placeholder="https://" className={input} />
        </label>
        <button type="submit" disabled={pending} className="btn-primary">
          {pending ? "Saving…" : "Record announcement"}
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
