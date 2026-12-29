"use client";

import { useSafeAction } from "@/lib/ui/kept-form";
import { gmailScript } from "../services/gmail-script";
import { createInboxKeyAction, type InboxKeyState } from "./inbox-actions";

/** Creates a key and shows the ready-to-paste script once. */
export function GmailKeyForm({ endpoint }: { endpoint: string }) {
  const [state, action, pending] = useSafeAction<InboxKeyState>(createInboxKeyAction, { status: "idle", message: "" });
  return (
    <div className="flex flex-col gap-3">
      <form action={action} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm font-medium">
          Key name
          <input name="label" defaultValue="Gmail script" maxLength={80} className="min-h-11 w-full rounded border border-border px-3" />
        </label>
        <button type="submit" disabled={pending} className="btn-primary">
          Create key and script
        </button>
      </form>
      {state.message && (
        <p role={state.status === "error" ? "alert" : "status"} className={state.status === "error" ? "text-[0.9375rem] text-negative" : "text-[0.9375rem] font-medium text-positive"}>
          {state.message}
        </p>
      )}
      {state.status === "created" && (
        <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm font-medium">
          Script to paste into Google Apps Script
          <textarea readOnly rows={14} value={gmailScript(endpoint, state.key)} className="rounded border border-border p-3 font-mono text-xs" />
        </label>
      )}
    </div>
  );
}
