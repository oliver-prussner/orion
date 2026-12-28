"use client";

import type { ReactNode } from "react";
import { RISK_TIER_OPTIONS } from "../services/form-fields";
import { INPUT } from "./styles";

/** The pieces both valuation forms are built from: two fields across on a phone, three or four on a wide screen. */

export type FormValues = Record<string, string>;

export function Field({ name, label, values, hint, type = "text", wide = false }: { name: string; label: string; values: FormValues; hint?: string; type?: string; wide?: boolean }) {
  return (
    <label className={`flex min-w-0 flex-col justify-end gap-1 text-sm ${wide ? "col-span-full" : ""}`}>
      {label}
      <input name={name} type={type} inputMode={type === "text" ? "decimal" : undefined} autoComplete="off" defaultValue={values[name] ?? ""} className={INPUT} />
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

/** A sentence rather than a figure: always the full width. */
export function TextField({ name, label, values, maxLength, required, placeholder }: { name: string; label: string; values: FormValues; maxLength: number; required?: boolean; placeholder?: string }) {
  return (
    <label className="col-span-full flex min-w-0 flex-col gap-1 text-sm">
      {label}
      <input name={name} maxLength={maxLength} required={required} placeholder={placeholder} defaultValue={values[name] ?? ""} className={INPUT} />
    </label>
  );
}

export function Area({ name, label, values, rows, maxLength }: { name: string; label: string; values: FormValues; rows: number; maxLength: number }) {
  return (
    <label className="col-span-full flex min-w-0 flex-col gap-1 text-sm">
      {label}
      <textarea name={name} rows={rows} maxLength={maxLength} defaultValue={values[name] ?? ""} className={INPUT} />
    </label>
  );
}

export function Choice({ name, label, values, fallback, options, wide = false }: { name: string; label: string; values: FormValues; fallback: string; options: readonly { value: string; label: string }[]; wide?: boolean }) {
  return (
    <label className={`flex min-w-0 flex-col justify-end gap-1 text-sm ${wide ? "col-span-full" : ""}`}>
      {label}
      <select name={name} defaultValue={values[name] ?? fallback} className={INPUT}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Fields({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <fieldset className="min-w-0">
      <legend className="text-lg font-semibold">{title}</legend>
      {intro && <p className="mt-1 text-[0.9375rem] text-muted">{intro}</p>}
      <div className="mt-3 grid grid-cols-2 items-end gap-x-3 gap-y-4 md:grid-cols-4">{children}</div>
    </fieldset>
  );
}

export const UNIT_OPTIONS = [
  { value: "1000000", label: "Millions" },
  { value: "1000", label: "Thousands" },
  { value: "1", label: "Units" },
];

export function RiskTier({ values }: { values: FormValues }) {
  return (
    <Fields title="Risk tier">
      <Choice name="riskTier" label="Tier (your judgement)" values={values} fallback="" options={[{ value: "", label: "Not chosen" }, ...RISK_TIER_OPTIONS]} wide />
      <TextField name="riskTierReason" label="Why this tier" values={values} maxLength={1000} />
    </Fields>
  );
}

/** Notes, the reason for a new version, the save button and anything that went wrong. */
export function SaveVersion({ values, isFirstVersion, pending, label, message }: { values: FormValues; isFirstVersion: boolean; pending: boolean; label: string; message: string }) {
  return (
    <>
      <Area name="notes" label="Notes: reasons, limitations and uncertainties" values={values} rows={4} maxLength={5000} />
      {!isFirstVersion && <TextField name="changeSummary" label="What changed since the previous version" values={values} maxLength={500} required />}
      <div className="flex flex-col items-start gap-2">
        {message && (
          <p role="status" className="text-[0.9375rem] text-negative">
            {message}
          </p>
        )}
        <button type="submit" disabled={pending} className="btn-primary w-full md:w-auto">
          {pending ? "Valuing…" : label}
        </button>
        <span className="text-sm text-muted">Saved versions can&apos;t be changed; a correction is a new version.</span>
      </div>
    </>
  );
}
