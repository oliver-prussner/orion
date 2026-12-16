"use client";

import { useActionState } from "react";
import { addItemAction, createWatchlistAction, type FormState } from "./actions";

const INITIAL: FormState = { status: "idle", message: "" };
const input = "rounded border border-border bg-transparent px-2 py-1.5";

function Status({ state }: { state: FormState }) {
  if (!state.message) return null;
  return (
    <p role="status" className={state.status === "error" ? "w-full text-sm text-red-600" : "w-full text-sm"}>
      {state.message}
    </p>
  );
}

export function CreateWatchlistForm() {
  const [state, action, pending] = useActionState(createWatchlistAction, INITIAL);
  return (
    <form key={JSON.stringify(state)} action={action} className="flex flex-wrap items-end gap-3">
      <label className="flex flex-col gap-1 text-sm">
        Watchlist name
        <input name="name" required maxLength={80} placeholder="e.g. Gold producers" defaultValue={state.values?.name} className={input} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Description (optional)
        <input name="description" maxLength={200} defaultValue={state.values?.description} className={input} />
      </label>
      <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
        {pending ? "Creating…" : "Create watchlist"}
      </button>
      <Status state={state} />
    </form>
  );
}

export function AddItemForm({ watchlistId }: { watchlistId: string }) {
  const [state, action, pending] = useActionState(addItemAction, INITIAL);
  return (
    <form key={JSON.stringify(state)} action={action} className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="watchlistId" value={watchlistId} />
      <label className="flex flex-col gap-1 text-sm">
        ASX code
        <input name="code" required maxLength={6} autoComplete="off" placeholder="e.g. BHP" defaultValue={state.values?.code} className={`${input} w-28 uppercase`} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Company name
        <input name="securityName" maxLength={120} defaultValue={state.values?.securityName} className={input} />
        <span className="text-xs text-muted">Only needed if Orion has not seen the code before.</span>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Why you are watching it (optional)
        <input name="note" maxLength={500} defaultValue={state.values?.note} className={`${input} w-72`} />
      </label>
      <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
        {pending ? "Adding…" : "Add to watchlist"}
      </button>
      <Status state={state} />
    </form>
  );
}
