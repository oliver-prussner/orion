"use client";

import { LISTING_EXCHANGE_CODES } from "@/core/marketdata/exchanges";
import { codeKeys } from "@/lib/ui/code-keys";
import { useState } from "react";
import { useKeptForm } from "@/lib/ui/kept-form";
import { PLAYBOOKS } from "@/core/research/playbooks";
import { templateAction, type TemplateState } from "./actions";

const INITIAL: TemplateState = { status: "idle", message: "" };

/** Step 1: build the instructions to paste into a Claude session (D-018). */
export function TemplateForm() {
  const { state, pending, form } = useKeptForm(templateAction, INITIAL, { clear: false });
  const [copied, setCopied] = useState(false);

  async function copy() {
    if (!state.prompt) return;
    await navigator.clipboard.writeText(state.prompt);
    setCopied(true);
  }

  return (
    <div className="flex flex-col gap-3">
      <form {...form} className="fields" onSubmit={(e) => (setCopied(false), form.onSubmit(e))}>
        <label className="flex flex-col gap-1 text-sm">
          Exchange
          <select name="exchange" defaultValue="ASX" className="rounded border border-border bg-transparent px-2 py-1.5">
            {LISTING_EXCHANGE_CODES.map((code) => (
              <option key={code}>{code}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Code
          <input name="code" {...codeKeys} required maxLength={10} placeholder="WA1" className="w-24 rounded border border-border bg-transparent px-2 py-1.5 uppercase" />
        </label>
        <label className="flex flex-col gap-1 text-sm wide">
          Company name
          <input name="name" required maxLength={200} placeholder="Company name" className="w-64 rounded border border-border bg-transparent px-2 py-1.5" />
        </label>
        <label className="flex flex-col gap-1 text-sm wide">
          Company type
          <select name="playbook" defaultValue="general" className="rounded border border-border bg-transparent px-2 py-1.5">
            {PLAYBOOKS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={pending} className="wide justify-self-start rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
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
          <div className="flex items-center gap-3">
            <button type="button" onClick={copy} className="rounded border border-border px-3 py-1.5 text-sm">
              {copied ? "Copied" : "Copy instructions"}
            </button>
            <span className="text-sm text-muted">Paste them into a new Claude chat with web search on, then save Claude&apos;s answer as a .json file.</span>
          </div>
          <textarea readOnly value={state.prompt} aria-label="Research instructions" rows={10} className="w-full rounded border border-border bg-transparent p-2 font-mono text-xs" />
        </div>
      )}
    </div>
  );
}
