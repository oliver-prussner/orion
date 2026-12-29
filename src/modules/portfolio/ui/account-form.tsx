"use client";

import { useKeptForm } from "@/lib/ui/kept-form";
import { createAccountAction, type FormState } from "./actions";

const INITIAL: FormState = { status: "idle", message: "" };

export function AccountForm() {
  const { state, pending, form } = useKeptForm(createAccountAction, INITIAL);
  return (
    <form {...form} className="fields">
      <label className="flex flex-col gap-1 text-sm wide">
        Account name
        <input name="name" required maxLength={80} placeholder="e.g. CommSec trading" className="rounded border border-border bg-transparent px-2 py-1.5" />
      </label>
      <label className="flex flex-col gap-1 text-sm wide">
        Broker
        <input name="broker" maxLength={80} defaultValue="CommSec" className="rounded border border-border bg-transparent px-2 py-1.5" />
      </label>
      <input type="hidden" name="baseCurrency" value="AUD" />
      <button type="submit" disabled={pending} className="wide justify-self-start rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
        {pending ? "Adding…" : "Add account"}
      </button>
      {state.message && (
        <p role="status" className={state.status === "error" ? "wide w-full text-sm text-negative" : "wide w-full text-sm"}>
          {state.message}
        </p>
      )}
    </form>
  );
}
