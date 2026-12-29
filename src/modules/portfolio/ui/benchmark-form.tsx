"use client";

import { useActionState } from "react";
import { setBenchmarkAction, type FormState } from "./actions";

const INITIAL: FormState = { status: "idle", message: "" };
const input = "rounded border border-border bg-transparent px-2 py-1.5";

/** Chooses the security the account's risk is compared with. */
export function BenchmarkForm({ accountId, current }: { accountId: string; current: string | null }) {
  const [state, action, pending] = useActionState(setBenchmarkAction, INITIAL);
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="accountId" value={accountId} />
      <label className="flex flex-col gap-1 text-sm max-sm:w-full">
        Benchmark code
        <input name="code" maxLength={6} defaultValue={current ?? ""} placeholder="e.g. IOZ" className={input} />
      </label>
      <label className="flex flex-col gap-1 text-sm max-sm:w-full">
        Benchmark name
        <input name="name" maxLength={120} placeholder="Only if Orion does not know the code" className={input} />
      </label>
      <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
        {pending ? "Saving…" : "Save benchmark"}
      </button>
      <p className="w-full text-sm text-muted">
        An ASX 200 fund such as IOZ or STW works as a market benchmark. Leave the code blank to remove it. Benchmark returns are price only (no
        dividends).
      </p>
      {state.message && (
        <p role="status" className={state.status === "error" ? "w-full text-sm text-negative" : "w-full text-sm"}>
          {state.message}
        </p>
      )}
    </form>
  );
}
