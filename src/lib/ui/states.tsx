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

const Block = ({ className }: { className: string }) => <div className={`waiting ${className}`} />;

/** One figure under its label, as Money and the summary cards set it. */
const Figure = () => (
  <div className="flex flex-col gap-2">
    <Block className="h-3 w-20" />
    <Block className="h-4 w-24" />
  </div>
);

/** The pieces screens are made of, each about as tall as the real one. */
const PIECES = {
  /** The one big figure of a screen, with two smaller ones under it. */
  figure: (
    <div className="card flex flex-col gap-5 p-[1.125rem]">
      <div className="flex flex-col gap-3">
        <Block className="h-3.5 w-36" />
        <Block className="h-9 w-48" />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <Figure />
        <Figure />
      </div>
    </div>
  ),
  /** A list with a bar under every row. */
  bars: (
    <div className="card divide-y divide-border px-4">
      {LINES.map((width, i) => (
        <div key={i} className="flex flex-col gap-2.5 py-4">
          <div className="flex justify-between gap-6">
            <Block className={`h-3.5 ${width}`} />
            <Block className="h-3.5 w-14" />
          </div>
          <Block className="h-1.5 w-full" />
          <Block className="h-3 w-2/5" />
        </div>
      ))}
    </div>
  ),
  /** The bar that shows what each holding is of the whole. */
  share: <Block className="h-2.5 w-full" />,
  /** A form: two fields and its button. */
  form: (
    <div className="card flex flex-col gap-4 p-4">
      {["w-20", "w-28"].map((width) => (
        <div key={width} className="flex flex-col gap-2">
          <Block className={`h-3 ${width}`} />
          <Block className="h-11 w-full" />
        </div>
      ))}
      <Block className="h-11 w-full" />
    </div>
  ),
  /** A company with its case and three figures. */
  story: (
    <div className="card flex flex-col gap-3 p-4">
      <Block className="h-5 w-2/5" />
      <Block className="h-3.5 w-full" />
      <Block className="h-3.5 w-4/5" />
      <div className="mt-3 grid grid-cols-3 gap-4">
        <Figure />
        <Figure />
        <Figure />
      </div>
      <Block className="mt-3 h-3.5 w-full" />
      <Block className="h-3.5 w-3/5" />
    </div>
  ),
  heading: <Block className="h-5 w-40" />,
  sentence: <Block className="h-5 w-4/5" />,
  text: (
    <div className="flex flex-col gap-3">
      <Block className="h-3.5 w-full" />
      <Block className="h-3.5 w-11/12" />
      <Block className="h-3.5 w-3/5" />
    </div>
  ),
  /** The way back, the title and its line, on screens whose title waits for the data. */
  title: (
    <div className="flex flex-col gap-3">
      <Block className="h-4 w-24" />
      <Block className="h-8 w-3/4" />
      <Block className="h-3.5 w-full" />
    </div>
  ),
  tabs: (
    <div className="flex gap-5 border-b border-border pt-1 pb-3">
      {["w-10", "w-12", "w-12", "w-14", "w-14"].map((width, i) => (
        <Block key={i} className={`h-4 ${width}`} />
      ))}
    </div>
  ),
  pills: (
    <div className="flex flex-wrap gap-2">
      {["w-28", "w-24", "w-32"].map((width) => (
        <Block key={width} className={`h-11 rounded-full ${width}`} />
      ))}
    </div>
  ),
} satisfies Record<string, ReactNode>;

/** A piece by its name, or a list with a heading and this many rows. */
export type LoadingPart = keyof typeof PIECES | number;

/**
 * A screen while its figures are worked out, in the shape it will have, so
 * nothing jumps when they arrive. Name the pieces in the order they appear.
 * Screen readers hear "Loading" once.
 */
export function LoadingScreen({ parts, className = "mt-6 flex flex-col gap-7" }: { parts: readonly LoadingPart[]; className?: string }) {
  return (
    <div className={className}>
      <p role="status" className="sr-only">
        Loading…
      </p>
      {parts.map((part, i) =>
        typeof part === "number" ? (
          <LoadingRows key={i} rows={part} />
        ) : (
          <div key={i} aria-hidden className="min-w-0">
            {PIECES[part]}
          </div>
        ),
      )}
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
