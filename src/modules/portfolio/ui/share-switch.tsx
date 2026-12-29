"use client";

import { useState } from "react";
import { Segments } from "@/lib/ui/segments";
import { ShareBar } from "@/lib/ui/share-bar";

export interface ShareRow {
  readonly key: string;
  /** A quieter second name, such as the company behind a code. */
  readonly name?: string;
  /** Share of the total, 0 to 100. Drawing only: the written figure is `percent`. */
  readonly share: number;
  readonly percent: string;
  readonly value: string;
}

export interface ShareView {
  readonly id: string;
  readonly label: string;
  /** What the list is called for a screen reader, e.g. "By sector". */
  readonly caption: string;
  readonly rows: readonly ShareRow[];
}

/**
 * One list of shares at a time, with a switch above it. Rows are keyed by their
 * place, so each bar slides from its old length to its new one.
 */
export function ShareSwitch({ label, views }: { label: string; views: readonly ShareView[] }) {
  const [shown, setShown] = useState(views[0]!.id);
  const view = views.find((v) => v.id === shown) ?? views[0]!;
  return (
    <div className="card flex flex-col gap-4 p-4">
      {/* Five choices only fit a phone in smaller type. */}
      <div className="max-sm:[&_button]:text-[0.8125rem]!">
        <Segments label={label} options={views} value={view.id} onChange={setShown} />
      </div>
      <ul aria-label={view.caption} className="flex flex-col gap-4">
        {view.rows.map((r, i) => (
          <li key={i}>
            <ShareBar
              label={
                <>
                  <span className="font-semibold">{r.key}</span> {r.name && <span className="text-muted">{r.name}</span>}
                </>
              }
              value={
                <>
                  <span className="text-[0.84375rem] text-muted">{r.value}</span> <span className="ml-2 inline-block min-w-13 text-right font-medium">{r.percent}</span>
                </>
              }
              share={r.share}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
