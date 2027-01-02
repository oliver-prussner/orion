import Link from "next/link";
import { useId, ViewTransition, type ReactNode } from "react";
import { Glide, tabGlide, titleGlide } from "./glide";

/**
 * The pieces every screen is made of (D-069). Server components, no client
 * JavaScript. Pages use `page`, boxes use `card` (globals.css); rows are at
 * least 44 px tall so they are easy to tap.
 */

/** The screen's name, with where it sits above it and its main action beside it. */
export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="tap -ml-1.5 mb-1 inline-flex min-h-8 items-center gap-0.5 text-sm font-semibold text-accent">
      <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <path d="M15 5l-7 7 7 7" />
      </svg>
      {label}
    </Link>
  );
}

export function PageTitle({ title, back, action, children }: { title: ReactNode; back?: { href: string; label: string }; action?: ReactNode; children?: ReactNode }) {
  return (
    <header>
      {back && <BackLink {...back} />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[1.6875rem] leading-tight font-bold tracking-tight">{typeof title === "string" ? <Glide name={titleGlide(title)}>{title}</Glide> : title}</h1>
        {action}
      </div>
      {children && <div className="mt-1.5 max-w-prose text-[0.9375rem] text-muted">{children}</div>}
    </header>
  );
}

/**
 * A screen's sections: one under the other on a phone, two columns on a computer.
 * Each column stacks on its own, so a short section never leaves a hole beside a long one.
 */
export function Halves({ flush = false, children: [first, second] }: { /** Already spaced by what holds it. */ flush?: boolean; children: [ReactNode, ReactNode] }) {
  return (
    <div className={`${flush ? "" : "mt-6"} grid grid-cols-1 items-start gap-7 lg:grid-cols-2`}>
      <div className="flex min-w-0 flex-col gap-7">{first}</div>
      <div className="flex min-w-0 flex-col gap-7">{second}</div>
    </div>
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
        {action && <div className="shrink-0 text-sm">{action}</div>}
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

/** Two lines on the left, up to two on the right, or underneath when large text leaves the left too narrow to read. */
function RowBody({ title, detail, right, rightDetail, tag }: RowText) {
  return (
    <>
      {tag}
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="min-w-0 flex-1 basis-24">
          <span className="block font-semibold">{title}</span>
          {detail && <span className="mt-0.5 block text-[0.84375rem] text-muted">{detail}</span>}
        </span>
        {(right || rightDetail) && (
          <span className="ml-auto max-w-full text-right tabular-nums">
            {right && <span className={`block font-semibold ${typeof right === "string" && /\d/.test(right) ? "figure" : ""}`}>{right}</span>}
            {rightDetail && <span className="mt-0.5 block text-[0.84375rem] text-muted">{rightDetail}</span>}
          </span>
        )}
      </span>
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
export function LinkRow({
  href,
  below,
  opens,
  ...text
}: RowText & {
  href: string;
  /** Something to press or read under the row, outside its link. */
  below?: ReactNode;
  /** The row's title is the title of the screen it opens, so it slides there. Only for a title that is on this screen once. */
  opens?: boolean;
}) {
  return (
    <li>
      <Link href={href} className={`${ROW} -mx-2 rounded-lg px-2 hover:bg-surface/60`}>
        <RowBody {...text} title={opens && typeof text.title === "string" ? <Glide name={titleGlide(text.title)}>{text.title}</Glide> : text.title} />
        {!text.right && <Chevron />}
      </Link>
      {below}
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

export interface HeroFigure {
  readonly label: string;
  /** The figure, or words when it is not known. */
  readonly text: string;
  readonly detail?: string | null;
  readonly tone?: "up" | "down" | "unknown";
}

const HERO_TONES = { up: "font-semibold text-positive", down: "font-semibold text-negative", unknown: "font-sans text-muted" } as const;

/** The one big number on a screen, with up to two figures under it. */
export function HeroValue({ label, value, unit, figures, note }: { label: string; value: string; unit: string; figures: readonly HeroFigure[]; note?: string | null }) {
  return (
    <div className="mt-4 border-t border-border pt-4 first:mt-0 first:border-0 first:pt-0">
      <p className="text-sm text-muted">{label}</p>
      <p className="figure-lg mt-1 text-[min(2.375rem,11vw)] leading-tight font-semibold">
        {value} <span className="unit">{unit}</span>
      </p>
      {/* The figures share a line even when one label takes two. */}
      <dl className="mt-4 -mb-2 grid grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] gap-x-4 tabular-nums">
        {figures.map((f) => (
          <div key={f.label} className="row-span-2 mb-2 grid grid-rows-subgrid">
            <dt className="text-sm text-muted">{f.label}</dt>
            <dd className={`mt-0.5 ${f.tone === "unknown" ? "" : "figure"} ${f.tone ? HERO_TONES[f.tone] : "font-semibold"}`}>
              <span className={f.tone === "unknown" ? "" : "whitespace-nowrap"}>{f.text}</span>
              {f.detail && <span className="block font-sans text-sm font-medium">{f.detail}</span>}
            </dd>
          </div>
        ))}
      </dl>
      {note && <p className="mt-3 text-sm text-muted">{note}</p>}
    </div>
  );
}

export interface TabLink {
  readonly href: string;
  readonly label: string;
  readonly current: boolean;
}

/** The parts of a big screen, one shown at a time. Plain links, so each part has its own address. */
export function TabBar({ label, tabs }: { label: string; tabs: readonly TabLink[] }) {
  return (
    <nav aria-label={label} className="-mx-4 overflow-x-auto border-b border-border px-4 md:mx-0 md:px-0">
      <ul className="flex min-w-max gap-5">
        {tabs.map((t) => (
          <li key={t.href}>
            <Link
              href={t.href}
              scroll={false}
              aria-current={t.current ? "page" : undefined}
              className={`relative inline-flex min-h-11 items-center text-[0.9375rem] ${t.current ? "font-semibold text-foreground" : "text-muted hover:text-foreground"}`}
            >
              {t.label}
              {t.current && (
                <ViewTransition name={tabGlide(label)} share="glide" default="none">
                  <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-accent" />
                </ViewTransition>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Positions along a price scale, 0 to 100 (see priceScale in core/finance). */
export interface ScaleMarks {
  readonly low: number;
  readonly high: number;
  readonly price: number;
  readonly buyBelow: number | null;
}

/**
 * Where today's price sits between the bad and good cases. Decorative: the same
 * facts are always written next to it. Green runs up to the buy price.
 */
export function PriceScale({ marks, small = false }: { marks: ScaleMarks; small?: boolean }) {
  const { low, high, price, buyBelow } = marks;
  return (
    <div aria-hidden className={`relative rounded-full bg-surface ${small ? "h-1.5" : "h-2.5"}`}>
      <span className="absolute inset-y-0 rounded-full bg-accent/25" style={{ left: `${low}%`, width: `${high - low}%` }} />
      {buyBelow !== null && buyBelow > low && <span data-motion="grow" className="absolute inset-y-0 rounded-full bg-positive/70" style={{ left: `${low}%`, width: `${buyBelow - low}%` }} />}
      <span className={`absolute rounded-full bg-foreground ring-2 ring-card ${small ? "-inset-y-1 w-1 -ml-0.5" : "-inset-y-1.5 w-1.5 -ml-[3px]"}`} style={{ left: `${price}%` }} />
    </div>
  );
}

/** A form or a long list that stays folded until it is wanted. No client JavaScript. */
export function Fold({ summary, children, id, open }: { summary: string; children: ReactNode; id?: string; open?: boolean }) {
  return (
    <details id={id} open={open} className="card px-4 text-[0.9375rem]">
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-accent">{summary}</summary>
      <div className="pt-1 pb-4">{children}</div>
    </details>
  );
}

/** Small print about how figures are worked out: one line until it is wanted. */
export function SmallPrint({ summary = "How this is worked out", children }: { summary?: string; children: ReactNode }) {
  return (
    <details className="text-sm text-muted">
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-accent">{summary}</summary>
      <div className="max-w-prose pb-2">{children}</div>
    </details>
  );
}

/** The arrow of a summary: down while folded, up while open. The summary's `details` carries `group/topic`. */
export function Unfolds() {
  return (
    <span className="shrink-0 rotate-90 transition-transform duration-(--move) ease-(--ease-snap) group-open/topic:-rotate-90">
      <Chevron />
    </span>
  );
}

/** A card of topics under one heading: each says its answer in a line and opens to the detail. */
export function Topics({ children }: { children: ReactNode }) {
  return <div className="card divide-y divide-border px-4">{children}</div>;
}

/**
 * One topic in `Topics`. `answer` is what most visits need; `waits` marks an
 * answer that wants ollie. An address ending in `#id` opens it where
 * the screen has `OpenTopic` (`OpenPart` on the company screen). No client JavaScript of its own.
 */
export function Topic({ id, title, answer, waits = false, children }: { id: string; title: string; answer: ReactNode; waits?: boolean; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="min-w-0">
      <details className="group/topic">
        <summary className="flex min-h-11 items-center gap-3 py-3 text-[0.9375rem] leading-snug">
          <span className="min-w-0 flex-1">
            <h3 id={id} className="scroll-mt-4 font-semibold">
              {title}
            </h3>
            <span className={`mt-0.5 block text-[0.84375rem] ${waits ? "text-attention" : "text-muted"}`}>{answer}</span>
          </span>
          <Unfolds />
        </summary>
        <div className="flex flex-col gap-3 pb-4">{children}</div>
      </details>
    </section>
  );
}
