"use client";

import { useSafeAction } from "@/lib/ui/kept-form";
import { decideLinkDraftAction, endRelationshipAction, type RelationshipState } from "./relationship-actions";

const INITIAL: RelationshipState = { status: "idle", message: "" };

/** Ends a link that no longer holds, keeping it in the history. */
export function EndRelationshipForm({ securityId, relationshipId, today }: { securityId: string; relationshipId: string; today: string }) {
  const [state, action, pending] = useSafeAction(endRelationshipAction, INITIAL);
  return (
    <form action={action} aria-label="End this link" className="flex items-center gap-2 text-xs">
      <input type="hidden" name="securityId" value={securityId} />
      <input type="hidden" name="relationshipId" value={relationshipId} />
      <label className="flex items-center gap-1">
        Ended on
        <input name="validTo" type="date" defaultValue={today} className="rounded border border-border bg-transparent px-1 py-0.5" />
      </label>
      <button type="submit" disabled={pending} className="tap underline disabled:opacity-60">
        End
      </button>
      {state.status === "error" && <span className="text-negative">{state.message}</span>}
    </form>
  );
}

/** Accept or discard buttons for one proposed link. */
export function LinkDraftDecision({ securityId, draftId }: { securityId: string; draftId: string }) {
  const [state, action, pending] = useSafeAction(decideLinkDraftAction, INITIAL);
  return (
    <form action={action} aria-label="Decide on this proposed link" className="flex items-center gap-3 text-xs">
      <input type="hidden" name="securityId" value={securityId} />
      <input type="hidden" name="draftId" value={draftId} />
      <button type="submit" name="decision" value="accept" disabled={pending} className="rounded border border-border px-2 py-0.5 disabled:opacity-60">
        Accept
      </button>
      <button type="submit" name="decision" value="discard" disabled={pending} className="tap text-muted underline disabled:opacity-60">
        Discard
      </button>
      {state.status === "error" && <span className="text-negative">{state.message}</span>}
    </form>
  );
}
