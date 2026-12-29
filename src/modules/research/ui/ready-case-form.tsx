"use client";

import { useSafeAction } from "@/lib/ui/kept-form";
import { acceptCaseAction, type AcceptCaseState } from "./ready-case-actions";

const INITIAL: AcceptCaseState = { status: "idle", message: "" };

export function AcceptCaseForm({ securityId, label, drafts }: { securityId: string; label: string; drafts: Readonly<Record<string, string | null | readonly string[]>> }) {
  const [state, action, pending] = useSafeAction(acceptCaseAction, INITIAL);
  return (
    <form action={action} aria-label={`Accept the case for ${label}`} className="mt-2 flex flex-wrap items-center gap-3">
      <input type="hidden" name="securityId" value={securityId} />
      {Object.entries(drafts).flatMap(([name, ids]) => [ids ?? []].flat().map((id) => <input key={id} type="hidden" name={name} value={id} />))}
      <button type="submit" disabled={pending} className="btn-primary w-full md:w-auto">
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
