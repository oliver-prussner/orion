import Link from "next/link";
import { useId, type ReactNode } from "react";

/**
 * The pieces every screen is made of (D-069). Server components, no client
 * JavaScript. Pages use `page`, boxes use `card` (globals.css); rows are at
 * least 44 px tall so they are easy to tap.
 */

/** The screen's name, with where it sits above it and its main action beside it. */
export function PageTitle({ title, back, action, children }: { title: ReactNode; back?: { href: string; label: string }; action?: ReactNode; children?: ReactNode }) {
  return (
    <header>
      {back && (
        <Link href={back.href} className="-ml-1.5 mb-1 inline-flex min-h-8 items-center gap-0.5 text-sm font-semibold text-accent">
          <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 5l-7 7 7 7" />
          </svg>
          {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[1.6875rem] leading-tight font-bold tracking-tight">{title}</h1>
        {action}
      </div>
      {children && <div className="mt-1.5 max-w-prose text-[0.9375rem] text-muted">{children}</div>}
    </header>
  );
}

/** A titled part of a screen. `id` is the heading's, for links and tests. */
export function Section({ title, id, action, children }: { title: string; id?: string; action?: ReactNode; children: ReactNode }) {
  const own = useId();
  const headingId = id ?? own;
  return (
    <section aria-labelledby={headingId} className="min-w-0">
      <div className="mb-2.5 flex items-baseline justify-between gap-3">
        <h2 id={headingId} className="scroll-mt-4 text-lg font-semibold">
          {title}
        </h2>
        {action && <div className="text-sm">{action}</div>}
      </div>
      {children}
    </section>
  );
}

/** A card holding rows with a line between them. */
export function List({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <ul aria-label={label} className="card divide-y divide-border px-4">
      {children}
    </ul>
  );
}

function Chevron() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-[18px] shrink-0 text-border-strong" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 5l7 7-7 7" />
    </svg>
  );
}

/** Two lines on the left, up to two on the right. */
function RowBody({ title, detail, right, rightDetail, tag }: RowText) {
  return (
    <>
      {tag}
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{title}</span>
        {detail && <span className="mt-0.5 block text-[0.84375rem] text-muted">{detail}</span>}
      </span>
      {(right || rightDetail) && (
        <span className="shrink-0 text-right tabular-nums">
          {right && <span className={`block font-semibold ${typeof right === "string" && /\d/.test(right) ? "figure" : ""}`}>{right}</span>}
          {rightDetail && <span className="mt-0.5 block text-[0.84375rem] text-muted">{rightDetail}</span>}
        </span>
      )}
    </>
  );
}

interface RowText {
  title: ReactNode;
  detail?: ReactNode;
  right?: ReactNode;
  rightDetail?: ReactNode;
  tag?: ReactNode;
}

const ROW = "flex min-h-11 items-center gap-3 py-3 text-[0.9375rem] leading-snug";

export function Row(props: RowText) {
  return (
    <li className={ROW}>
      <RowBody {...props} />
    </li>
  );
}

/** A row that opens something. The arrow is left out when the right side holds a figure. */
export function LinkRow({ href, ...text }: RowText & { href: string }) {
  return (
    <li>
      <Link href={href} className={`${ROW} -mx-2 rounded-lg px-2 hover:bg-surface/60`}>
        <RowBody {...text} />
        {!text.right && <Chevron />}
      </Link>
    </li>
  );
}

const TAGS = {
  attention: "bg-attention-surface text-attention-ink",
  info: "bg-surface text-foreground",
  plain: "bg-surface text-muted",
} as const;

/** One word that says what kind of thing a row is. */
export function Tag({ tone = "plain", children }: { tone?: keyof typeof TAGS; children: ReactNode }) {
  return <span className={`mt-px min-w-[3.875rem] shrink-0 self-start rounded px-1.5 py-0.5 text-center text-xs font-semibold ${TAGS[tone]}`}>{children}</span>;
}

/** Nothing here yet: says why, and what to do about it. */
export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="card flex flex-col items-start gap-3 p-4 text-[0.9375rem] text-muted">
      <p>{children}</p>
      {action}
    </div>
  );
}
