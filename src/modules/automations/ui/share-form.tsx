"use client";

import { useActionState } from "react";
import type { FormState } from "./actions";
import { shareLinkAction } from "./event-actions";

const INITIAL: FormState = { status: "idle", message: "" };
const input = "rounded border border-border bg-transparent px-2 py-1.5";
const label = "flex flex-col gap-1 text-sm";

/** Form for a link shared into Orion (issue #199). Prefilled from what the other app sent. */
export function ShareForm({ title, url, today }: { title: string; url: string; today: string }) {
  const [state, action, pending] = useActionState(shareLinkAction, INITIAL);
  return (
    <form action={action} className="flex flex-col gap-3" aria-label="Save a shared link">
      <div className="flex flex-wrap items-end gap-3">
        <label className={label}>
          Exchange
          <select name="exchange" defaultValue="ASX" className={input}>
            <option>ASX</option>
            <option>NASDAQ</option>
            <option>NYSE</option>
          </select>
        </label>
        <label className={label}>
          Code
          <input name="code" required maxLength={8} autoComplete="off" placeholder="e.g. BHP" className={`${input} w-28 uppercase`} />
        </label>
        <label className={label}>
          Date
          <input name="occurredOn" type="date" required defaultValue={today} className={input} />
        </label>
      </div>
      <label className={label}>
        Headline
        <input name="title" required maxLength={300} defaultValue={title} className={input} />
      </label>
      <label className={label}>
        Link
        <input name="url" type="url" required maxLength={1000} defaultValue={url} placeholder="https://" className={input} />
      </label>
      <label className={label}>
        Note (optional)
        <input name="note" maxLength={500} className={input} />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="material" />
        Could move the share price
      </label>
      <div>
        <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
          {pending ? "Saving…" : "Save link"}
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
