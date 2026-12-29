"use client";

import { startTransition, useState, type FormEvent } from "react";
import { useSafeAction } from "@/lib/ui/kept-form";
import {
  bearCaseImportAction,
  bearCaseTemplateAction,
  publishBearCaseAction,
  type BearCaseImportState,
  type BearCasePublishState,
  type BearCaseTemplateState,
} from "./bear-case-actions";

const button = "rounded border border-border px-3.5 py-1.5 text-sm disabled:opacity-60";

/** Step 1: instructions for a NEW Claude chat that has not seen the research. */
export function BearCaseInstructionsForm({ securityId }: { securityId: string }) {
  const [state, action, pending] = useSafeAction(bearCaseTemplateAction, { status: "idle", message: "" } as BearCaseTemplateState);
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <form action={action} onSubmit={() => setCopied(false)}>
        <input type="hidden" name="securityId" value={securityId} />
        <button type="submit" disabled={pending} className={button}>
          {pending ? "Working…" : "Make bear case instructions"}
        </button>
      </form>
      {state.status === "error" && (
        <p role="status" className="text-sm text-negative">
          {state.message}
        </p>
      )}
      {state.prompt && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className={button}
              onClick={async () => {
                await navigator.clipboard.writeText(state.prompt!);
                setCopied(true);
              }}
            >
              {copied ? "Copied" : "Copy instructions"}
            </button>
            <span className="text-sm text-muted">Paste them into a new Claude chat (not the one that wrote the research), with web search on.</span>
          </div>
          <textarea readOnly value={state.prompt} aria-label="Bear case instructions" rows={8} className="w-full rounded border border-border bg-transparent p-2 font-mono text-xs" />
        </div>
      )}
    </div>
  );
}

/** Step 2: check the bear case file, then import it as a draft. */
export function BearCaseImportForm({ securityId }: { securityId: string }) {
  const [state, action, pending] = useSafeAction(bearCaseImportAction, { status: "idle", message: "" } as BearCaseImportState);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    startTransition(() => action(data));
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3" aria-label="Import a bear case">
      <input type="hidden" name="securityId" value={securityId} />
      <label className="flex flex-col gap-1 text-sm">
        Bear case file (.json)
        <input name="file" type="file" accept="application/json,.json" className="text-sm" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Or paste the bear case
        <textarea name="text" rows={3} className="w-full rounded border border-border bg-transparent p-2 font-mono text-xs" />
      </label>
      <div className="flex flex-wrap gap-3">
        <button type="submit" name="step" value="check" disabled={pending} className={button}>
          {pending ? "Working…" : "Check bear case"}
        </button>
        <button type="submit" name="step" value="import" disabled={pending} className={button}>
          Import bear case as draft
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
        <ul className="list-disc pl-5 text-sm text-muted">
          {state.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
    </form>
  );
}

export function PublishBearCaseForm({ bearCaseId }: { bearCaseId: string }) {
  const [state, action, pending] = useSafeAction(publishBearCaseAction, { status: "idle", message: "" } as BearCasePublishState);
  return (
    <form action={action} className="flex items-center gap-3">
      <input type="hidden" name="bearCaseId" value={bearCaseId} />
      <button type="submit" disabled={pending} className="btn-primary">
        {pending ? "Accepting…" : "Accept bear case"}
      </button>
      {state.message && (
        <p role="status" className={state.status === "error" ? "text-sm text-negative" : "text-sm"}>
          {state.message}
        </p>
      )}
    </form>
  );
}
