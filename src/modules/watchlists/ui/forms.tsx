"use client";

import { codeKeys } from "@/lib/ui/code-keys";
import { startTransition, useState, type FormEvent } from "react";
import { useKeptForm, useSafeAction } from "@/lib/ui/kept-form";
import { addItemAction, createWatchlistAction, importAction, updateItemAction, type FormState, type ImportState } from "./actions";

const INITIAL: FormState = { status: "idle", message: "" };
const input = "rounded border border-border bg-transparent px-2 py-1.5";

function Status({ state }: { state: FormState }) {
  if (!state.message) return null;
  return (
    <p role="status" className={state.status === "error" ? "w-full text-sm text-negative" : "w-full text-sm"}>
      {state.message}
    </p>
  );
}

export function CreateWatchlistForm({ first = false }: { /** The only thing to do on the screen, so its button is the main one. */ first?: boolean }) {
  const { state, pending, form } = useKeptForm(createWatchlistAction, INITIAL);
  return (
    <form {...form} className="flex flex-wrap items-end gap-3">
      <label className="flex flex-col max-sm:w-full gap-1 text-sm">
        Watchlist name
        <input name="name" required maxLength={80} placeholder="e.g. Gold producers" defaultValue={state.values?.name} className={input} />
      </label>
      <label className="flex flex-col max-sm:w-full gap-1 text-sm">
        Description (optional)
        <input name="description" maxLength={200} defaultValue={state.values?.description} className={input} />
      </label>
      <button type="submit" disabled={pending} className={first ? "btn-primary disabled:opacity-60 max-sm:w-full" : "rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60"}>
        {pending ? "Creating…" : "Create watchlist"}
      </button>
      <Status state={state} />
    </form>
  );
}

export function AddItemForm({ watchlistId }: { watchlistId: string }) {
  const { state, pending, form } = useKeptForm(addItemAction, INITIAL);
  return (
    <form {...form} className="grid grid-cols-2 items-start gap-x-3 gap-y-4 lg:grid-cols-3">
      <input type="hidden" name="watchlistId" value={watchlistId} />
      <label className="flex min-w-0 flex-col gap-1 text-sm">
        Exchange
        <select name="exchange" defaultValue={state.values?.exchange || "ASX"} className={`${input} w-full`}>
          <option value="ASX">ASX</option>
          <option value="NASDAQ">NASDAQ</option>
          <option value="NYSE">NYSE</option>
        </select>
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-sm">
        Code
        <input name="code" {...codeKeys} required maxLength={6} placeholder="e.g. BHP" defaultValue={state.values?.code} className={`${input} w-full uppercase`} />
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-sm">
        Company name
        <input name="securityName" maxLength={120} defaultValue={state.values?.securityName} className={`${input} w-full`} />
        <span className="text-xs text-muted">Only needed if Orion has not seen the code before.</span>
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-sm">
        Why you are watching it (optional)
        <input name="note" maxLength={500} defaultValue={state.values?.note} className={`${input} w-full`} />
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-sm">
        Entry price (optional)
        <input name="entryPrice" inputMode="decimal" autoComplete="off" defaultValue={state.values?.entryPrice} className={`${input} w-full`} />
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-sm">
        Target price (optional)
        <input name="targetPrice" inputMode="decimal" autoComplete="off" defaultValue={state.values?.targetPrice} className={`${input} w-full`} />
      </label>
      <button type="submit" disabled={pending} className="col-span-full rounded border border-border px-4 py-1.5 text-sm sm:justify-self-start disabled:opacity-60">
        {pending ? "Adding…" : "Add to watchlist"}
      </button>
      <div className="col-span-full empty:hidden">
        <Status state={state} />
      </div>
    </form>
  );
}

export function ItemEditForm({ id, ticker, note, entryPrice, targetPrice }: { id: string; ticker: string; note: string | null; entryPrice: string | null; targetPrice: string | null }) {
  const { state, pending, form } = useKeptForm(updateItemAction, INITIAL, { clear: false });
  return (
    <form {...form} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="id" value={id} />
      <label className="flex flex-col max-sm:w-full gap-1 text-xs">
        Note
        <input name="note" defaultValue={note ?? ""} maxLength={500} aria-label={`Note for ${ticker}`} className={`${input} w-full sm:w-64`} />
      </label>
      <label className="flex min-w-0 flex-col max-sm:flex-1 gap-1 text-xs">
        Entry price
        <input name="entryPrice" defaultValue={entryPrice ?? ""} inputMode="decimal" aria-label={`Entry price for ${ticker}`} className={`${input} w-full sm:w-24`} />
      </label>
      <label className="flex min-w-0 flex-col max-sm:flex-1 gap-1 text-xs">
        Target price
        <input name="targetPrice" defaultValue={targetPrice ?? ""} inputMode="decimal" aria-label={`Target price for ${ticker}`} className={`${input} w-full sm:w-24`} />
      </label>
      <button type="submit" disabled={pending} className="rounded border border-border px-2 py-1 text-xs disabled:opacity-60" aria-label={`Save ${ticker}`}>
        {pending ? "Saving…" : "Save"}
      </button>
      <Status state={state} />
    </form>
  );
}

