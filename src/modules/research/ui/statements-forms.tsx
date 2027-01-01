"use client";

import { LISTING_EXCHANGE_CODES } from "@/core/marketdata/exchanges";
import { codeKeys } from "@/lib/ui/code-keys";
import Link from "next/link";
import { startTransition, useState, type FormEvent } from "react";
import { useKeptForm, useSafeAction } from "@/lib/ui/kept-form";
import { statementsImportAction, statementsTemplateAction, type StatementsImportState, type StatementsTemplateState } from "./statements-actions";
import { FIELD, QUIET_BUTTON } from "./field";
import { PreviewTable } from "./statements-preview-table";

const TEMPLATE_INITIAL: StatementsTemplateState = { status: "idle", message: "" };
const IMPORT_INITIAL: StatementsImportState = { status: "idle", message: "" };

/** Step 1: instructions for copying a company's statements in a Claude chat. */
export function StatementsTemplateForm() {
  const { state, pending, form } = useKeptForm(statementsTemplateAction, TEMPLATE_INITIAL, { clear: false });
  const [copied, setCopied] = useState(false);

  async function copy() {
    if (!state.prompt) return;
    await navigator.clipboard.writeText(state.prompt);
    setCopied(true);
  }

  return (
    <div className="flex flex-col gap-3">
      <form {...form} aria-label="Make statements instructions" className="grid grid-cols-2 items-end gap-3" onSubmit={(e) => (setCopied(false), form.onSubmit(e))}>
        <label className="flex flex-col gap-1 text-sm">
          Exchange
          <select name="exchange" defaultValue="ASX" className={FIELD}>
            {LISTING_EXCHANGE_CODES.map((code) => (
              <option key={code}>{code}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Code
          <input name="code" {...codeKeys} required maxLength={10} placeholder="WA1" className={`${FIELD} uppercase placeholder:normal-case`} />
        </label>
        <label className="col-span-2 flex flex-col gap-1 text-sm">
          Company name
          <input name="name" required maxLength={200} placeholder="Company name" className={FIELD} />
        </label>
        <button type="submit" disabled={pending} className="btn-primary col-span-2 md:justify-self-start">
          {pending ? "Working…" : "Make instructions"}
        </button>
      </form>
      {state.status === "error" && (
        <p role="status" className="text-sm text-negative">
          {state.message}
        </p>
      )}
      {state.prompt && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-col items-start gap-2">
            <button type="button" onClick={copy} className={QUIET_BUTTON}>
              {copied ? "Copied" : "Copy instructions"}
            </button>
            <span className="text-sm text-muted">Paste them into a new Claude chat with the annual report attached or web search on, then save Claude&apos;s answer as a .json file.</span>
          </div>
          <textarea readOnly value={state.prompt} aria-label="Statements instructions" rows={10} className="w-full rounded-lg border border-border-strong bg-transparent p-3 font-mono text-xs" />
        </div>
      )}
    </div>
  );
}

/** Step 2: check the statements file (with a preview of key figures), then import it. */
export function StatementsImportForm() {
  const [state, action, pending] = useSafeAction(statementsImportAction, IMPORT_INITIAL);

  // Submit by hand so the chosen file is kept between "Check" and "Import".
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const data = new FormData(event.currentTarget, submitter);
    startTransition(() => action(data));
  }

  return (
    <form onSubmit={submit} aria-label="Import statements" className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm">
        Statements file (.json)
        <input name="file" type="file" accept="application/json,.json" className="text-sm" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Or paste the file&apos;s contents
        <textarea name="text" rows={4} className="w-full rounded-lg border border-border-strong bg-transparent p-3 font-mono text-xs" />
      </label>
      <div className="flex flex-wrap gap-3">
        <button type="submit" name="step" value="check" disabled={pending} className={QUIET_BUTTON}>
          {pending ? "Working…" : "Check"}
        </button>
        <button type="submit" name="step" value="import" disabled={pending} className="btn-primary">
          Import statements
        </button>
      </div>
      {state.message && (
        <p role="status" className={`text-[0.9375rem] ${state.status === "error" ? "text-negative" : state.status === "imported" ? "text-positive" : ""}`}>
          {state.message}
          {state.status === "imported" && (
            <>
              {" "}
              <Link href={`/research/security/${state.securityId}`} className="text-foreground underline">
                Open the company
              </Link>
            </>
          )}
        </p>
      )}
      {state.status === "error" && state.problems.length > 0 && (
        <ul className="list-disc pl-5 text-sm text-negative">
          {state.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {state.status === "checked" && <PreviewTable rows={state.preview} unitNote={state.unitNote} />}
      {(state.status === "checked" || state.status === "imported") && state.warnings.length > 0 && (
        <div className="text-sm">
          <p className="font-medium">Worth checking against the report:</p>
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
