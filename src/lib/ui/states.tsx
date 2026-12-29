import type { ReactNode } from "react";

/**
 * What a screen shows when it has no figures to show yet: still loading, or
 * something went wrong. For "nothing here yet" use Empty in kit.tsx.
 */

const LINES = ["w-3/5", "w-2/5", "w-1/2", "w-1/3", "w-3/5", "w-2/5"] as const;

/** The shape of a list before its rows arrive, so nothing jumps when they do. */
export function LoadingRows({ rows = 3, heading = true }: { rows?: number; heading?: boolean }) {
  return (
    <div aria-hidden className="min-w-0">
      {heading && <div className="mb-3 h-5 w-32 waiting" />}
      <div className="card divide-y divide-border px-4">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex min-h-16 items-center justify-between gap-6">
            <div className="flex flex-1 flex-col gap-2">
              <div className={`h-3.5 waiting ${LINES[i % LINES.length]}`} />
              <div className={`h-3 waiting ${LINES[(i + 2) % LINES.length]}`} />
            </div>
            <div className="h-3.5 w-14 waiting" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** A loading screen: one or more lists. Screen readers hear "Loading" once. */
export function LoadingScreen({ lists = [3, 4] }: { lists?: readonly number[] }) {
  return (
    <div className="mt-6 flex flex-col gap-7">
      <p role="status" className="sr-only">
        Loading…
      </p>
      {lists.map((rows, i) => (
        <LoadingRows key={i} rows={rows} />
      ))}
    </div>
  );
}

/** Something went wrong: what happened in plain words, and a way on. */
export function Problem({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div role="alert" className="card flex flex-col items-start gap-3 p-5 text-[0.9375rem]">
      <svg aria-hidden viewBox="0 0 24 24" className="size-7 text-negative" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7.5v5.5M12 16.5h.01" />
      </svg>
      <div>
        <h2 className="text-lg font-semibold">{title}</h2>
        <div className="mt-1 text-muted">{children}</div>
      </div>
      {action && <div className="mt-1 flex flex-wrap items-center gap-3">{action}</div>}
    </div>
  );
}
