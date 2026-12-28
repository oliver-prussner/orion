"use client";

import dynamic from "next/dynamic";
import { useSyncExternalStore } from "react";

const REDUCED = "(prefers-reduced-motion: reduce)";

// Loaded after the page works, so the animation library never delays the first screen.
const MotionEffects = dynamic(() => import("./motion-effects").then((m) => m.MotionEffects), { ssr: false });

function subscribe(changed: () => void) {
  const query = matchMedia(REDUCED);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
}

/** Orion's movement (D-070). Nothing is loaded when the phone asks for less motion. */
export function Motion() {
  const wanted = useSyncExternalStore(
    subscribe,
    () => !matchMedia(REDUCED).matches,
    () => false,
  );
  return wanted ? <MotionEffects /> : null;
}
