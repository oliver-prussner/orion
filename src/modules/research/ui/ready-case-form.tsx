"use client";

import { useActionState } from "react";
import { acceptCaseAction, type AcceptCaseState } from "./ready-case-actions";

const INITIAL: AcceptCaseState = { status: "idle", message: "" };

export function AcceptCaseForm({ securityId, label, drafts }: { securityId: string; label: string; drafts: Readonly<Record<string, string | null>> }) {
  const [state, action, pending] = useActionState(acceptCaseAction, INITIAL);
  return (
    <form action={action} aria-label={`Accept the case for ${label}`} className="mt-3 flex flex-wrap items-center gap-3">
      <input type="hidden" name="securityId" value={securityId} />
      {Object.entries(drafts).map(([name, id]) => id && <input key={name} type="hidden" name={name} value={id} />)}
      <button type="submit" disabled={pending} className="btn-primary disabled:opacity-60">
        {pending ? "Saving…" : "Accept it all as mine"}
      </button>
      {state.status === "error" && (
        <p role="alert" className="text-sm text-negative">
          {state.message}
        </p>
      )}
    </form>
  );
}
