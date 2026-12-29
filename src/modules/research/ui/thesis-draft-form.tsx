"use client";

import { useSafeAction } from "@/lib/ui/kept-form";
import { decideThesisDraftAction, type ThesisDraftState } from "./thesis-draft-actions";

const INITIAL: ThesisDraftState = { status: "idle", message: "" };

/** Save or discard one proposed thesis. */
export function ThesisDraftDecision({ draftId }: { draftId: string }) {
  const [state, action, pending] = useSafeAction(decideThesisDraftAction, INITIAL);
  return (
    <form action={action} aria-label="Decide on these proposed reasons" className="flex flex-wrap items-center gap-3 text-sm">
      <input type="hidden" name="draftId" value={draftId} />
      <button type="submit" name="decision" value="save" disabled={pending} className="rounded border border-border px-3 py-1.5 disabled:opacity-60">
        Save as my reasons
      </button>
      <button type="submit" name="decision" value="discard" disabled={pending} className="tap text-muted underline disabled:opacity-60">
        Discard
      </button>
      {state.message && (
        <span role="status" className={state.status === "error" ? "text-negative" : undefined}>
          {state.message}
        </span>
      )}
    </form>
  );
}
