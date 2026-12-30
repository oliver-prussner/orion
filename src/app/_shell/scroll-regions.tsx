"use client";

import { useEffect } from "react";

/** Boxes that scroll sideways inside a page: wrapped tables, and on phones every table (globals.css). */
const CANDIDATES = "main .overflow-x-auto, main table";
const MARK = "data-scroll-region";

/** Name for a wrapper: what its table is called. */
function nameOf(box: Element): string {
  const table = box.querySelector("table");
  return table?.getAttribute("aria-label")?.trim() || table?.caption?.textContent?.trim() || "Table";
}

/** Makes each box that has more to show sideways a keyboard stop, and undoes it when everything fits. */
export function markScrollRegions(root: ParentNode = document): void {
  for (const box of root.querySelectorAll<HTMLElement>(CANDIDATES)) {
    // Handles its own keyboard stop.
    if (box.closest(".phone-table")) continue;
    // A row of links or buttons, such as a tab bar, scrolls as the keyboard moves along it.
    if (!box.matches("table") && !box.querySelector("table") && box.querySelector("a[href], button")) continue;
    const overflow = getComputedStyle(box).overflowX;
    const scrolls = (overflow === "auto" || overflow === "scroll") && box.scrollWidth > box.clientWidth + 1;
    if (scrolls && !box.hasAttribute("tabindex")) {
      box.setAttribute(MARK, "");
      box.tabIndex = 0;
      if (box.tagName === "DIV" && !box.hasAttribute("role")) {
        box.setAttribute("role", "group");
        box.setAttribute("aria-label", `${nameOf(box)}, scrolls sideways`);
      }
    } else if (!scrolls && box.hasAttribute(MARK)) {
      for (const a of box.tagName === "DIV" ? [MARK, "tabindex", "role", "aria-label"] : [MARK, "tabindex"]) box.removeAttribute(a);
    }
  }
}

/**
 * Lets keyboard users scroll wide tables with the arrow keys (WCAG 2.1.1).
 * Which tables overflow depends on the screen and the figures, so it is
 * worked out in the browser, in one place, instead of on every table.
 */
export function ScrollRegions() {
  useEffect(() => {
    const main = document.querySelector("main");
    if (!main) return;
    // On the next frame, so a table is a keyboard stop as soon as it shows; then at most every 100 ms.
    let frame = 0;
    let rest: ReturnType<typeof setTimeout> | undefined;
    let again = false;
    const schedule = () => {
      if (frame || rest) {
        again = true;
        return;
      }
      frame = requestAnimationFrame(() => {
        frame = 0;
        again = false;
        run();
        rest = setTimeout(() => {
          rest = undefined;
          if (again) schedule();
        }, 100);
      });
    };
    // Fires when a box changes size, for example when a closed section opens.
    const sizes = new ResizeObserver(schedule);
    const run = () => {
      for (const box of main.querySelectorAll(CANDIDATES)) sizes.observe(box);
      markScrollRegions();
    };
    const content = new MutationObserver(schedule);
    content.observe(main, { childList: true, subtree: true, characterData: true });
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(rest);
      sizes.disconnect();
      content.disconnect();
    };
  }, []);
  return null;
}
