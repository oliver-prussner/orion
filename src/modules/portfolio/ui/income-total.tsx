"use client";

import { useState } from "react";
import { RollingNumber } from "@/lib/ui/rolling-number";
import { Segments } from "@/lib/ui/segments";

export interface IncomePeriod {
  readonly id: string;
  readonly label: string;
  readonly heading: string;
  readonly cash: string;
  readonly franking: string;
  readonly grossedUp: string;
  readonly note: string;
}

/** What dividends bring in, for the year ahead or the year gone. The digits roll when the year is switched. */
export function IncomeTotal({ unit, periods }: { unit: string; periods: readonly IncomePeriod[] }) {
  const [picked, setPicked] = useState(periods[0]!.id);
  const shown = periods.find((p) => p.id === picked) ?? periods[0]!;
  return (
    <div className="card p-4">
      <Segments label="Which year" options={periods} value={shown.id} onChange={setPicked} />
      <p className="mt-4 text-sm text-muted">{shown.heading}</p>
      <p className="mt-1 text-[2.25rem] leading-tight font-semibold tracking-tight">
        <RollingNumber text={shown.cash} className="figure" /> <span className="text-base font-medium tracking-normal text-muted">{unit}</span>
      </p>
      <dl className="mt-3 grid grid-cols-2 gap-4">
        {[
          { label: "Franking credits", text: shown.franking },
          { label: "Cash plus credits", text: shown.grossedUp },
        ].map((f) => (
          <div key={f.label}>
            <dt className="text-sm text-muted">{f.label}</dt>
            <dd className="mt-0.5 text-lg font-medium">
              <RollingNumber text={f.text} className="figure" />
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-sm text-muted">{shown.note}</p>
    </div>
  );
}
