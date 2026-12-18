/**
 * Parses the peers box on the Valuation screen: one peer per line,
 * "CODE reason" or "EXCHANGE:CODE reason", e.g. "NYSE:KO Same drinks market".
 * The exchange defaults to the company's own. Pure; the screen looks the codes up.
 */
export const PEER_EXCHANGES = ["ASX", "NASDAQ", "NYSE"] as const;
export type PeerExchange = (typeof PEER_EXCHANGES)[number];

export interface PeerLine {
  exchange: PeerExchange;
  code: string;
  reason: string;
}

export class PeerLinesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PeerLinesError";
  }
}

const LINE = /^(?:([A-Za-z]+):)?([A-Za-z0-9.]{1,10})(?:(?:\s*[-–:]\s*|\s+)(.*))?$/;

export function parsePeerLines(text: string, defaultExchange: string): PeerLine[] {
  const fallback = (PEER_EXCHANGES as readonly string[]).includes(defaultExchange) ? (defaultExchange as PeerExchange) : "ASX";
  const peers: PeerLine[] = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (line.length === 0) return;
    const match = LINE.exec(line);
    if (!match) throw new PeerLinesError(`Line ${index + 1}: start with the company code, e.g. "BHP Same commodity".`);
    const exchange = (match[1] ?? fallback).toUpperCase();
    if (!(PEER_EXCHANGES as readonly string[]).includes(exchange)) throw new PeerLinesError(`Line ${index + 1}: exchange ${exchange} is not one of ${PEER_EXCHANGES.join(", ")}.`);
    const reason = (match[3] ?? "").trim();
    if (reason.length === 0) throw new PeerLinesError(`Line ${index + 1}: add why ${match[2]!.toUpperCase()} is a fair comparison after its code.`);
    peers.push({ exchange: exchange as PeerExchange, code: match[2]!.toUpperCase(), reason });
  });
  return peers;
}

/** The text for the box from saved peers, so editing starts from what is stored. */
export function peerLinesText(peers: readonly { exchange: string; code: string; reason: string }[], defaultExchange: string): string {
  return peers.map((p) => `${p.exchange === defaultExchange ? "" : `${p.exchange}:`}${p.code} ${p.reason}`).join("\n");
}
