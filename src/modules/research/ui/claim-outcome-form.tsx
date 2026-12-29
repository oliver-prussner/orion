"use client";

import { useKeptForm } from "@/lib/ui/kept-form";
import { recordClaimOutcomeAction, type OutcomeState } from "./evidence-actions";

const INITIAL: OutcomeState = { status: "idle", message: "" };
const input = "rounded border border-border bg-transparent px-2 py-1 text-xs";

/** "Did it come true?" for a forward-looking claim (spec §18 source track record). */
export function ClaimOutcomeForm({ claimId, versionId, label }: { claimId: string; versionId: string; label: string }) {
  const { state, pending, form } = useKeptForm(recordClaimOutcomeAction, INITIAL);
  return (
    <details className="text-xs">
      <summary className="flex min-h-11 cursor-pointer items-center text-muted">Did it come true?</summary>
      <form {...form} aria-label={`Record outcome of claim ${label}`} className="mt-1 flex flex-wrap items-end gap-2">
        <input type="hidden" name="versionId" value={versionId} />
        <input type="hidden" name="claimId" value={claimId} />
        <label className="flex flex-col gap-0.5">
          Outcome
          <select name="outcome" defaultValue="right" className={input}>
            <option value="right">Came true</option>
            <option value="partly">Partly</option>
            <option value="wrong">Did not</option>
          </select>
        </label>
        <label className="flex flex-col gap-0.5">
          Settled on
          <input name="resolvedOn" type="date" required className={input} />
        </label>
        <label className="flex min-w-56 flex-1 flex-col gap-0.5">
          What showed it
          <input name="evidence" required maxLength={300} placeholder="e.g. FY27 results: production 185 kt" className={input} />
        </label>
        <button type="submit" disabled={pending} className="rounded border border-border px-2 py-1">
          Record
        </button>
        <p role="status" className={state.status === "error" ? "text-negative" : "text-muted"}>
          {state.message}
        </p>
      </form>
    </details>
  );
}
