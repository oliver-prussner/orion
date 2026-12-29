"use client";

import { startTransition, type FormEvent } from "react";
import { useSafeAction } from "@/lib/ui/kept-form";
import { importAction, type ImportState } from "./actions";

const INITIAL: ImportState = { status: "idle", message: "" };

/** Step 2: check the research file, then import it as a draft. */
export function ImportForm() {
  const [state, action, pending] = useSafeAction(importAction, INITIAL);

  // Submit by hand so the chosen file is kept between "Check" and "Import".
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const data = new FormData(event.currentTarget, submitter);
    startTransition(() => action(data));
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm">
        Research file (.json)
        <input name="file" type="file" accept="application/json,.json" className="text-sm" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Or paste the file&apos;s contents
        <textarea name="text" rows={4} className="w-full rounded border border-border bg-transparent p-2 font-mono text-xs" />
      </label>
      <div className="flex gap-3">
        <button type="submit" name="step" value="check" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
          {pending ? "Working…" : "Check"}
        </button>
        <button type="submit" name="step" value="import" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
          Import as draft
        </button>
      </div>
      {state.message && (
        <p role="status" className={state.status === "error" ? "text-sm text-negative" : "text-sm"}>
          {state.message}
        </p>
      )}
      {state.status === "error" && state.problems.length > 0 && (
        <ul className="list-disc pl-5 text-sm text-negative">
          {state.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {state.status === "checked" && state.warnings.length > 0 && (
        <div className="text-sm">
          <p className="font-medium">Worth checking when you review:</p>
          <ul className="list-disc pl-5 text-muted">
            {state.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}
    </form>
  );
}
