/** Where a holding's bad case, zero and expected return sit on one shared line, 0 to 100. */
export interface ReturnMarks {
  readonly zero: number;
  /** Left and width of the fall to the bad case; null when it is not known or is no fall. */
  readonly fall: { readonly left: number; readonly width: number } | null;
  /** Left and width of the expected yearly return, to the left of zero when it is negative. */
  readonly expected: { readonly left: number; readonly width: number };
  /** The return a new idea must beat, when one is set. */
  readonly required: number | null;
}

export interface ReturnFigures {
  /** Yearly, as a fraction: 0.12 = 12%. */
  readonly expected: number;
  /** Size of the fall to the bad case: 0.3 = 30% lower. */
  readonly downside: number | null;
}

/** Marks for every row on one scale, so lengths can be compared down the list. Drawing only. */
export function returnMarks(rows: readonly ReturnFigures[], required: number | null): ReturnMarks[] {
  const low = Math.min(0, ...rows.map((r) => Math.min(r.expected, -(r.downside ?? 0))));
  const high = Math.max(0, required ?? 0, ...rows.map((r) => r.expected));
  const span = high - low || 1;
  const at = (v: number) => ((v - low) / span) * 100;
  const zero = at(0);
  return rows.map((r) => ({
    zero,
    fall: r.downside !== null && r.downside > 0 ? { left: at(-r.downside), width: zero - at(-r.downside) } : null,
    expected: { left: Math.min(at(r.expected), zero), width: Math.abs(at(r.expected) - zero) },
    required: required === null ? null : at(required),
  }));
}
