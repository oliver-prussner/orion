"use client";

import { useActionState } from "react";
import { addCashFlowReportAction, readCashFlowPdfAction, type CashFlowReadState, type CashFlowState } from "./cash-flow-actions";

const INITIAL: CashFlowState = { status: "idle", message: "" };
const READ_INITIAL: CashFlowReadState = { status: "idle", message: "" };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function quarterLabel(iso: string): string {
  const [y, m] = iso.split("-");
  return `${MONTHS[Number(m) - 1] ?? m} ${y} quarter`;
}
const input = "rounded border border-border bg-transparent px-2 py-1.5 text-sm";
const label = "flex flex-col gap-1 text-sm";

/** Entry form for one quarter's Appendix 4C or 5B (issue #198). */
export function CashFlowForm({ securityId, currency }: { securityId: string; currency: string }) {
  const [read, readAction, reading] = useActionState(readCashFlowPdfAction, READ_INITIAL);
  const draft = read.draft;
  return (
    <div className="flex flex-col gap-4">
      <form action={readAction} aria-label="Read figures from a 4C or 5B PDF" className="flex flex-wrap items-end gap-3">
        <label className={label}>
          Read the figures from the lodged PDF (optional)
          <input name="file" type="file" accept="application/pdf,.pdf" required className="text-sm" />
        </label>
        <button type="submit" disabled={reading} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
          Read figures
        </button>
        {read.message && (
          <p role="status" className={read.status === "error" ? "w-full text-sm text-negative" : "w-full text-sm"}>
            {read.message}
          </p>
        )}
      </form>
      <EntryForm key={read.readAt ?? 0} securityId={securityId} currency={currency} draft={draft} />
    </div>
  );
}

function EntryForm({ securityId, currency, draft }: { securityId: string; currency: string; draft: CashFlowReadState["draft"] }) {
  const [state, action, pending] = useActionState(addCashFlowReportAction, INITIAL);
  const source = draft ? `Appendix ${draft.form}, ${quarterLabel(draft.quarterEnded)} (figures read from the lodged PDF)` : undefined;
  return (
    <form action={action} aria-label="Add a quarterly cash flow report" className="flex flex-col gap-3">
      <input type="hidden" name="securityId" value={securityId} />
      <div className="flex flex-wrap items-end gap-3">
        <label className={label}>
          Report
          <select name="form" defaultValue={draft?.form ?? "5B"} className={input}>
            <option value="5B">Appendix 5B (mining and oil and gas)</option>
            <option value="4C">Appendix 4C (other early-stage)</option>
          </select>
        </label>
        <label className={label}>
          Quarter ended
          <input name="quarterEnded" type="date" required defaultValue={draft?.quarterEnded} className={input} />
        </label>
        <label className={label}>
          Currency
          <input name="currency" required maxLength={3} defaultValue={draft?.currency ?? currency} className={`${input} w-20 uppercase`} />
        </label>
        <label className={label}>
          Figures are in
          <select name="unit" defaultValue={draft?.unit ?? "1000"} className={input}>
            <option value="1000">thousands (as in the report)</option>
            <option value="1">dollars</option>
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className={label}>
          Cash at quarter end
          <input name="cash" required defaultValue={draft?.cash} inputMode="decimal" className={`${input} w-36`} />
        </label>
        <label className={label}>
          Net operating cash flow
          <input name="operating" required defaultValue={draft?.operating} inputMode="decimal" placeholder="e.g. -850" className={`${input} w-36`} />
        </label>
        <label className={label}>
          Net investing cash flow
          <input name="investing" required defaultValue={draft?.investing} inputMode="decimal" placeholder="e.g. -1200" className={`${input} w-36`} />
        </label>
        <label className={label}>
          Net financing cash flow
          <input name="financing" defaultValue={draft?.financing} inputMode="decimal" className={`${input} w-36`} />
        </label>
        <label className={label}>
          Unused facilities
          <input name="unusedFacilities" defaultValue={draft?.unusedFacilities} inputMode="decimal" className={`${input} w-36`} />
        </label>
        <label className={label}>
          Shares on issue
          <input name="sharesOnIssue" inputMode="numeric" className={`${input} w-40`} />
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className={label}>
          Source
          <input name="sourceDescription" required defaultValue={source} maxLength={500} placeholder="e.g. Appendix 5B, September 2026 quarter" className={`${input} w-80`} />
        </label>
        <label className={label}>
          Link (optional)
          <input name="sourceUrl" type="url" placeholder="https://" className={`${input} w-64`} />
        </label>
        <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
          Save quarter
        </button>
      </div>
      {state.message && (
        <p role="status" className={state.status === "error" ? "text-sm text-negative" : "text-sm"}>
          {state.message}
        </p>
      )}
    </form>
  );
}
