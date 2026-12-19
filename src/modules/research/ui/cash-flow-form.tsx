"use client";

import { useActionState } from "react";
import { addCashFlowReportAction, type CashFlowState } from "./cash-flow-actions";

const INITIAL: CashFlowState = { status: "idle", message: "" };
const input = "rounded border border-border bg-transparent px-2 py-1.5 text-sm";
const label = "flex flex-col gap-1 text-sm";

/** Entry form for one quarter's Appendix 4C or 5B (issue #198). */
export function CashFlowForm({ securityId, currency }: { securityId: string; currency: string }) {
  const [state, action, pending] = useActionState(addCashFlowReportAction, INITIAL);
  return (
    <form action={action} aria-label="Add a quarterly cash flow report" className="flex flex-col gap-3">
      <input type="hidden" name="securityId" value={securityId} />
      <div className="flex flex-wrap items-end gap-3">
        <label className={label}>
          Report
          <select name="form" defaultValue="5B" className={input}>
            <option value="5B">Appendix 5B (mining and oil and gas)</option>
            <option value="4C">Appendix 4C (other early-stage)</option>
          </select>
        </label>
        <label className={label}>
          Quarter ended
          <input name="quarterEnded" type="date" required className={input} />
        </label>
        <label className={label}>
          Currency
          <input name="currency" required maxLength={3} defaultValue={currency} className={`${input} w-20 uppercase`} />
        </label>
        <label className={label}>
          Figures are in
          <select name="unit" defaultValue="1000" className={input}>
            <option value="1000">thousands (as in the report)</option>
            <option value="1">dollars</option>
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className={label}>
          Cash at quarter end
          <input name="cash" required inputMode="decimal" className={`${input} w-36`} />
        </label>
        <label className={label}>
          Net operating cash flow
          <input name="operating" required inputMode="decimal" placeholder="e.g. -850" className={`${input} w-36`} />
        </label>
        <label className={label}>
          Net investing cash flow
          <input name="investing" required inputMode="decimal" placeholder="e.g. -1200" className={`${input} w-36`} />
        </label>
        <label className={label}>
          Net financing cash flow
          <input name="financing" inputMode="decimal" className={`${input} w-36`} />
        </label>
        <label className={label}>
          Unused facilities
          <input name="unusedFacilities" inputMode="decimal" className={`${input} w-36`} />
        </label>
        <label className={label}>
          Shares on issue
          <input name="sharesOnIssue" inputMode="numeric" className={`${input} w-40`} />
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className={label}>
          Source
          <input name="sourceDescription" required maxLength={500} placeholder="e.g. Appendix 5B, September 2026 quarter" className={`${input} w-80`} />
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
        <p role="status" className={state.status === "error" ? "text-sm text-red-600" : "text-sm"}>
          {state.message}
        </p>
      )}
    </form>
  );
}