const IMPORT_INITIAL: ImportState = { status: "idle", message: "" };

const STATUS_LABEL = { new: "Will be added", already_on_list: "Already on the list", needs_name: "Needs a company name" } as const;

/**
 * Import a CommSec watchlist CSV or a pasted list: preview, then confirm. The
 * browser keeps the file or text and sends it again on confirm.
 */
export function ImportForm({ watchlistId }: { watchlistId: string }) {
  const [state, action, pending] = useSafeAction(importAction, IMPORT_INITIAL);
  const [source, setSource] = useState<"csv" | "paste">("csv");

  // Submit by hand: React resets a form after an action, which would clear the file between preview and confirm.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const data = new FormData(event.currentTarget, submitter);
    startTransition(() => action(data));
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <input type="hidden" name="watchlistId" value={watchlistId} />
      <div className="flex flex-wrap items-start gap-3">
        <label className="flex flex-col gap-1 text-sm">
          Source
          <select name="source" value={source} onChange={(e) => setSource(e.target.value as "csv" | "paste")} className={input}>
            <option value="csv">CommSec watchlist download (CSV)</option>
            <option value="paste">Typed or pasted list</option>
          </select>
        </label>
        {source === "csv" ? (
          <label className="flex flex-col gap-1 text-sm">
            CSV file
            <input name="file" type="file" accept=".csv,text/csv" required className="text-sm" />
            <span className="text-xs text-muted">Its Sector column also fills the sector of any company that has none yet.</span>
          </label>
        ) : (
          <label className="flex flex-col gap-1 text-sm">
            Default exchange
            <select name="exchange" defaultValue="ASX" className={input}>
              <option value="ASX">ASX</option>
              <option value="NASDAQ">NASDAQ</option>
              <option value="NYSE">NYSE</option>
            </select>
          </label>
        )}
      </div>
      {source === "paste" && (
        <label className="flex flex-col gap-1 text-sm">
          Codes and names
          <textarea name="text" required rows={6} className={`${input} font-mono`} placeholder={"BHP BHP Group\nVAS Vanguard Australian Shares Index ETF\nNASDAQ:MSFT Microsoft"} />
          <span className="text-xs text-muted">One per line: the code, then the company name. Write NASDAQ:CODE or NYSE:CODE for US shares.</span>
        </label>
      )}
      <button type="submit" name="step" value="preview" disabled={pending} className="self-start rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
        {pending ? "Working…" : "Preview"}
      </button>

      {state.message && (
        <p role="status" className={state.status === "error" ? "text-sm text-negative" : "text-sm"}>
          {state.message}
        </p>
      )}

      {state.status === "preview" && (
        <div className="flex flex-col gap-3">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Securities to import</caption>
              <thead className="text-muted">
                <tr>
                  <th className="py-1 pr-3 font-normal">Security</th>
                  <th className="py-1 pr-3 font-normal">Added</th>
                  <th className="py-1 pr-3 text-right font-normal">Entry</th>
                  <th className="py-1 pr-3 text-right font-normal">Target</th>
                  <th className="py-1 font-normal">Status</th>
                </tr>
              </thead>
              <tbody>
                {state.rows.map((r) => (
                  <tr key={`${r.exchange}:${r.code}`} className={r.status === "already_on_list" ? "text-muted" : undefined}>
                    <td className="py-1 pr-3">
                      <span className="font-medium">{r.code}</span> <span className="text-muted">{r.exchange}</span> {r.name}
                      {r.newSecurity && r.name && <span className="ml-1 text-xs text-muted">(new to Orion)</span>}
                    </td>
                    <td className="py-1 pr-3">{r.addedOn ?? "today"}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{r.entryPrice ?? ""}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{r.targetPrice ?? ""}</td>
                    <td className={r.status === "needs_name" ? "py-1 text-negative" : "py-1"}>{STATUS_LABEL[r.status]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {state.rows.some((r) => r.status === "new") && !state.rows.some((r) => r.status === "needs_name") && (
            <button type="submit" name="step" value="commit" disabled={pending} className="self-start rounded bg-foreground px-3 py-1.5 text-sm text-background disabled:opacity-60">
              Confirm import
            </button>
          )}
        </div>
      )}
    </form>
  );
}
