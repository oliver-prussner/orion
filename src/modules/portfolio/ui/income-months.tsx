"use client";

import { useState } from "react";
import type { MonthView } from "../services/income-months";

/** A year of dividends as columns. Tap a month to see who pays, how much and how sure it is. */
export function IncomeMonths({ months }: { months: readonly MonthView[] }) {
  const [picked, setPicked] = useState(() => (months.find((m) => m.payments.length > 0) ?? months[0]!).month);
  const shown = months.find((m) => m.month === picked) ?? months[0]!;
  return (
    <div className="card p-4">
      <div role="group" aria-label="Income calendar" className="flex">
        {months.map((m) => (
          <button
            key={m.month}
            type="button"
            aria-pressed={m.month === shown.month}
            aria-label={`${m.name}: ${m.total}`}
            onClick={() => setPicked(m.month)}
            className={`flex min-w-6 flex-1 flex-col items-center gap-1.5 rounded-md px-0.5 pt-2 pb-1.5 text-xs font-medium transition-colors duration-(--press) ${m.month === shown.month ? "bg-surface text-foreground" : "text-muted"}`}
          >
            <span aria-hidden data-motion="rise" className="flex h-28 w-full max-w-7 flex-col justify-end gap-px">
              {m.estimated > 0 && <span className="rounded-t-xs border border-dashed border-muted" style={{ height: `${m.estimated}%` }} />}
              {m.declared > 0 && <span className={`bg-foreground ${m.estimated > 0 ? "" : "rounded-t-xs"}`} style={{ height: `${m.declared}%` }} />}
              {m.estimated === 0 && m.declared === 0 && <span className="h-px bg-border-strong" />}
            </span>
            {m.letter}
          </button>
        ))}
      </div>
      <p aria-hidden className="mt-2 flex gap-4 text-xs text-muted">
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-xs bg-foreground" /> Declared
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-xs border border-dashed border-muted" /> Estimate from last year
        </span>
      </p>
      <div role="status" className="mt-4 border-t border-border pt-3">
        <p className="flex items-baseline justify-between gap-3 font-semibold">
          {shown.name} <span className="figure">{shown.total}</span>
        </p>
        {shown.payments.length === 0 ? (
          <p className="mt-1 text-sm text-muted">Nothing expected.</p>
        ) : (
          <ul aria-label={`Payments in ${shown.name}`} className="mt-1 divide-y divide-border">
            {shown.payments.map((p) => (
              <li key={p.id} className="py-2.5 text-[0.9375rem]">
                <span className="flex items-baseline justify-between gap-3">
                  <span>
                    <span className="font-semibold">{p.ticker}</span> <span className="text-[0.84375rem] text-muted">{p.when}</span>
                  </span>
                  <span className="figure">{p.cash}</span>
                </span>
                <span className="mt-0.5 block text-[0.84375rem] text-muted">{p.working}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
