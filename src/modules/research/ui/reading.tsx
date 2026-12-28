import type { ReactNode } from "react";
import { shortDate } from "@/lib/ui/dates";

/** Pieces shared by the long reads: the report, the case against and the debate. */

/** Shown while the page is being read from the database, in the shape of what is coming. */
export function ReadingSkeleton() {
  return (
    <div role="status" aria-label="Loading" className="flex flex-col gap-3">
      <span className="waiting h-4 w-24 rounded bg-surface" />
      <span className="waiting h-8 w-3/4 rounded bg-surface" />
      <span className="waiting mt-2 h-20 w-full rounded-lg bg-surface" />
      <span className="waiting mt-4 h-4 w-full rounded bg-surface" />
      <span className="waiting h-4 w-11/12 rounded bg-surface" />
      <span className="waiting h-4 w-4/5 rounded bg-surface" />
    </div>
  );
}

export interface Fact {
  readonly label: string;
  readonly value: ReactNode;
}

/** Up to four short facts about the page, two across on a phone. */
export function Facts({ items }: { items: readonly Fact[] }) {
  return (
    <dl className="card grid grid-cols-2 gap-px overflow-hidden bg-border md:grid-cols-4">
      {items.map((f) => (
        <div key={f.label} className="bg-card px-4 py-3">
          <dt className="text-[0.84375rem] text-muted">{f.label}</dt>
          <dd className="figure mt-0.5 font-semibold tabular-nums">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The parts of a long page, in a row that scrolls sideways on a phone. */
export function Jumps({ links }: { links: readonly { id: string; label: string }[] }) {
  return (
    <nav aria-label="On this page" className="-mx-[1.125rem] overflow-x-auto px-[1.125rem] md:mx-0 md:px-0">
      <ul className="flex min-w-max gap-2 md:min-w-0 md:flex-wrap">
        {links.map((l) => (
          <li key={l.id}>
            <a href={`#${l.id}`} className="inline-flex min-h-11 items-center rounded-lg bg-surface px-3.5 text-[0.9375rem] font-medium hover:bg-border md:min-h-9">
              {l.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** At the top of a page: something further down needs ollie. */
export function WaitingLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <a href={`#${to}`} className="card flex flex-col items-start gap-1.5 px-4 py-3 text-[0.9375rem] md:flex-row md:items-center md:gap-3">
      <span className="shrink-0 rounded bg-attention-surface px-2 py-0.5 text-[0.8125rem] font-semibold text-attention">Waiting for you</span>
      <span>{children}</span>
    </a>
  );
}

/** Something on this page needs ollie. The one place the waiting colour is used. */
export function WaitingCard({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="card flex scroll-mt-4 flex-col items-start gap-3 p-4">
      <span className="rounded bg-attention-surface px-2 py-0.5 text-[0.8125rem] font-semibold text-attention">Waiting for you</span>
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** "28 Dec 2026": a date in a document always carries its year. */
export const fullDate = (date: string) => `${shortDate(date)} ${date.slice(0, 4)}`;

/** A thin bar in parts, each a share of the whole. Decorative: the same figures are written beside it. */
export function PartsBar({ parts }: { parts: readonly { share: number; tone: "good" | "bad" | "plain" }[] }) {
  const fill = { good: "bg-positive", bad: "bg-negative", plain: "bg-border-strong" };
  return (
    <div aria-hidden className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full bg-surface">
      {parts.map((p, i) => p.share > 0 && <span key={i} className={fill[p.tone]} style={{ width: `${Math.min(1, p.share) * 100}%` }} />)}
    </div>
  );
}
