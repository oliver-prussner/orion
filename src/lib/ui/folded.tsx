import type { ReactNode } from "react";
import { List } from "./kit";

function Lines({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ul aria-label={label} className="divide-y divide-border border-y border-border">
      {children}
    </ul>
  );
}

/** A list that shows its first rows and folds the rest. No client JavaScript. `inCard` draws plain lines, for a list that already sits in a card. */
export function Folded({ items, shown, label, inCard = false }: { items: readonly ReactNode[]; shown: number; label: string; inCard?: boolean }) {
  // One row over is shown rather than hidden behind a button.
  const cut = items.length <= shown + 1 ? items.length : shown;
  const rest = items.length - cut;
  const Rows = inCard ? Lines : List;
  return (
    <div className="flex w-full flex-col gap-2">
      <Rows label={label}>{items.slice(0, cut)}</Rows>
      {rest > 0 && (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center px-1 text-[0.9375rem] font-semibold text-accent">Show {rest} more</summary>
          <Rows label={`${label}, continued`}>{items.slice(cut)}</Rows>
        </details>
      )}
    </div>
  );
}
