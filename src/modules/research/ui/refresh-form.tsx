"use client";

import Link from "next/link";
import { useState } from "react";
import { useSafeAction } from "@/lib/ui/kept-form";
import { refreshAction, type TemplateState } from "./actions";

const INITIAL: TemplateState = { status: "idle", message: "" };

/** Refreshing published research (issue #106): instructions for a new Claude session, then import as a new draft. */
export function RefreshForm({ versionId }: { versionId: string }) {
  const [state, action, pending] = useSafeAction(refreshAction, INITIAL);
  const [copied, setCopied] = useState(false);

  async function copy() {
    if (!state.prompt) return;
    await navigator.clipboard.writeText(state.prompt);
    setCopied(true);
  }

  return (
    <div className="flex flex-col gap-3">
      <form action={action} onSubmit={() => setCopied(false)}>
        <input type="hidden" name="versionId" value={versionId} />
        <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
          {pending ? "Working…" : "Make refresh instructions"}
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
            <button type="button" onClick={copy} className="rounded border border-border px-3 py-1.5 text-sm">
              {copied ? "Copied" : "Copy instructions"}
            </button>
            <span className="text-sm text-muted">
              Paste them into a new Claude chat with web search on, save the answer as a .json file, then{" "}
              <Link href="/research" className="underline">
                import it
              </Link>{" "}
              as a new draft.
            </span>
          </div>
          <textarea readOnly value={state.prompt} aria-label="Refresh instructions" rows={10} className="w-full rounded border border-border bg-transparent p-2 font-mono text-xs" />
        </div>
      )}
    </div>
  );
}
