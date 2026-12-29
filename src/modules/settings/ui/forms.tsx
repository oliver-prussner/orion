"use client";

import { useActionState } from "react";
import { savePreferencesAction, type FormState } from "./actions";

const INITIAL: FormState = { status: "idle", message: "" };
const input = "min-h-11 w-full min-w-0 rounded border border-border px-3";
const label = "flex min-w-0 flex-col gap-1.5 text-sm font-medium";

export interface PreferencesFormProps {
  current: { displayName: string; reportingCurrency: string; timeZone: string };
  currencies: readonly string[];
  timeZones: readonly string[];
}

export function PreferencesForm({ current, currencies, timeZones }: PreferencesFormProps) {
  const [state, action, pending] = useActionState(savePreferencesAction, INITIAL);
  const values = state.values ?? current;
  return (
    <form key={JSON.stringify(state)} action={action} className="card flex flex-col gap-4 p-4">
      <label className={label}>
        Your name (optional)
        <input name="displayName" maxLength={80} autoComplete="name" defaultValue={values.displayName} className={input} />
      </label>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className={label}>
          Reporting currency
          <select name="reportingCurrency" defaultValue={values.reportingCurrency} className={input}>
            {currencies.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          Time zone
          <select name="timeZone" defaultValue={values.timeZone} className={input}>
            {timeZones.map((tz) => (
              <option key={tz} value={tz}>
                {tz.replaceAll("_", " ")}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="text-sm text-muted">Portfolio screens show Australian dollars for now. The time zone decides which day counts as today.</p>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className="btn-primary">
          {pending ? "Saving…" : "Save preferences"}
        </button>
        {state.message && (
          <p role="status" className={state.status === "error" ? "text-[0.9375rem] text-negative" : "text-[0.9375rem] font-medium text-positive"}>
            {state.message}
          </p>
        )}
      </div>
    </form>
  );
}
