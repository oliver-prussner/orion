import { plainDate, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import type { FetchLike } from "@/core/sources/check-url";
import { politeFetch, ReportReadError } from "@/core/sources/polite-fetch";
import { csvCells } from "../csv";

/**
 * ASX closes from the lists of shares two iShares funds publish each trading
 * day (D-175): the S&P/ASX 200 and the Small Ordinaries, about 300 companies
 * together. BlackRock Australia's terms allow a copy for one's own research,
 * unchanged and with its notice, and no other use, so the lists are read when
 * asked for and never stored. Prices are rounded to the cent.
 */
export const ISHARES_CREDIT = "© BlackRock Investment Management (Australia) Limited";
const FUNDS = [
  { fund: "IOZ", covers: "S&P/ASX 200", path: "251852/ishares-core-s-p-asx-200-etf" },
  { fund: "ISO", covers: "S&P/ASX Small Ordinaries", path: "251923/ishares-s-p-asx-small-ordinaries-etf" },
] as const;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MAX_BYTES = 2 * 1024 * 1024;
const KEPT_MS = 10 * 60_000;

export interface FundPrice {
  readonly ticker: string;
  readonly name: string;
  readonly price: Decimal;
}
export interface FundList {
  readonly fund: string;
  readonly covers: string;
  /** The fund's own page, to cite. */
  readonly page: string;
  readonly on: PlainDate;
  readonly prices: ReadonlyMap<string, FundPrice>;
}

const changed = (what: string) => new ReportReadError(`iShares' list has changed: ${what}.`);

/** The day and the ASX shares in one fund's file; cash, futures and anything not priced in Australian dollars are left out. */
export function parseHoldings(text: string): { on: PlainDate; prices: Map<string, FundPrice> } {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).map(csvCells);
  const dated = lines.find((c) => /^fund holdings as of$/i.test(c[0]!.trim()));
  const day = /^(\d{1,2})-([a-z]{3})-(\d{4})$/i.exec(dated?.[1]?.trim() ?? "");
  const month = day ? MONTHS.indexOf(day[2]!.toLowerCase()) + 1 : 0;
  if (!day || month === 0) throw changed("no day on it");
  const at = lines.findIndex((c) => c[0]!.trim() === "Ticker");
  const column = (name: string) => {
    const i = at < 0 ? -1 : lines[at]!.findIndex((c) => c.trim() === name);
    if (i < 0) throw changed(`no ${name} column`);
    return i;
  };
  const [ticker, name, price, exchange, currency] = ["Ticker", "Name", "Price", "Exchange", "Currency"].map(column) as [number, number, number, number, number];
  const prices = new Map<string, FundPrice>();
  for (const c of lines.slice(at + 1)) {
    const code = c[ticker]?.trim() ?? "";
    const figure = c[price]?.trim().replaceAll(",", "") ?? "";
    if (!/^[A-Z0-9]{2,6}$/.test(code) || !/^asx\b/i.test(c[exchange]?.trim() ?? "") || c[currency]?.trim() !== "AUD" || !/^\d+(\.\d+)?$/.test(figure)) continue;
    const value = toDecimal(figure);
    if (value.gt(0)) prices.set(code, { ticker: code, name: c[name]!.trim(), price: value });
  }
  if (prices.size === 0) throw changed("no ASX shares on it");
  return { on: plainDate(`${day[3]}-${String(month).padStart(2, "0")}-${day[1]!.padStart(2, "0")}`), prices };
}

const kept = new Map<string, { list: FundList; at: number }>();

/** Both funds' lists; one that can't be read is named in `unread` with the reason. */
export async function readFundLists(options: { fetchImpl?: FetchLike; now?: number } = {}): Promise<{ lists: FundList[]; unread: string[] }> {
  const now = options.now ?? Date.now();
  const lists: FundList[] = [];
  const unread: string[] = [];
  for (const { fund, covers, path } of FUNDS) {
    const known = options.fetchImpl ? undefined : kept.get(fund);
    if (known && now - known.at < KEPT_MS) {
      lists.push(known.list);
      continue;
    }
    const page = `https://www.blackrock.com/au/products/${path}`;
    try {
      const { bytes } = await politeFetch(`${page}/1478358644060.ajax?fileType=csv&fileName=${fund}_holdings&dataType=fund`, { accept: "text/csv,text/plain;q=0.9", maxBytes: MAX_BYTES, noun: "list", ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}) });
      const list = { fund, covers, page, ...parseHoldings(new TextDecoder().decode(bytes)) };
      if (!options.fetchImpl) kept.set(fund, { list, at: now });
      lists.push(list);
    } catch (error) {
      if (!(error instanceof ReportReadError)) throw error;
      unread.push(`${covers} (${fund}): ${error.message}`);
    }
  }
  return { lists, unread };
}
