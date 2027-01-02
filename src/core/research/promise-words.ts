import type { Credibility } from "@/core/finance";

/** Below this many results, a record says little about a management (D-192). */
const ENOUGH = 3;

/** "Kept 3 of the 4 forecasts and promises checked, and nearly kept 1", or null when none has a result yet. */
export function keptText(c: Pick<Credibility, "resolved" | "delivered" | "partly"> | undefined): string | null {
  if (!c || c.resolved === 0) return null;
  const few = c.resolved < ENOUGH ? ". Too few to judge by" : "";
  if (c.resolved === 1) return `${c.delivered === 1 ? "Kept" : c.partly === 1 ? "Nearly kept" : "Missed"} the one forecast or promise checked${few}`;
  return `Kept ${c.delivered === c.resolved ? "all" : `${c.delivered} of the`} ${c.resolved} forecasts and promises checked${c.partly > 0 ? `, and nearly kept ${c.partly}` : ""}${few}`;
}
