"use client";

import { useRef, useState, type ReactNode } from "react";

const SIDES = ["Bull rebuttal", "Bear reply"] as const;

/**
 * The two sides of one point. On a phone they sit next to each other and slide:
 * swipe, or tap a side. The scroll position is the only state, so a swipe and a
 * tap can never disagree. From tablet width both show at once.
 */
export function DebateSides({ label, bull, bear }: { label: string; bull: ReactNode; bear: ReactNode }) {
  const track = useRef<HTMLDivElement>(null);
  const [side, setSide] = useState(0);

  function show(i: number) {
    const el = track.current;
    if (!el) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ left: i * el.clientWidth, behavior: still ? "instant" : "smooth" });
  }

  return (
    <div>
      <div role="group" aria-label={label} className="relative grid grid-cols-2 rounded-lg bg-surface p-0.5 md:hidden">
        <span
          aria-hidden
          className="absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded-md bg-card ring-1 ring-border transition-transform duration-150 ease-[cubic-bezier(.2,0,0,1)]"
          style={{ transform: `translateX(${side * 100}%)` }}
        />
        {SIDES.map((name, i) => (
          <button key={name} type="button" aria-pressed={side === i} onClick={() => show(i)} className={`relative min-h-11 text-[0.9375rem] font-semibold transition-colors duration-150 ${side === i ? "text-foreground" : "text-muted"}`}>
            {name}
          </button>
        ))}
      </div>
      <div
        ref={track}
        tabIndex={0}
        role="region"
        aria-label={`${label}, side by side`}
        onScroll={(e) => setSide(Math.round(e.currentTarget.scrollLeft / Math.max(1, e.currentTarget.clientWidth)))}
        className="mt-3 grid snap-x snap-mandatory grid-flow-col auto-cols-[100%] items-start overflow-x-auto overscroll-x-contain [scrollbar-width:none] md:mt-0 md:auto-cols-fr md:gap-6 md:overflow-visible"
      >
        {[bull, bear].map((content, i) => (
          <div key={SIDES[i]} className="flex min-w-0 snap-start flex-col gap-3 leading-relaxed">
            <h3 className="hidden text-[0.84375rem] text-muted md:block">{SIDES[i]}</h3>
            {content}
          </div>
        ))}
      </div>
    </div>
  );
}
