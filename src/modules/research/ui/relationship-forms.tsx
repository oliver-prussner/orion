"use client";

import { useActionState } from "react";
import { addRelationshipAction, decideLinkDraftAction, endRelationshipAction, type RelationshipState } from "./relationship-actions";
import { BASIS_CHOICES, OTHER_KINDS, RELATION_CHOICES } from "./relationship-choices";

const INITIAL: RelationshipState = { status: "idle", message: "" };
const field = "rounded border border-border bg-transparent px-2 py-1.5";

function Status({ state }: { state: RelationshipState }) {
  if (!state.message) return null;
  return (
    <p role="status" className={state.status === "error" ? "text-sm text-negative" : "text-sm"}>
      {state.message}
    </p>
  );
}

/** Adds a link from this company to another company, theme, person or other entity. */
export function AddRelationshipForm({ securityId, label }: { securityId: string; label: string }) {
  const [state, action, pending] = useActionState(addRelationshipAction, INITIAL);
  return (
    <form action={action} aria-label="Add a link" className="flex flex-col gap-3 text-sm">
      <input type="hidden" name="securityId" value={securityId} />
      <div className="flex flex-wrap items-end gap-3">
        <span className="pb-2">{label}</span>
        <label className="flex flex-col gap-1">
          Link
          <select name="relation" defaultValue="competes" className={field}>
            {RELATION_CHOICES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Other side is a
          <select name="otherKind" defaultValue="security" className={field}>
            {OTHER_KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Code or name
          <input name="other" required maxLength={200} placeholder="ASX:WA1 or Lithium" className={`w-56 ${field}`} />
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          Basis
          <select name="category" defaultValue="company_reported" className={field}>
            {BASIS_CHOICES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Source address
          <input name="sourceUrl" type="url" maxLength={2000} placeholder="https://…" className={`w-72 ${field}`} />
        </label>
        <label className="flex flex-col gap-1">
          Source title
          <input name="sourceTitle" maxLength={300} className={`w-56 ${field}`} />
        </label>
        <label className="flex flex-col gap-1">
          Source kind
          <select name="sourceType" defaultValue="company_announcement" className={field}>
            <option value="annual_report">Annual report</option>
            <option value="company_announcement">Company announcement</option>
            <option value="investor_presentation">Investor presentation</option>
            <option value="regulatory_filing">Regulatory filing</option>
            <option value="news">News</option>
            <option value="website">Website</option>
            <option value="other">Other</option>
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          Holds since (optional)
          <input name="validFrom" type="date" className={field} />
        </label>
        <label className="flex grow flex-col gap-1">
          Note (optional)
          <input name="note" maxLength={1000} className={field} />
        </label>
        <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 disabled:opacity-60">
          {pending ? "Saving…" : "Add link"}
        </button>
      </div>
      <Status state={state} />
    </form>
  );
}

/** Ends a link that no longer holds, keeping it in the history. */
export function EndRelationshipForm({ securityId, relationshipId, today }: { securityId: string; relationshipId: string; today: string }) {
  const [state, action, pending] = useActionState(endRelationshipAction, INITIAL);
  return (
    <form action={action} aria-label="End this link" className="flex items-center gap-2 text-xs">
      <input type="hidden" name="securityId" value={securityId} />
      <input type="hidden" name="relationshipId" value={relationshipId} />
      <label className="flex items-center gap-1">
        Ended on
        <input name="validTo" type="date" defaultValue={today} className="rounded border border-border bg-transparent px-1 py-0.5" />
      </label>
      <button type="submit" disabled={pending} className="underline disabled:opacity-60">
        End
      </button>
      {state.status === "error" && <span className="text-negative">{state.message}</span>}
    </form>
  );
}

/** Accept or discard buttons for one proposed link. */
export function LinkDraftDecision({ securityId, draftId }: { securityId: string; draftId: string }) {
  const [state, action, pending] = useActionState(decideLinkDraftAction, INITIAL);
  return (
    <form action={action} aria-label="Decide on this proposed link" className="flex items-center gap-3 text-xs">
      <input type="hidden" name="securityId" value={securityId} />
      <input type="hidden" name="draftId" value={draftId} />
      <button type="submit" name="decision" value="accept" disabled={pending} className="rounded border border-border px-2 py-0.5 disabled:opacity-60">
        Accept
      </button>
      <button type="submit" name="decision" value="discard" disabled={pending} className="text-muted underline disabled:opacity-60">
        Discard
      </button>
      {state.status === "error" && <span className="text-negative">{state.message}</span>}
    </form>
  );
}
