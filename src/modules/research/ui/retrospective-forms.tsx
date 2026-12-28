"use client";

import { useActionState } from "react";
import type { JournalState } from "./journal-actions";
import { recordOutcomeAction, recordOutcomesFromStatementsAction, writeRetrospectiveAction } from "./retrospective-actions";

// No @/core/finance or Zod imports here: client bundle budget (see Valuation notes).
const INITIAL: JournalState = { status: "idle", message: "" };
const field = "w-full rounded border border-border bg-transparent p-2 text-sm";
const input = "rounded border border-border bg-transparent px-2 py-1.5";
const label = "flex flex-col gap-1 text-sm";
const button = "rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60";

function Status({ state }: { state: JournalState }) {
  if (!state.message) return null;
  return (
    <p role="status" className={state.status === "error" ? "text-sm text-negative" : "text-sm"}>
      {state.message}
    </p>
  );
}

export function RecordFromStatements({ securityId, providers }: { securityId: string; providers: readonly string[] }) {
  const [state, action, pending] = useActionState(recordOutcomesFromStatementsAction, INITIAL);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="securityId" value={securityId} />
      {providers.length === 1 ? (
        <input type="hidden" name="provider" value={providers[0]} />
      ) : (
        <label className={label}>
          Statements from
          <select name="provider" className={input}>
            {providers.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
      )}
      <button type="submit" disabled={pending} className={button}>
        Record results from stored statements
      </button>
      <Status state={state} />
    </form>
  );
}

const METRICS = [
  ["revenue", "Revenue"],
  ["ebit", "EBIT"],
  ["free_cash_flow", "Free cash flow"],
] as const;

export function OutcomeForm({ securityId, currency }: { securityId: string; currency: string }) {
  const [state, action, pending] = useActionState(recordOutcomeAction, INITIAL);
  return (
    <form action={action} aria-label="Record a reported result" className="flex flex-col gap-2">
      <input type="hidden" name="securityId" value={securityId} />
      <div className="flex flex-wrap gap-3">
        <label className={label}>
          Financial year
          <input name="fiscalPeriod" required placeholder="FY2027" maxLength={20} className={`${input} w-28`} />
        </label>
        <label className={label}>
          Period end
          <input name="periodEnd" type="date" required className={input} />
        </label>
        <label className={label}>
          Metric
          <select name="metric" className={input}>
            {METRICS.map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          Reported (millions)
          <input name="valueMillions" required inputMode="decimal" placeholder="104.5" className={`${input} w-28`} />
        </label>
        <label className={label}>
          Currency
          <input name="currency" required defaultValue={currency} maxLength={3} className={`${input} w-20`} />
        </label>
      </div>
      <label className={label}>
        Source
        <input name="description" required maxLength={500} placeholder="FY2027 annual report, page 12" className={field} />
      </label>
      <label className={label}>
        Link (optional)
        <input name="url" type="url" placeholder="https://" className={field} />
      </label>
      <label className={label}>
        Reason for correcting an earlier figure (only when correcting)
        <input name="correctionReason" maxLength={4000} className={field} />
      </label>
      <div>
        <button type="submit" disabled={pending} className={button}>
          Record result
        </button>
      </div>
      <Status state={state} />
    </form>
  );
}

export interface Choice {
  id: string;
  label: string;
}

export function RetrospectiveForm({ securityId, today, decisions, valuations }: { securityId: string; today: string; decisions: readonly Choice[]; valuations: readonly Choice[] }) {
  const [state, action, pending] = useActionState(writeRetrospectiveAction, INITIAL);
  return (
    <form action={action} aria-label="Write a retrospective" className="flex flex-col gap-2">
      <input type="hidden" name="securityId" value={securityId} />
      <div className="flex flex-wrap gap-3">
        <label className={label}>
          About decision
          <select name="decisionId" defaultValue="" className={input}>
            <option value="">The company overall</option>
            {decisions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          Valuation checked
          <select name="valuationVersionId" defaultValue={valuations[0]?.id ?? ""} className={input}>
            <option value="">None</option>
            {valuations.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          Written on
          <input name="writtenOn" type="date" required defaultValue={today} className={input} />
        </label>
      </div>
      <label className={label}>
        What went right
        <textarea name="wentRight" rows={2} maxLength={4000} className={field} />
      </label>
      <label className={label}>
        What went wrong
        <textarea name="wentWrong" rows={2} maxLength={4000} className={field} />
      </label>
      <label className={label}>
        Which assumptions failed
        <textarea name="failedAssumptions" rows={2} maxLength={4000} className={field} />
      </label>
      <label className={label}>
        Lessons
        <textarea name="lessons" required rows={3} maxLength={4000} className={field} />
      </label>
      <div>
        <button type="submit" disabled={pending} className={button}>
          Save retrospective
        </button>
      </div>
      <p className="text-xs text-muted">Retrospectives are a permanent record; write a new one rather than editing.</p>
      <Status state={state} />
    </form>
  );
}
