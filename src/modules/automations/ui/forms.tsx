"use client";

import { codeKeys } from "@/lib/ui/code-keys";
import { useState } from "react";
import { ResultForm, type FormResult } from "@/lib/ui/result-form";
import { createAutomationAction } from "./actions";

const input = "min-h-11 w-full min-w-0 rounded border border-border px-3";
const label = "flex min-w-0 flex-col gap-1.5 text-sm font-medium";

type Kind = "price_threshold" | "price_move" | "margin_of_safety" | "portfolio_summary" | "catalyst_reminder" | "thesis_broken" | "events" | "bias_review" | "risk_signals";
type Target = "security" | "watchlist" | "account" | "all";

export function NewAutomationForm({ watchlists, accounts }: { watchlists: { id: string; name: string }[]; accounts: { id: string; name: string }[] }) {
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

  // The saved form goes back to its starting values; these choices have to go back with it.
  async function save(prev: FormResult, form: FormData): Promise<FormResult> {
    const result = await createAutomationAction(prev, form);
    if (result.status === "ok") {
      setKind("price_threshold");
      setTarget("security");
      setSchedule("weekdays");
      setBasis("intrinsic_value");
    }
    return result;
  }

  return (
    <ResultForm action={save} label="Watch for something new" button="Start watching" primary className="flex flex-col gap-4">
      <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2">
        <label className={label}>
          Name
          <input name="name" required maxLength={80} placeholder="e.g. BHP below $40" className={input} />
        </label>
        <label className={label}>
          Watch for
          <select name="kind" value={kind} onChange={(e) => chooseKind(e.target.value as Kind)} className={input}>
            <option value="price_threshold">A price</option>
            <option value="price_move">A big price move</option>
            <option value="margin_of_safety">Cheap enough against its value</option>
            <option value="portfolio_summary" disabled={accounts.length === 0}>
              Daily portfolio summary
            </option>
            <option value="catalyst_reminder">Upcoming dates</option>
            <option value="thesis_broken">A reason for owning fails</option>
            <option value="events">News and filings</option>
            <option value="bias_review">Bias in my decisions</option>
            <option value="risk_signals">Early warning signs</option>
          </select>
        </label>
      </div>

      <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2">
        <label className={label}>
          On
          <select name="target" value={target} onChange={(e) => setTarget(e.target.value as Target)} className={input}>
            {kind === "portfolio_summary" ? (
              <option value="account">An account</option>
            ) : (
              <>
                {kind === "catalyst_reminder" && <option value="all">Every date</option>}
                {kind === "thesis_broken" && <option value="all">Every company with written reasons</option>}
                {kind === "events" && <option value="all">Everything</option>}
                {kind === "bias_review" && <option value="all">Every company with reasons or a decision</option>}
                {kind === "risk_signals" && <option value="all">Everything I hold, research or follow</option>}
                <option value="security">One company</option>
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
            <input name="code" {...codeKeys} required maxLength={6} placeholder="e.g. BHP" className={`${input} uppercase`} />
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

      <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2">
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
              <input name="level" required inputMode="decimal" placeholder="e.g. 42.50" className={input} />
            </label>
          </>
        )}
        {kind === "price_move" && (
          <>
            <label className={label}>
              Move of at least (%)
              <input name="thresholdPercent" required inputMode="decimal" defaultValue="5" className={input} />
            </label>
            <label className={label}>
              Over (days)
              <input name="lookbackDays" required inputMode="numeric" defaultValue="1" className={input} />
              <span className="text-sm font-normal text-muted">1 = since the previous close</span>
            </label>
          </>
        )}
        {kind === "catalyst_reminder" && (
          <label className={label}>
            Remind this many days ahead
            <input name="daysBefore" required inputMode="numeric" defaultValue="7" className={input} />
            <span className="text-sm font-normal text-muted">0 = on the day. Uses the dates under Dates.</span>
          </label>
        )}
        {kind === "events" && (
          <>
            <label className={label}>
              Happened in the last (days)
              <input name="lookbackDays" required inputMode="numeric" defaultValue="3" className={input} />
            </label>
            <label className="flex min-h-11 items-center gap-3 text-[0.9375rem]">
              <input type="checkbox" name="materialOnly" />
              Big news only
            </label>
          </>
        )}
        {kind === "thesis_broken" && (
          <p className="text-sm text-muted">Tells you once when a reason fails: a figure misses its limit, or you mark it failed.</p>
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
              <input key={basis} name="minMarginPercent" required inputMode="decimal" defaultValue={basis === "buy_below" ? "0" : "25"} className={input} />
              <span className="text-sm font-normal text-muted">
                {basis === "buy_below"
                  ? "0% alerts once the price is at or below the buy-below price: the latest valuation's 3-year expected value at your required return plus 3%."
                  : "Uses the latest accepted valuation."}
              </span>
            </label>
          </>
        )}
      </div>

      <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2">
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
          Tell me about
          <select name="minMateriality" key={kind === "portfolio_summary" ? "summary" : "rule"} defaultValue={kind === "portfolio_summary" ? "info" : "notable"} className={input}>
            <option value="info">everything</option>
            <option value="notable">notable and big things</option>
            <option value="material">big things only</option>
          </select>
        </label>
      </div>
    </ResultForm>
  );
}
