"use client";

import { useState } from "react";
import { useKeptForm } from "@/lib/ui/kept-form";
import { addIdeaStepAction } from "./idea-actions";
import type { JournalState } from "./journal-actions";

// No @/core/finance or Zod imports here: client bundle budget (see Valuation notes).
const INITIAL: JournalState = { status: "idle", message: "" };
const input = "rounded border border-border bg-transparent px-2 py-1.5";
const label = "flex flex-col gap-1 text-sm";

export function IdeaStepForm({ securityId, stages, today }: { securityId: string; stages: readonly { value: string; label: string; meaning: string }[]; today: string }) {
  const { state, pending, form } = useKeptForm(addIdeaStepAction, INITIAL, { clear: false });
  const [stage, setStage] = useState(stages[0]?.value ?? "");
  // Controlled so a refused step keeps what was typed.
  const [reason, setReason] = useState("");
  const [source, setSource] = useState("");
  const meaning = stages.find((s) => s.value === stage)?.meaning;
  return (
    <form {...form} aria-label="Record the next idea step" className="flex flex-col gap-2">
      <input type="hidden" name="securityId" value={securityId} />
      <div className="flex flex-wrap items-end gap-3">
        <label className={label}>
          Next stage
          <select name="stage" value={stage} onChange={(e) => setStage(e.target.value)} className={input}>
            {stages.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          Date
          <input type="date" name="occurredOn" defaultValue={today} required className={input} />
        </label>
      </div>
      {meaning && <p className="text-sm text-muted">{meaning}</p>}
      {stage === "spotted" && (
        <label className={label}>
          Where you spotted it
          <input name="source" maxLength={300} value={source} onChange={(e) => setSource(e.target.value)} className={input} />
        </label>
      )}
      <label className={label}>
        Reason
        <textarea name="reason" rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} className="w-full rounded border border-border bg-transparent p-2 text-sm" />
      </label>
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
          Record step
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
