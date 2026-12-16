import { isValidCode, isWatchlistExchange, type WatchlistEntry, type WatchlistExchange } from "./watchlist-entry";

export class PastedListError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PastedListError";
  }
}

export const MAX_PASTED_LINES = 200;

/**
 * Reads a typed or pasted list, one security per line: the code, then optionally
 * the company name, separated by spaces, a tab or a comma. Codes are on
 * `defaultExchange` unless written as EXCHANGE:CODE (e.g. NASDAQ:MSFT). Heading
 * lines whose first word is "Code" are skipped.
 */
export function parsePastedList(text: string, defaultExchange: WatchlistExchange): WatchlistEntry[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== "");
  if (lines.length === 0) throw new PastedListError("Paste at least one code.");
  if (lines.length > MAX_PASTED_LINES) throw new PastedListError(`Paste at most ${MAX_PASTED_LINES} lines at a time.`);

  const entries: WatchlistEntry[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    const match = /^(\S+?)(?:[\s,]+(.*))?$/.exec(line)!;
    const first = match[1]!.replace(/,$/, "");
    if (/^code$/i.test(first)) continue;
    const [exchangePart, codePart] = first.includes(":") ? first.split(":", 2) : [defaultExchange, first];
    const exchange = exchangePart!.toUpperCase();
    const code = codePart!.toUpperCase();
    if (!isWatchlistExchange(exchange)) throw new PastedListError(`"${exchangePart}" is not an exchange Orion knows (use ASX, NASDAQ or NYSE): "${line}".`);
    if (!isValidCode(exchange, code)) throw new PastedListError(`"${codePart}" is not a valid ${exchange} code: "${line}".`);
    const key = `${exchange}:${code}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const name = match[2]?.trim().replace(/^,\s*/, "") || null;
    entries.push({ exchange, code, name, addedOn: null, entryPrice: null, targetPrice: null });
  }
  if (entries.length === 0) throw new PastedListError("No codes found.");
  return entries;
}
