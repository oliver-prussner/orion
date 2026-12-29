"use client";

import { useSafeAction } from "@/lib/ui/kept-form";
import { checkHoldingsAction, type HoldingsCheckState } from "./actions";

const INITIAL: HoldingsCheckState = { status: "idle", message: "" };

const STATUS_TEXT = {
  match: "Matches",
  units_differ: "Units differ",
  only_at_broker: "Only at CommSec",
  only_in_orion: "Only in Orion",
} as const;

/** Compare with CommSec's Holdings CSV (Portfolio > Holdings > Download). Reads only. */
export function HoldingsCheckForm({ accountId }: { accountId: string }) {
  const [state, action, pending] = useSafeAction(checkHoldingsAction, INITIAL);
  return (
    <div className="flex flex-col gap-3">
      <form action={action} className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="accountId" value={accountId} />
        <label className="flex flex-col gap-1 text-sm">
          CommSec holdings CSV
          <input name="file" type="file" accept=".csv,text/csv" required className="text-sm" />
        </label>
        <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
          {pending ? "Checking…" : "Check holdings"}
        </button>
      </form>
      {state.message && (
        <p role="status" className={state.status === "error" ? "text-sm text-negative" : "text-sm"}>
          {state.message}
        </p>
      )}
      {state.status === "checked" && (
        <>
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Holdings compared with CommSec</caption>
            <thead className="text-muted">
              <tr>
                <th className="py-1 pr-3 font-normal">Code</th>
                <th className="py-1 pr-3 text-right font-normal">CommSec units</th>
                <th className="py-1 pr-3 text-right font-normal">Orion units</th>
                <th className="py-1 pr-3 text-right font-normal">CommSec avg price</th>
                <th className="py-1 pr-3 text-right font-normal">Orion avg cost</th>
                <th className="py-1 font-normal">Result</th>
              </tr>
            </thead>
            <tbody>
              {state.rows.map((r) => (
                <tr key={r.code} className={r.status === "match" ? undefined : "text-negative"}>
                  <td className="py-1 pr-3 font-medium">{r.code}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{r.brokerUnits ?? "–"}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{r.orionUnits ?? "–"}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{r.brokerAverageCost ?? "–"}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{r.orionAverageCost ?? "–"}</td>
                  <td className="py-1">{STATUS_TEXT[r.status]}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-muted">
            Units should match exactly. Average prices can differ for good reasons: Orion uses the tax cost base (for example, a takeover carries over the
            original cost), while CommSec may use the market value at the time.
          </p>
        </>
      )}
    </div>
  );
}
