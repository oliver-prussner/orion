"use client";

import { useActionState } from "react";
import { gmailScript } from "../services/gmail-script";
import { createInboxKeyAction, type InboxKeyState } from "./inbox-actions";

/** Creates a key and shows the ready-to-paste script once. */
export function GmailKeyForm({ endpoint }: { endpoint: string }) {
  const [state, action, pending] = useActionState<InboxKeyState, FormData>(createInboxKeyAction, { status: "idle", message: "" });
  return (
    <div className="flex flex-col gap-3">
      <form action={action} className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          Key name
          <input name="label" defaultValue="Gmail script" maxLength={80} className="rounded border border-border bg-transparent px-2 py-1.5" />
        </label>
        <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm">
          Create key and script
        </button>
      </form>
      {state.message && (
        <p role={state.status === "error" ? "alert" : "status"} className={state.status === "error" ? "text-sm text-negative" : "text-sm"}>
          {state.message}
        </p>
      )}
      {state.status === "created" && (
        <label className="flex flex-col gap-1 text-sm">
          Script to paste into Google Apps Script
          <textarea readOnly rows={14} value={gmailScript(endpoint, state.key)} className="rounded border border-border bg-transparent p-2 font-mono text-xs" />
        </label>
      )}
    </div>
  );
}
