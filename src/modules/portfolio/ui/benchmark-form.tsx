"use client";

import { codeKeys } from "@/lib/ui/code-keys";
import { useKeptForm } from "@/lib/ui/kept-form";
import { setBenchmarkAction, type FormState } from "./actions";

const INITIAL: FormState = { status: "idle", message: "" };
const input = "rounded border border-border bg-transparent px-2 py-1.5";

/** Chooses the security the account's risk is compared with. */
export function BenchmarkForm({ accountId, current }: { accountId: string; current: string | null }) {
  const { state, pending, form } = useKeptForm(setBenchmarkAction, INITIAL);
  return (
    <form {...form} className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="accountId" value={accountId} />
      <label className="flex flex-col gap-1 text-sm max-sm:w-full">
        Benchmark code
        <input name="code" {...codeKeys} maxLength={6} defaultValue={current ?? ""} placeholder="e.g. VAS" className={input} />
      </label>
      <label className="flex flex-col gap-1 text-sm max-sm:w-full">
        Benchmark name
        <input name="name" maxLength={120} placeholder="Only if Orion does not know the code" className={input} />
      </label>
      <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
        {pending ? "Saving…" : "Save benchmark"}
      </button>
      <p className="w-full text-sm text-muted">
        Orion already compares you with the ASX 200 and the S&amp;P 500. Add a fund if you would rather be judged against another one. Leave the code blank to remove it. Its dividends are counted once
        Orion has read them, on a Sunday morning.
      </p>
      {state.message && (
        <p role="status" className={state.status === "error" ? "w-full text-sm text-negative" : "w-full text-sm"}>
          {state.message}
        </p>
      )}
    </form>
  );
}
