"use client";

import { useActionState } from "react";
import { addPromiseAction, resolvePromiseAction, type PromiseState } from "./credibility-actions";

const INITIAL: PromiseState = { status: "idle", message: "" };
const input = "rounded border border-border bg-transparent px-2 py-1.5 text-sm";
const label = "flex flex-col gap-1 text-sm";

function Status({ state }: { state: PromiseState }) {
  return (
    <p role="status" className={`text-sm ${state.status === "error" ? "text-red-600 dark:text-red-400" : "text-muted"}`}>
      {state.message}
    </p>
  );
}

/** Records a guidance figure or a promised milestone (issue #254). */
export function AddPromiseForm({ securityId }: { securityId: string }) {
  const [state, action, pending] = useActionState(addPromiseAction, INITIAL);
  return (
    <form action={action} aria-label="Record a management promise" className="flex flex-col gap-3">
      <input type="hidden" name="securityId" value={securityId} />
      <div className="flex flex-wrap items-end gap-3">
        <label className={label}>
          Type
          <select name="kind" defaultValue="guidance" className={input}>
            <option value="guidance">Guidance</option>
            <option value="milestone">Promised milestone</option>
          </select>
        </label>
        <label className={`${label} min-w-64 flex-1`}>
          What was promised
          <input name="statement" required maxLength={500} placeholder="e.g. FY27 production 180 to 200 kt" className={input} />
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className={label}>
          Said on
          <input name="madeOn" type="date" required className={input} />
        </label>
        <label className={label}>
          Due by
          <input name="dueBy" type="date" required className={input} />
        </label>
        <label className={`${label} min-w-64 flex-1`}>
          Where it was said
          <input name="sourceDescription" required maxLength={500} placeholder="e.g. FY26 results presentation, slide 4" className={input} />
        </label>
        <label className={`${label} min-w-48`}>
          Link (optional)
          <input name="sourceUrl" type="url" maxLength={1000} placeholder="https://" className={input} />
        </label>
      </div>
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm">
          Record promise
        </button>
        <Status state={state} />
      </div>
    </form>
  );
}

/** Records what happened to one promise; it is fixed afterwards. */
export function ResolvePromiseForm({ id, statement }: { id: string; statement: string }) {
  const [state, action, pending] = useActionState(resolvePromiseAction, INITIAL);
  return (
    <form action={action} aria-label={`Record the outcome of ${statement}`} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="id" value={id} />
      <label className={label}>
        Outcome
        <select name="outcome" defaultValue="delivered" className={input}>
          <option value="delivered">Delivered</option>
          <option value="partly">Partly delivered</option>
          <option value="missed">Missed</option>
        </select>
      </label>
      <label className={label}>
        On
        <input name="resolvedOn" type="date" required className={input} />
      </label>
      <label className={`${label} min-w-48 flex-1`}>
        Shown in
        <input name="resolutionSource" required maxLength={500} placeholder="e.g. FY27 annual report, page 3" className={input} />
      </label>
      <label className={`${label} min-w-48 flex-1`}>
        Note (optional)
        <input name="resolutionNote" maxLength={1000} className={input} />
      </label>
      <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm">
        Record outcome
      </button>
      <Status state={state} />
    </form>
  );
}
