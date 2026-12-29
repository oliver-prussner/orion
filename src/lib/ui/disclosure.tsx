import type { ReactNode } from "react";

/** The arrow on something that opens in place. It turns when the `group` details around it is open. */
export function Turning() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-[18px] shrink-0 text-border-strong transition-transform duration-(--move) ease-(--ease-snap) group-open:rotate-90" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 5l7 7-7 7" />
    </svg>
  );
}

/** A row that opens in place to show more. The arrow turns to say so. No client JavaScript. */
export function Disclosure({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  return (
    <details className="group text-[0.9375rem] leading-snug">
      <summary className="flex min-h-11 cursor-pointer items-center gap-3 py-3">
        {summary}
        <Turning />
      </summary>
      <div className="pb-4">{children}</div>
    </details>
  );
}
