"use client";

import { useState, type ReactNode } from "react";
import { RollingNumber } from "@/lib/ui/rolling-number";
import { Segments } from "@/lib/ui/segments";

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
  const shown = cases.find((c) => c.id === id) ?? cases[0]!;
  return (
    <section aria-label="What a share is worth" className="card p-4">
      <div aria-live="polite">
        <p className="text-[0.9375rem] text-muted">{shown.label}</p>
        <p className="figure-lg mt-0.5 text-[2.375rem] leading-tight font-semibold">
          <RollingNumber text={shown.value} />
        </p>
        {shown.versus && <p className={`mt-0.5 text-[0.9375rem] font-medium ${shown.tone === "up" ? "text-positive" : shown.tone === "down" ? "text-negative" : "text-muted"}`}>{shown.versus}</p>}
      </div>
      {scale && <div className="mt-5 mb-1.5">{scale}</div>}
      <div className="mt-4">
        <Segments
          label="Case"
          value={shown.id}
          onChange={setId}
          options={cases.map((c) => ({
            id: c.id,
            label: (
              <span className="flex flex-col items-center py-1.5 leading-tight">
                <span className="text-[0.84375rem] font-medium">{c.short}</span> <span className="figure text-[0.875rem]">{c.value}</span>
              </span>
            ),
          }))}
        />
      </div>
      {(shown.assumes.length > 0 || shown.why) && (
        <div className="mt-4 text-[0.9375rem]">
          {shown.assumes.length > 0 && (
            <dl className="divide-y divide-border border-t border-border">
              {shown.assumes.map((a) => (
                <div key={a.label} className="flex justify-between gap-4 py-2.5">
                  <dt className="text-muted">{a.label}</dt>
                  <dd className="figure text-right font-medium">{a.value}</dd>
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
