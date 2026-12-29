import type { ReactNode } from "react";
import { List } from "./kit";

/** A list that shows its first rows and folds the rest. No client JavaScript. */
export function Folded({ items, shown, label }: { items: readonly ReactNode[]; shown: number; label: string }) {
  // One row over is shown rather than hidden behind a button.
  const cut = items.length <= shown + 1 ? items.length : shown;
  const rest = items.length - cut;
  return (
    <div className="flex flex-col gap-2">
      <List label={label}>{items.slice(0, cut)}</List>
      {rest > 0 && (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center px-1 text-[0.9375rem] font-semibold text-accent">Show {rest} more</summary>
          <List label={`${label}, continued`}>{items.slice(cut)}</List>
        </details>
      )}
    </div>
  );
}
