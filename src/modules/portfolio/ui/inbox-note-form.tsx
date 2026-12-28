"use client";

import { useActionState } from "react";
import { inboxNoteAction, type InboxNoteState } from "./actions";

/** Import-or-dismiss controls for one contract note from Gmail. */
export function InboxNoteForm({ documentId, label, accounts, readable }: { documentId: string; label: string; accounts: { id: string; name: string }[]; readable: boolean }) {
  const [state, action, pending] = useActionState<InboxNoteState, FormData>(inboxNoteAction, { status: "idle", message: "" });
  return (
    <form action={action} className="flex flex-wrap items-center gap-2 text-sm" aria-label={`Contract note ${label}`}>
      <input type="hidden" name="documentId" value={documentId} />
      {readable && accounts.length > 0 && (
        <>
          <select name="accountId" aria-label={`Account for ${label}`} defaultValue={accounts.length === 1 ? accounts[0]!.id : ""} className="rounded border border-border bg-transparent px-2 py-1">
            {accounts.length > 1 && <option value="">Choose an account</option>}
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <button type="submit" name="step" value="import" disabled={pending} className="rounded border border-border px-2 py-1">
            Import
          </button>
        </>
      )}
      <button type="submit" name="step" value="dismiss" disabled={pending} className="rounded border border-border px-2 py-1">
        Dismiss
      </button>
      {state.message && (
        <span role={state.status === "error" ? "alert" : "status"} className={state.status === "error" ? "text-negative" : "text-muted"}>
          {state.message}
        </span>
      )}
    </form>
  );
}
