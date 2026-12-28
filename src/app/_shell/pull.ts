/** How the pull-to-refresh gap follows a finger. Sizes in CSS pixels. */

/** The gap has to be this open when the finger lifts. */
export const PULL_ENOUGH = 56;
const PULL_MOST = 96;

/** Follows the finger at half its distance, and gets stiffer towards the end. */
export function pullGap(finger: number): number {
  if (finger <= 0) return 0;
  const half = finger / 2;
  return half <= PULL_ENOUGH ? half : PULL_ENOUGH + (PULL_MOST - PULL_ENOUGH) * (1 - Math.exp((PULL_ENOUGH - half) / PULL_MOST));
}

/** What the first movement of a finger is: a pull down, or something else to leave alone. */
export function pullStart(dx: number, dy: number): "pull" | "other" | "unsure" {
  if (Math.hypot(dx, dy) < 6) return "unsure";
  return dy > Math.abs(dx) * 1.5 ? "pull" : "other";
}
