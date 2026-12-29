"use client";

import "lenis/dist/lenis.css";
import type Lenis from "lenis";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

const TARGETS = "main [data-motion], main section[aria-labelledby]";

const HARD_STOP = "cubic-bezier(0.22, 1, 0.36, 1)";
const DRAWN = { duration: 450, easing: HARD_STOP } as const;

/** What each kind of element does when it comes into view. Transforms and opacity only, so the page never shifts. */
function play(el: HTMLElement) {
  switch (el.dataset.motion) {
    // A bar draws itself from the left.
    case "grow":
      return el.animate({ transform: ["scaleX(0)", "none"], transformOrigin: ["left center", "left center"] }, DRAWN);
    // The same, from the right: a fall drawn leftwards from zero.
    case "grow-left":
      return el.animate({ transform: ["scaleX(0)", "none"], transformOrigin: ["right center", "right center"] }, DRAWN);
    // A column stands up from its foot.
    case "rise":
      return el.animate({ transform: ["scaleY(0)", "none"], transformOrigin: ["center bottom", "center bottom"] }, DRAWN);
    default:
      return el.animate({ transform: ["translateY(8px)", "none"], opacity: [0.5, 1] }, { duration: 160, easing: HARD_STOP });
  }
}

/**
 * Plays each element once, as it comes into view. Nothing is hidden beforehand:
 * if this never runs, the page is complete. Figures never count up, because a
 * figure on its way to the right one is a wrong figure.
 */
function useReveal(pathname: string) {
  useEffect(() => {
    const main = document.querySelector("main");
    if (!main) return;
    const watched = new WeakSet<Element>();
    const looked = new WeakSet<Element>();
    const view = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        const first = !looked.has(target);
        looked.add(target);
        if (!isIntersecting) continue;
        view.unobserve(target);
        // A section already on screen stays still: moving what is being read is a distraction.
        if (target instanceof HTMLElement && (target.dataset.motion || !first)) play(target);
      }
    });
    const watch = () => {
      for (const el of main.querySelectorAll(TARGETS)) {
        if (watched.has(el)) continue;
        watched.add(el);
        view.observe(el);
      }
    };
    // Parts of a page arrive after it opens.
    const content = new MutationObserver(watch);
    content.observe(main, { childList: true, subtree: true });
    watch();
    return () => {
      content.disconnect();
      view.disconnect();
    };
  }, [pathname]);
}

/** Smooth wheel scrolling with a mouse. Phones keep their own scrolling, which is already smooth. */
function useSmoothWheel(pathname: string) {
  const lenis = useRef<Lenis | null>(null);
  useEffect(() => {
    if (!matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    let left = false;
    void import("lenis").then(({ default: Smooth }) => {
      // allowNestedScroll: tables and lists that scroll inside the page keep doing so.
      if (!left) lenis.current = new Smooth({ autoRaf: true, allowNestedScroll: true, lerp: 0.18 });
    });
    return () => {
      left = true;
      lenis.current?.destroy();
      lenis.current = null;
    };
  }, []);
  // A new page starts at its top: drop what is left of the last scroll.
  useEffect(() => {
    lenis.current?.stop();
    lenis.current?.start();
  }, [pathname]);
}

export function MotionEffects() {
  const pathname = usePathname();
  useReveal(pathname);
  useSmoothWheel(pathname);
  return null;
}
