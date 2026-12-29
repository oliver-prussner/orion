"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { PULL_ENOUGH, pullGap, pullStart } from "./pull";

type Phase = "rest" | "pulling" | "ready" | "checking" | "done" | "offline";

const WORDS: Record<Phase, string> = {
  rest: "",
  pulling: "Pull to refresh",
  ready: "Let go to refresh",
  checking: "Refreshing",
  done: "Up to date",
  offline: "No signal",
};

/** Long enough to read two words. */
const READ_MS = 700;

/** Touches that already mean something else: charts to drag along, and typing. */
const LEAVE = "[role=slider], input, textarea, select, dialog";

/**
 * Pull down at the top of a screen to read it again: prices, news and the
 * CommSec emails that have arrived since it opened. Only when Orion is opened
 * from the Home Screen, where the phone offers no refresh of its own.
 */
export function PullToRefresh() {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("rest");
  const [reading, startReading] = useTransition();
  const line = useRef<HTMLSpanElement>(null);
  const busy = useRef(false);

  // Follows the finger directly: a render for every pixel would lag behind it.
  const open = (gap: number, slide: boolean) => {
    const main = document.getElementById("main");
    if (!main) return;
    main.style.transition = slide ? "transform var(--move) var(--ease-snap)" : "none";
    main.style.transform = gap > 0 ? `translateY(${gap}px)` : "";
    if (line.current) line.current.style.transform = `scaleX(${Math.min(1, gap / PULL_ENOUGH)})`;
  };

  useEffect(() => {
    if (!matchMedia("(display-mode: standalone)").matches) return;
    let from: { x: number; y: number } | null = null;
    let pulling = false;
    let gap = 0;

    const move = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!from || !t || e.touches.length > 1) return end();
      const dx = t.clientX - from.x;
      const dy = t.clientY - from.y;
      if (!pulling) {
        const kind = pullStart(dx, dy);
        if (kind === "other") return stop();
        // The browser settles whether this is a scroll on the first movement, so claim it even while unsure.
        if (dy > Math.abs(dx) && e.cancelable) e.preventDefault();
        if (kind === "unsure") return;
        pulling = true;
      }
      if (e.cancelable) e.preventDefault();
      gap = pullGap(dy);
      open(gap, false);
      setPhase(gap >= PULL_ENOUGH ? "ready" : "pulling");
    };
    const stop = () => {
      from = null;
      pulling = false;
      document.removeEventListener("touchmove", move);
      document.removeEventListener("touchend", end);
      document.removeEventListener("touchcancel", cancel);
    };
    const cancel = () => {
      if (pulling) {
        open(0, true);
        setPhase("rest");
      }
      stop();
    };
    const end = () => {
      if (!pulling || gap < PULL_ENOUGH) return cancel();
      stop();
      busy.current = true;
      open(PULL_ENOUGH, true);
      if (!navigator.onLine) return setPhase("offline");
      setPhase("checking");
      startReading(() => router.refresh());
    };
    const start = (e: TouchEvent) => {
      const t = e.touches[0];
      if (busy.current || !t || e.touches.length > 1 || scrollY > 0) return;
      if (!(e.target instanceof Element) || !e.target.closest("#main") || e.target.closest(LEAVE)) return;
      from = { x: t.clientX, y: t.clientY };
      gap = 0;
      // Only while a finger is down at the top, so ordinary scrolling never waits for this.
      document.addEventListener("touchmove", move, { passive: false });
      document.addEventListener("touchend", end);
      document.addEventListener("touchcancel", cancel);
    };

    document.documentElement.style.overscrollBehaviorY = "none";
    document.addEventListener("touchstart", start, { passive: true });
    return () => {
      stop();
      open(0, false);
      document.documentElement.style.overscrollBehaviorY = "";
      document.removeEventListener("touchstart", start);
    };
  }, [router]);

  // The new figures are on screen: say so, then close the gap.
  useEffect(() => {
    if (reading || (phase !== "checking" && phase !== "done" && phase !== "offline")) return;
    const timer = setTimeout(
      () => {
        if (phase === "checking") return setPhase("done");
        open(0, true);
        busy.current = false;
        setPhase("rest");
      },
      phase === "checking" ? 0 : READ_MS,
    );
    return () => clearTimeout(timer);
  }, [phase, reading]);

  const settled = phase === "done" || phase === "offline";
  return (
    <div
      hidden={phase === "rest"}
      role={phase === "rest" ? undefined : "status"}
      className="pointer-events-none fixed inset-x-0 top-[env(safe-area-inset-top)] z-10 flex h-14 flex-col items-center justify-center gap-2 text-sm font-medium text-muted"
    >
      <span className={settled ? "text-foreground" : undefined}>{WORDS[phase]}</span>
      <span className="h-0.5 w-24 overflow-hidden rounded-full bg-border">
        <span ref={line} className={`block size-full origin-left ${phase === "checking" ? "motion-safe:animate-pulse" : ""} ${phase === "done" ? "bg-positive" : "bg-foreground"}`} />
      </span>
    </div>
  );
}
