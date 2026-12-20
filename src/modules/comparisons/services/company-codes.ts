/**
 * Parses what ollie types to pick companies: codes separated by commas, spaces
 * or new lines, each either a bare code (ASX assumed) or EXCHANGE:CODE, e.g.
 * "BHP, RIO, NYSE:FCX".
 */

export interface CompanyCode {
  exchange: string;
  ticker: string;
}

const KNOWN_EXCHANGES = new Set(["ASX", "NYSE", "NASDAQ"]);
const CODE = /^(?:([A-Z]+):)?([A-Z0-9.]{1,10})$/;

export type ParsedCodes = { ok: true; codes: CompanyCode[] } | { ok: false; message: string };

export function parseCompanyCodes(input: string, max: number, min = 2): ParsedCodes {
  const parts = input
    .toUpperCase()
    .split(/[\s,;]+/)
    .filter((p) => p.length > 0);
  const codes: CompanyCode[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const match = CODE.exec(part);
    if (!match) return { ok: false, message: `"${part}" is not a company code. Use codes such as BHP or NYSE:FCX.` };
    const exchange = match[1] ?? "ASX";
    if (!KNOWN_EXCHANGES.has(exchange)) return { ok: false, message: `Unknown exchange ${exchange}. Use ASX, NYSE or NASDAQ.` };
    const key = `${exchange}:${match[2]}`;
    if (seen.has(key)) return { ok: false, message: `${key} is listed twice.` };
    seen.add(key);
    codes.push({ exchange, ticker: match[2]! });
  }
  if (codes.length < min) return { ok: false, message: "Enter at least two companies." };
  if (codes.length > max) return { ok: false, message: `Compare at most ${max} companies at a time.` };
  return { ok: true, codes };
}
