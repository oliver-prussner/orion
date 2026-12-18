"use client";

import { useActionState } from "react";
import { savePreferencesAction, type FormState } from "./actions";

const INITIAL: FormState = { status: "idle", message: "" };
const input = "rounded border border-border bg-transparent px-2 py-1.5";

function Status({ state }: { state: FormState }) {
  if (!state.message) return null;
  return (
    <p role="status" className={state.status === "error" ? "w-full text-sm text-red-600 dark:text-red-400" : "w-full text-sm"}>
      {state.message}
    </p>
  );
}

export interface PreferencesFormProps {
  current: { displayName: string; reportingCurrency: string; timeZone: string };
  currencies: readonly string[];
  timeZones: readonly string[];
}

export function PreferencesForm({ current, currencies, timeZones }: PreferencesFormProps) {
  const [state, action, pending] = useActionState(savePreferencesAction, INITIAL);
  const values = state.values ?? current;
  return (
    <form key={JSON.stringify(state)} action={action} className="flex flex-wrap items-end gap-4">
      <label className="flex flex-col gap-1 text-sm">
        Your name (optional)
        <input name="displayName" maxLength={80} autoComplete="name" defaultValue={values.displayName} className={input} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Reporting currency
        <select name="reportingCurrency" defaultValue={values.reportingCurrency} className={input}>
          {currencies.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Time zone
        <select name="timeZone" defaultValue={values.timeZone} className={input}>
          {timeZones.map((tz) => (
            <option key={tz} value={tz}>
              {tz.replaceAll("_", " ")}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
        {pending ? "Saving…" : "Save preferences"}
      </button>
      <Status state={state} />
    </form>
  );
}
