"use client";

import { codeKeys } from "@/lib/ui/code-keys";
import { useKeptForm } from "@/lib/ui/kept-form";
import type { FormState } from "./actions";
import { shareLinkAction } from "./event-actions";

const INITIAL: FormState = { status: "idle", message: "" };
const input = "min-h-11 w-full min-w-0 rounded border border-border px-3";
const label = "flex min-w-0 flex-col gap-1.5 text-sm font-medium";

/** Form for a link shared into Orion (issue #199). Prefilled from what the other app sent. */
export function ShareForm({ title, url, today }: { title: string; url: string; today: string }) {
  const { state, pending, form } = useKeptForm(shareLinkAction, INITIAL);
  return (
    <form {...form} className="card flex flex-col gap-4 p-4" aria-label="Save a shared link">
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          Code
          <input name="code" {...codeKeys} required maxLength={8} placeholder="e.g. BHP" className={`${input} uppercase`} />
        </label>
        <label className={label}>
          Exchange
          <select name="exchange" defaultValue="ASX" className={input}>
            <option>ASX</option>
            <option>NASDAQ</option>
            <option>NYSE</option>
          </select>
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
        Date
        <input name="occurredOn" type="date" required defaultValue={today} className={input} />
      </label>
      <label className={label}>
        Note (optional)
        <input name="note" maxLength={500} className={input} />
      </label>
      <label className="flex min-h-11 items-center gap-3 text-[0.9375rem]">
        <input type="checkbox" name="material" />
        Could move the share price
      </label>
      <button type="submit" disabled={pending} className="btn-primary">
        {pending ? "Saving…" : "Save link"}
      </button>
      {state.message && (
        <p role="status" className={state.status === "error" ? "text-[0.9375rem] text-negative" : "text-[0.9375rem] font-medium text-positive"}>
          {state.message}
        </p>
      )}
    </form>
  );
}
