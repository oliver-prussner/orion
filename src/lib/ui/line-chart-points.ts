/** Room above and below the line, so its thickness and the dot are not cut off. In percent of the height. */
const ROOM = 6;

/** Where each value sits on the chart, in percent across and down. A flat line runs through the middle. */
export function linePoints(values: readonly number[]): { x: number; y: number }[] {
  const low = Math.min(...values);
  const span = Math.max(...values) - low;
  const last = Math.max(1, values.length - 1);
  return values.map((v, i) => ({ x: (i / last) * 100, y: span === 0 ? 50 : ROOM + (1 - (v - low) / span) * (100 - 2 * ROOM) }));
}

/** The point nearest a finger. `across` runs from 0 (left edge) to 1 (right edge); outside it, the end point. */
export function nearestIndex(across: number, count: number): number {
  return Math.min(count - 1, Math.max(0, Math.round(across * (count - 1))));
}
