"use client";

import Link from "next/link";
import { startTransition, useActionState, useState, type FormEvent } from "react";
import { statementsImportAction, statementsTemplateAction, type StatementsImportState, type StatementsTemplateState } from "./statements-actions";

const TEMPLATE_INITIAL: StatementsTemplateState = { status: "idle", message: "" };
const IMPORT_INITIAL: StatementsImportState = { status: "idle", message: "" };

/** Step 1: instructions for copying a company's statements in a Claude chat. */
export function StatementsTemplateForm() {
  const [state, action, pending] = useActionState(statementsTemplateAction, TEMPLATE_INITIAL);
  const [copied, setCopied] = useState(false);

  async function copy() {
    if (!state.prompt) return;
    await navigator.clipboard.writeText(state.prompt);
    setCopied(true);
  }

  return (
    <div className="flex flex-col gap-3">
      <form action={action} aria-label="Make statements instructions" className="flex flex-wrap items-end gap-3" onSubmit={() => setCopied(false)}>
        <label className="flex flex-col gap-1 text-sm">
          Exchange
          <select name="exchange" defaultValue="ASX" className="rounded border border-border bg-transparent px-2 py-1.5">
            <option>ASX</option>
            <option>NASDAQ</option>
            <option>NYSE</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Code
          <input name="code" required maxLength={10} placeholder="WA1" className="w-24 rounded border border-border bg-transparent px-2 py-1.5 uppercase" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Company name
          <input name="name" required maxLength={200} placeholder="Company name" className="w-64 rounded border border-border bg-transparent px-2 py-1.5" />
        </label>
        <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
          {pending ? "Working…" : "Make instructions"}
        </button>
      </form>
      {state.status === "error" && (
        <p role="status" className="text-sm text-red-600">
          {state.message}
        </p>
      )}
      {state.prompt && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-3">
            <button type="button" onClick={copy} className="rounded border border-border px-3 py-1.5 text-sm">
              {copied ? "Copied" : "Copy instructions"}
            </button>
            <span className="text-sm text-muted">Paste them into a new Claude chat with the annual report attached or web search on, then save Claude&apos;s answer as a .json file.</span>
          </div>
          <textarea readOnly value={state.prompt} aria-label="Statements instructions" rows={10} className="w-full rounded border border-border bg-transparent p-2 font-mono text-xs" />
        </div>
      )}
    </div>
  );
}

/** Step 2: check the statements file (with a preview of key figures), then import it. */
export function StatementsImportForm() {
  const [state, action, pending] = useActionState(statementsImportAction, IMPORT_INITIAL);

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
        <textarea name="text" rows={4} className="w-full rounded border border-border bg-transparent p-2 font-mono text-xs" />
      </label>
      <div className="flex gap-3">
        <button type="submit" name="step" value="check" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
          {pending ? "Working…" : "Check"}
        </button>
        <button type="submit" name="step" value="import" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
          Import statements
        </button>
      </div>
      {state.message && (
        <p role="status" className={state.status === "error" ? "text-sm text-red-600" : "text-sm"}>
          {state.message}
          {state.status === "imported" && (
            <>
              {" "}
              <Link href={`/research/security/${state.securityId}`} className="underline">
                Open the company
              </Link>
            </>
          )}
        </p>
      )}
      {state.status === "error" && state.problems.length > 0 && (
        <ul className="list-disc pl-5 text-sm text-red-600">
          {state.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {state.status === "checked" && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="mb-1 text-left text-muted">Key figures to compare with the report ({state.unitNote})</caption>
            <thead className="text-muted">
              <tr>
                <th className="py-1 pr-3 font-normal">Period</th>
                <th className="py-1 pr-3 text-right font-normal">Revenue</th>
                <th className="py-1 pr-3 text-right font-normal">Net income</th>
                <th className="py-1 pr-3 text-right font-normal">Total assets</th>
                <th className="py-1 pr-3 text-right font-normal">Shareholders&apos; equity</th>
                <th className="py-1 text-right font-normal">Operating cash flow</th>
              </tr>
            </thead>
            <tbody>
              {state.preview.map((r) => (
                <tr key={r.periodEnd} className="border-t border-border">
                  <th scope="row" className="py-1 pr-3 font-normal">
                    {r.period} <span className="text-muted">(to {r.periodEnd})</span>
                  </th>
                  <td className="py-1 pr-3 text-right tabular-nums">{r.revenue || "–"}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{r.netIncome || "–"}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{r.totalAssets || "–"}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{r.equity || "–"}</td>
                  <td className="py-1 text-right tabular-nums">{r.operatingCashFlow || "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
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
