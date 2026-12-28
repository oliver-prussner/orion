"use client";

import { useActionState, useState } from "react";
import { saveIdeaCardAction } from "./idea-actions";
import type { JournalState } from "./journal-actions";

// No @/core/finance or Zod imports here: client bundle budget (see Valuation notes).
const INITIAL: JournalState = { status: "idle", message: "" };
const input = "rounded border border-border bg-transparent px-2 py-1.5 text-sm";

export interface CardFieldValue {
  readonly key: string;
  readonly label: string;
  readonly text: string;
  readonly category: string;
}

/** Writes a new version of the opportunity card; a blank answer means unknown. */
export function IdeaCardForm({
  securityId,
  fields,
  categories,
  firstAvailableOn,
}: {
  securityId: string;
  fields: readonly CardFieldValue[];
  categories: readonly { id: string; label: string }[];
  firstAvailableOn: string;
}) {
  const [state, action, pending] = useActionState(saveIdeaCardAction, INITIAL);
  // Controlled so a refused save keeps what was typed (form actions reset uncontrolled fields).
  const [values, setValues] = useState<Record<string, { text: string; category: string }>>(() =>
    Object.fromEntries(fields.map((f) => [f.key, { text: f.text, category: f.category }])),
  );
  const [firstOn, setFirstOn] = useState(firstAvailableOn);
  const set = (key: string, patch: Partial<{ text: string; category: string }>) =>
    setValues((v) => ({ ...v, [key]: { text: v[key]?.text ?? "", category: v[key]?.category ?? "", ...patch } }));
  return (
    <form action={action} aria-label="Write the opportunity card" className="flex flex-col gap-3">
      <input type="hidden" name="securityId" value={securityId} />
      <p className="text-sm text-muted">Leave an answer blank when it is not known. Every answer needs its evidence category.</p>
      {fields.map((f) => (
        <fieldset key={f.key} className="flex flex-col gap-1">
          <legend className="text-sm font-medium">{f.label}</legend>
          <textarea name={`${f.key}.text`} aria-label={f.label} rows={2} maxLength={2000} value={values[f.key]?.text ?? ""} onChange={(e) => set(f.key, { text: e.target.value })} className="w-full rounded border border-border bg-transparent p-2 text-sm" />
          <select name={`${f.key}.category`} aria-label={`Evidence category: ${f.label}`} value={values[f.key]?.category ?? ""} onChange={(e) => set(f.key, { category: e.target.value })} className={`${input} w-fit`}>
            <option value="">Evidence category</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </fieldset>
      ))}
      <label className="flex flex-col gap-1 text-sm">
        Date the information first became available
        <input type="date" name="firstAvailableOn" value={firstOn} onChange={(e) => setFirstOn(e.target.value)} className={`${input} w-fit`} />
      </label>
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
          Save card
        </button>
        {state.message && (
          <p role="status" className={state.status === "error" ? "text-sm text-negative" : "text-sm"}>
            {state.message}
          </p>
        )}
      </div>
    </form>
  );
}
