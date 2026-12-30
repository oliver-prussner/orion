/** Cutting exact quotes out of a filing's text. Pure. */

const QUOTE_LENGTH = 340;

/** The words around a match, cut between words. */
export function aroundMatch(line: string, at: number): string {
  if (line.length <= QUOTE_LENGTH) return line;
  let from = Math.max(0, Math.min(at - 120, line.length - QUOTE_LENGTH));
  if (from > 0) from = line.indexOf(" ", from) + 1;
  let to = Math.min(line.length, from + QUOTE_LENGTH);
  if (to < line.length) to = line.lastIndexOf(" ", to);
  return `${from > 0 ? "…" : ""}${line.slice(from, to)}${to < line.length ? "…" : ""}`;
}

/** Cut after a full stop, but not after "Inc." or "No.". */
export function sentences(line: string): string[] {
  return line.split(/(?<=[.;])(?<!\b(?:Adj|Inc|Corp|Co|Ltd|No|Nos|vs?|al|Mr|Ms|Dr|U\.S|L\.P|N\.V|S\.A)\.)\s+(?=[A-Z“"(])/);
}
