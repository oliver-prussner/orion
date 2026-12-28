"use client";

import { useState, type ReactNode } from "react";

export interface CaseView {
  readonly id: string;
  /** On the switch: "Bear". */
  readonly short: string;
  /** Above the big figure: "If it goes badly". */
  readonly label: string;
  readonly value: string;
  readonly versus?: string | null;
  readonly tone?: "up" | "down" | null;
  readonly assumes: readonly { label: string; value: string }[];
  readonly why?: string | null;
}

/** What a share is worth in each case. Tap a case to see its value and what it takes to get there. */
export function CaseSwitch({ cases, scale }: { cases: readonly CaseView[]; scale: ReactNode }) {
  const [id, setId] = useState(cases.some((c) => c.id === "base") ? "base" : cases[0]!.id);
  const at = Math.max(0, cases.findIndex((c) => c.id === id));
  const shown = cases[at]!;
  return (
    <section aria-label="What a share is worth" className="card p-4">
      <div aria-live="polite">
        <p className="text-[0.9375rem] text-muted">{shown.label}</p>
        <p className="figure mt-0.5 text-[2.25rem] leading-tight font-bold tracking-tight tabular-nums">{shown.value}</p>
        {shown.versus && <p className={`mt-0.5 text-[0.9375rem] font-medium ${shown.tone === "up" ? "text-positive" : shown.tone === "down" ? "text-negative" : "text-muted"}`}>{shown.versus}</p>}
      </div>
      {scale && <div className="mt-5 mb-1.5">{scale}</div>}
      <div role="group" aria-label="Case" className="relative mt-4 grid rounded-lg bg-surface p-0.5" style={{ gridTemplateColumns: `repeat(${cases.length}, minmax(0, 1fr))` }}>
        <span
          aria-hidden
          className="absolute inset-y-0.5 left-0.5 rounded-md bg-card ring-1 ring-border transition-transform duration-150 ease-[cubic-bezier(.2,0,0,1)] motion-reduce:transition-none"
          style={{ width: `calc((100% - 4px) / ${cases.length})`, transform: `translateX(${at * 100}%)` }}
        />
        {cases.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={c.id === id}
            onClick={() => setId(c.id)}
            className={`relative flex min-h-12 flex-col items-center justify-center py-1.5 leading-tight transition-colors duration-150 ${c.id === id ? "text-foreground" : "text-muted"}`}
          >
            <span className="text-[0.84375rem]">{c.short}</span>
            <span className="text-[0.875rem] font-semibold tabular-nums">{c.value}</span>
          </button>
        ))}
      </div>
      {(shown.assumes.length > 0 || shown.why) && (
        <div className="mt-4 text-[0.9375rem]">
          {shown.assumes.length > 0 && (
            <dl className="divide-y divide-border border-t border-border">
              {shown.assumes.map((a) => (
                <div key={a.label} className="flex justify-between gap-4 py-2.5">
                  <dt className="text-muted">{a.label}</dt>
                  <dd className="text-right font-medium tabular-nums">{a.value}</dd>
                </div>
              ))}
            </dl>
          )}
          {shown.why && <p className="border-t border-border pt-3 leading-relaxed">{shown.why}</p>}
        </div>
      )}
    </section>
  );
}
