"use client";

import { useActionState, useState } from "react";
import { createAutomationAction, type FormState } from "./actions";

const INITIAL: FormState = { status: "idle", message: "" };
const input = "rounded border border-border bg-transparent px-2 py-1.5";
const label = "flex flex-col gap-1 text-sm";

type Kind = "price_threshold" | "price_move" | "margin_of_safety" | "portfolio_summary" | "catalyst_reminder" | "thesis_broken" | "events" | "bias_review" | "risk_signals";
type Target = "security" | "watchlist" | "account" | "all";

export function NewAutomationForm({ watchlists, accounts }: { watchlists: { id: string; name: string }[]; accounts: { id: string; name: string }[] }) {
  const [state, action, pending] = useActionState(createAutomationAction, INITIAL);
  const [kind, setKind] = useState<Kind>("price_threshold");
  const [target, setTarget] = useState<Target>("security");
  const chooseKind = (next: Kind) => {
    setKind(next);
    if (next === "portfolio_summary") setTarget("account");
    else if (next === "catalyst_reminder" || next === "thesis_broken" || next === "events" || next === "bias_review" || next === "risk_signals") setTarget("all");
    else if (target === "account" || target === "all") setTarget("security");
  };
  const [schedule, setSchedule] = useState("weekdays");
  const [basis, setBasis] = useState("intrinsic_value");

  return (
    <form action={action} className="flex flex-col gap-4" aria-label="New automation">
      <div className="flex flex-wrap items-end gap-3">
        <label className={label}>
          Name
          <input name="name" required maxLength={80} placeholder="e.g. BHP below $40" className={`${input} w-64`} />
        </label>
        <label className={label}>
          Watch for
          <select name="kind" value={kind} onChange={(e) => chooseKind(e.target.value as Kind)} className={input}>
            <option value="price_threshold">Price crosses a level</option>
            <option value="price_move">Large price move</option>
            <option value="margin_of_safety">Margin of safety reached</option>
            <option value="portfolio_summary" disabled={accounts.length === 0}>
              Daily portfolio summary
            </option>
            <option value="catalyst_reminder">Upcoming catalyst dates</option>
            <option value="thesis_broken">A thesis pillar breaks</option>
            <option value="events">New announcements and filings</option>
            <option value="bias_review">Bias checks on my decisions</option>
            <option value="risk_signals">Risk signals before the price moves</option>
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className={label}>
          On
          <select name="target" value={target} onChange={(e) => setTarget(e.target.value as Target)} className={input}>
            {kind === "portfolio_summary" ? (
              <option value="account">An account</option>
            ) : (
              <>
                {kind === "catalyst_reminder" && <option value="all">Every event in the calendar</option>}
                {kind === "thesis_broken" && <option value="all">Every thesis</option>}
                {kind === "events" && <option value="all">Every event</option>}
                {kind === "bias_review" && <option value="all">Every security with a thesis or decision</option>}
                {kind === "risk_signals" && <option value="all">Everything I hold, research or follow</option>}
                <option value="security">One security</option>
                <option value="watchlist" disabled={watchlists.length === 0}>
                  A watchlist
                </option>
              </>
            )}
          </select>
        </label>
        {target === "account" ? (
          <label className={label}>
            Account
            <select name="accountId" required className={input}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
        ) : target === "all" ? null : target === "security" ? (
          <label className={label}>
            ASX code
            <input name="code" required maxLength={6} autoComplete="off" placeholder="e.g. BHP" className={`${input} w-28 uppercase`} />
          </label>
        ) : (
          <label className={label}>
            Watchlist
            <select name="watchlistId" required className={input}>
              {watchlists.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        {kind === "price_threshold" && (
          <>
            <label className={label}>
              When the close is
              <select name="direction" className={input}>
                <option value="above">at or above</option>
                <option value="below">at or below</option>
              </select>
            </label>
            <label className={label}>
              Price (AUD)
              <input name="level" required inputMode="decimal" placeholder="e.g. 42.50" className={`${input} w-32`} />
            </label>
          </>
        )}
        {kind === "price_move" && (
          <>
            <label className={label}>
              Move of at least (%)
              <input name="thresholdPercent" required inputMode="decimal" defaultValue="5" className={`${input} w-24`} />
            </label>
            <label className={label}>
              Over (days)
              <input name="lookbackDays" required inputMode="numeric" defaultValue="1" className={`${input} w-24`} />
              <span className="text-xs text-muted">1 = since the previous close</span>
            </label>
          </>
        )}
        {kind === "catalyst_reminder" && (
          <label className={label}>
            Remind this many days ahead
            <input name="daysBefore" required inputMode="numeric" defaultValue="7" className={`${input} w-24`} />
            <span className="text-xs text-muted">0 = on the day. Uses the catalyst calendar below.</span>
          </label>
        )}
        {kind === "events" && (
          <>
            <label className={label}>
              Happened in the last (days)
              <input name="lookbackDays" required inputMode="numeric" defaultValue="3" className={`${input} w-24`} />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="materialOnly" />
              Material only
            </label>
          </>
        )}
        {kind === "thesis_broken" && (
          <p className="text-sm text-muted">Alerts once when a pillar of your current thesis breaks: an indicator fails its threshold or you mark it failed.</p>
        )}
        {kind === "margin_of_safety" && (
          <>
            <label className={label}>
              Compare the price with
              <select name="basis" value={basis} onChange={(e) => setBasis(e.target.value)} className={input}>
                <option value="intrinsic_value">Intrinsic value</option>
                <option value="buy_below">Buy-below price</option>
              </select>
            </label>
            <label className={label}>
              {basis === "buy_below" ? "Price at least this far below the buy-below price (%)" : "Price at least this far below intrinsic value (%)"}
              <input key={basis} name="minMarginPercent" required inputMode="decimal" defaultValue={basis === "buy_below" ? "0" : "25"} className={`${input} w-24`} />
              <span className="text-xs text-muted">
                {basis === "buy_below"
                  ? "0% alerts once the price is at or below the buy-below price: the latest valuation's 3-year expected value at your required return plus 3%."
                  : "Uses the latest published valuation."}
              </span>
            </label>
          </>
        )}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className={label}>
          Runs
          <select name="schedule" value={schedule} onChange={(e) => setSchedule(e.target.value)} className={input}>
            <option value="weekdays">Monday to Friday</option>
            <option value="daily">Every day</option>
            <option value="weekly">Once a week</option>
          </select>
        </label>
        {schedule === "weekly" && (
          <label className={label}>
            Day
            <select name="weekday" className={input}>
              {["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map((d, i) => (
                <option key={d} value={i + 1}>
                  {d}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className={label}>
          Raise alerts that are
          <select name="minMateriality" key={kind === "portfolio_summary" ? "summary" : "rule"} defaultValue={kind === "portfolio_summary" ? "info" : "notable"} className={input}>
            <option value="info">any level</option>
            <option value="notable">notable or material</option>
            <option value="material">material only</option>
          </select>
        </label>
        <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
          {pending ? "Adding…" : "Add automation"}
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
