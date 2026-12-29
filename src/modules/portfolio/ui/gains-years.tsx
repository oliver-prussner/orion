"use client";

import { useState } from "react";
import { PhoneTable } from "@/lib/ui/phone-table";
import { RollingNumber } from "@/lib/ui/rolling-number";
import { Segments } from "@/lib/ui/segments";
import type { GainsYearView } from "../services/gains-view";

/** One tax year at a time: the net gain, how it was reached and the sales behind it. */
export function GainsYears({ unit, years }: { unit: string; years: readonly GainsYearView[] }) {
  const [picked, setPicked] = useState(years[0]!.id);
  const shown = years.find((y) => y.id === picked) ?? years[0]!;
  return (
    <div className="flex flex-col gap-4">
      <div className="card p-4">
        {years.length > 1 && (
          <div className="mb-4 overflow-x-auto">
            <div style={{ minWidth: `${years.length * 4.5}rem` }}>
              <Segments label="Financial year" options={years} value={shown.id} onChange={setPicked} />
            </div>
          </div>
        )}
        <p className="text-sm text-muted">{shown.heading}</p>
        <p className="mt-1 text-[2.25rem] leading-tight font-semibold tracking-tight">
          <RollingNumber text={shown.net} className="figure" /> <span className="text-base font-medium tracking-normal text-muted">{unit}</span>
        </p>
        {shown.steps.length > 0 && (
          <dl aria-label={`How ${shown.label} adds up`} className="mt-4 divide-y divide-border border-t border-border">
            {shown.steps.map((s) => (
              <div key={s.label} className="flex min-h-11 items-center justify-between gap-3 text-[0.9375rem]">
                <dt className="text-muted">{s.label}</dt>
                <dd className="figure shrink-0">{s.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {shown.carried && <p className="mt-3 text-sm text-muted">{shown.carried} of losses left to use in later years.</p>}
      </div>
      {shown.sales.length === 0 ? (
        <p className="card p-4 text-[0.9375rem] text-muted">No sales in {shown.label}.</p>
      ) : (
        <PhoneTable
          key={shown.id}
          label={`Sales in ${shown.label}`}
          columns={["Sold", "Gain", "Date", "Units", "Cost", "Proceeds"]}
          rows={shown.sales.map((s) => ({
            id: s.id,
            cells: [s.ticker, <span key="g" className={s.loss ? "text-negative" : "text-positive"}>{s.gain}</span>, s.sold, s.units, s.cost, s.proceeds],
            detail: s.detail,
          }))}
        />
      )}
    </div>
  );
}
