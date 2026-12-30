"use client";

import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Segments } from "@/lib/ui/segments";

const SIDES = ["Answer for it", "Reply against it"] as const;

/**
 * The two sides of one point. On a phone they sit next to each other and slide:
 * swipe, or tap a side. The scroll position is the only state, so a swipe and a
 * tap can never disagree. From tablet width both show at once.
 */
export function DebateSides({ label, bull, bear }: { label: string; bull: ReactNode; bear: ReactNode }) {
  const track = useRef<HTMLDivElement>(null);
  const switcher = useRef<HTMLDivElement>(null);
  const [side, setSide] = useState(0);

  function show(i: number) {
    const el = track.current;
    if (!el) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ left: i * el.clientWidth, behavior: still ? "instant" : "smooth" });
  }

  // The marker above moves with the finger, and the side leaving fades as it goes.
  function follow({ currentTarget: el }: { currentTarget: HTMLDivElement }) {
    const at = Math.min(1, Math.max(0, el.scrollLeft / Math.max(1, el.clientWidth)));
    switcher.current?.style.setProperty("--slide", String(at));
    el.style.setProperty("--slide", String(at));
    setSide(Math.round(at));
  }

  return (
    <div>
      <div ref={switcher} className="slides md:hidden">
        <Segments label={label} options={SIDES.map((name, i) => ({ id: String(i), label: name }))} value={String(side)} onChange={(i) => show(Number(i))} />
      </div>
      <div
        ref={track}
        tabIndex={0}
        role="region"
        aria-label={`${label}, side by side`}
        onScroll={follow}
        className="mt-3 grid snap-x snap-mandatory grid-flow-col auto-cols-[100%] items-start overflow-x-auto overscroll-x-contain [scrollbar-width:none] md:mt-0 md:auto-cols-fr md:gap-6 md:overflow-visible"
      >
        {[bull, bear].map((content, i) => (
          <div key={SIDES[i]} className="flex min-w-0 snap-start flex-col gap-3 leading-relaxed max-md:opacity-(--side)" style={{ "--side": i === 0 ? "calc(1 - var(--slide, 0) * 0.7)" : "calc(0.3 + var(--slide, 0) * 0.7)" } as CSSProperties}>
            <h3 className="hidden text-[0.84375rem] text-muted md:block">{SIDES[i]}</h3>
            {content}
          </div>
        ))}
      </div>
    </div>
  );
}
