"use client";

import { startTransition, type FormEvent } from "react";
import { fullDate } from "@/lib/ui/dates";
import { useSafeAction } from "@/lib/ui/kept-form";
import { importAction, type ImportState } from "./actions";

const INITIAL: ImportState = { status: "idle", message: "" };

/**
 * Upload a CommSec PDF or transactions CSV, check the preview, then confirm. The browser keeps the
 * chosen file and sends it again on confirm; the server re-reads it rather than
 * trusting anything from the preview.
 */
export function ImportForm({ accountId }: { accountId: string }) {
  const [state, action, pending] = useSafeAction(importAction, INITIAL);

  // Submit by hand rather than with <form action>: React resets a form after an
  // action, which would clear the chosen file between preview and confirm.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const data = new FormData(event.currentTarget, submitter);
    startTransition(() => action(data));
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <input type="hidden" name="accountId" value={accountId} />
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex w-full min-w-0 flex-col gap-1 text-sm sm:w-auto">
          Document
          <select name="kind" className="w-full min-w-0 sm:w-auto rounded border border-border bg-transparent px-2 py-1.5" defaultValue="statement">
            <option value="statement">Financial Year statement (PDF)</option>
            <option value="contract_note">Trade confirmation / contract note (PDF)</option>
            <option value="transactions_csv">Account transactions (CSV)</option>
          </select>
        </label>
        <label className="flex w-full min-w-0 flex-col gap-1 text-sm sm:w-auto">
          File
          <input name="file" type="file" accept="application/pdf,.pdf,text/csv,.csv" required className="text-sm" />
        </label>
        <button type="submit" name="step" value="preview" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
          {pending ? "Working…" : "Preview"}
        </button>
      </div>

      {state.message && (
        <p role="status" className={state.status === "error" ? "text-sm text-negative" : "text-sm"}>
          {state.message}
        </p>
      )}

      {state.status === "preview" && (
        <div className="flex flex-col gap-3">
          {/* Focusable so a keyboard can scroll the table where it is wider than its column. */}
          <div className="overflow-x-auto" role="region" aria-label="Trades found in the file, scrolls sideways" tabIndex={0}>
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Trades found in the file</caption>
              <thead className="text-muted">
                <tr>
                  <th className="py-1 pr-3 font-normal">Date</th>
                  <th className="py-1 pr-3 font-normal">Type</th>
                  <th className="py-1 pr-3 font-normal">Security</th>
                  <th className="py-1 pr-3 text-right font-normal">Units</th>
                  <th className="py-1 pr-3 text-right font-normal">Price</th>
                  <th className="py-1 pr-3 text-right font-normal">Value</th>
                  <th className="py-1 pr-3 text-right font-normal">Brokerage</th>
                  <th className="py-1 font-normal">Status</th>
                </tr>
              </thead>
              <tbody>
                {state.rows.map((r) => (
                  <tr key={r.reference} className={r.alreadyImported ? "text-muted" : undefined}>
                    <td className="py-1 pr-3 whitespace-nowrap">{fullDate(r.tradeDate)}</td>
                    <td className="py-1 pr-3 capitalize">{r.type}</td>
                    <td className="py-1 pr-3">
                      <span className="font-medium">{r.code}</span> {r.securityName}
                      {r.newSecurity && <span className="ml-1 text-xs text-muted">(new security)</span>}
                    </td>
                    <td className="py-1 pr-3 text-right tabular-nums">{r.quantity}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{r.price}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{r.amount}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{r.fees}</td>
                    <td className="py-1">{r.alreadyImported ? "Already in account" : "New"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {state.notes.length > 0 && (
            <ul className="list-disc pl-5 text-xs text-muted">
              {state.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          {!state.previouslyImported && state.rows.some((r) => !r.alreadyImported) && (
            <button
              type="submit"
              name="step"
              value="commit"
              disabled={pending}
              className="self-start rounded bg-foreground px-3 py-1.5 text-sm text-background disabled:opacity-60"
            >
              Confirm import
            </button>
          )}
        </div>
      )}
    </form>
  );
}
