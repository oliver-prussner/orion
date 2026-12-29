"use client";

import { useState, type ReactNode } from "react";
import { RollingNumber } from "@/lib/ui/rolling-number";
import { ShareBar } from "@/lib/ui/share-bar";
import type { StressScenarioView } from "../services/stress-view";

const TONES = { down: "text-negative", up: "text-positive", flat: "text-muted", unknown: "text-muted" } as const;

/**
 * Pick a "what if" and watch the total roll and each bar slide from where it
 * was. Every scenario is worked out on the server first, so a tap needs no wait.
 */
export function StressExplorer({ account, unit, scenarios, initial, unknownHelp }: { account: string; unit: string; scenarios: readonly StressScenarioView[]; initial: string | undefined; unknownHelp: ReactNode }) {
  const [picked, setPicked] = useState(initial);
  const shown = scenarios.find((s) => s.id === picked) ?? scenarios[0]!;

  function pick(id: string) {
    setPicked(id);
    // Keeps the address shareable without asking the server for the page again.
    const url = new URL(window.location.href);
    if (id === "today") url.searchParams.delete("scenario");
    else url.searchParams.set("scenario", id);
    window.history.replaceState(window.history.state, "", url);
  }

  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <div className="card p-4">
        <div role="status">
          <p className="text-sm text-muted">{shown.id === "today" ? "Worth today" : shown.name}</p>
          <p className="mt-1 text-[2.25rem] leading-tight font-semibold tracking-tight">
            <RollingNumber text={shown.value} className="figure" /> <span className="text-base font-medium tracking-normal text-muted">{unit}</span>
          </p>
          <p className={`mt-1 min-h-6 text-[0.9375rem] font-medium ${TONES[shown.direction]}`}>
            {shown.id === "today" ? "" : shown.direction === "unknown" ? "Not known: nothing you own is linked to it" : shown.change ? `You would ${shown.change} (${shown.percent})` : "No change to what you own"}
          </p>
        </div>
        <div role="group" aria-label={`What if, for ${account}`} className="mt-4 grid grid-cols-2 gap-2">
          {scenarios.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={s.id === shown.id}
              onClick={() => pick(s.id)}
              className={`flex min-h-15 flex-col justify-between gap-1 rounded-lg px-3 py-2 text-left text-sm leading-snug font-medium transition-[background-color,color,transform] duration-(--press) active:scale-[0.97] ${s.id === shown.id ? "bg-foreground text-background" : "bg-surface"}`}
            >
              {s.name}
              <span className={`figure text-[0.8125rem] ${s.id === shown.id ? "" : TONES[s.direction]}`}>{s.id === "today" ? s.value : s.percent}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="card p-4">
        <p className="text-sm text-muted">{shown.description}</p>
        {shown.assumption && <p className="mt-1 text-sm text-muted">{shown.assumption}</p>}
        {shown.direction === "unknown" && <p className="mt-2 text-sm">{unknownHelp}</p>}
        {shown.drivers && <p className="mt-2 text-[0.9375rem] font-medium">{shown.drivers}</p>}
        <ul aria-label={`Each holding: ${shown.name}`} className="mt-4 flex flex-col gap-3.5">
          {shown.holdings.map((h) => (
            <li key={h.id}>
              <ShareBar
                label={
                  <>
                    <span className="font-semibold">{h.ticker}</span> <span className="text-[0.84375rem] text-muted">{h.why}</span>
                  </>
                }
                value={<RollingNumber text={h.value} />}
                share={h.after}
                was={h.now}
              />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
