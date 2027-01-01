import { addDays, type PlainDate } from "@/core/finance";
import { tiingoTicker } from "./adapters/tiingo";
import { ProviderError } from "./errors";
import type { KnownClose } from "./newest-closes";
import type { PriceProvider } from "./types";

/**
 * Newest closes of US companies when Claude asks (D-177). A stored close of
 * the last trading day costs nothing; the rest are asked from Tiingo, whose
 * free plan serves 500 different shares a month and 50 calls an hour. The
 * morning prices need about 200 of those shares, so asking stops short of 500.
 */
export const US_SHARES_A_MONTH = 450;
/** A share that stopped trading longer ago than this has no close worth giving. */
const LOOK_BACK_DAYS = 14;

export interface UsClose {
  readonly security: string;
  readonly close: string;
  readonly currency: "USD";
  readonly on: PlainDate;
  readonly source: string;
  /** A later trading day's close exists but was not found. */
  readonly old?: true;
}

export interface UsCloses {
  readonly closes: readonly UsClose[];
  /** Listings without any close, each with the reason. */
  readonly notFound: readonly { readonly security: string; readonly why: string }[];
}

export async function loadUsCloses(input: {
  readonly securities: readonly string[];
  readonly stored: ReadonlyMap<string, KnownClose>;
  /** The last trading day before today. */
  readonly newest: PlainDate;
  readonly provider: PriceProvider | null;
  /** The shares Tiingo was asked about this month, as it writes them. */
  readonly askedThisMonth: ReadonlySet<string>;
}): Promise<UsCloses> {
  const { stored, newest, provider } = input;
  const asked = new Set(input.askedThisMonth);
  const closes: UsClose[] = [];
  const notFound: { security: string; why: string }[] = [];
  let stopped = provider ? null : "The source for US prices is not set up yet.";
  for (const security of input.securities) {
    const own = stored.get(security);
    const ticker = tiingoTicker(security.slice(security.indexOf(":") + 1));
    let why = stopped;
    if (!(own && own.date >= newest) && provider && !stopped) {
      if (!asked.has(ticker) && asked.size >= US_SHARES_A_MONTH) why = "The month's allowance of different US shares is used up; it starts again next month.";
      else {
        try {
          asked.add(ticker);
          const { data } = await provider.getDailyPrices({ provider: provider.id, symbol: ticker }, { from: addDays(newest, -LOOK_BACK_DAYS), to: newest });
          const last = data.reduce<(typeof data)[number] | null>((a, b) => (a === null || b.date > a.date ? b : a), null);
          if (last && (!own || last.date > own.date)) {
            closes.push({ security, close: last.close.toString(), currency: "USD", on: last.date, source: "Tiingo, end-of-day prices", ...(last.date < newest ? { old: true } : {}) });
            continue;
          }
          why = `No close in the last ${LOOK_BACK_DAYS} days: check the ticker, or whether it still trades.`;
        } catch (error) {
          if (!(error instanceof ProviderError)) throw error;
          why = "Tiingo does not have this ticker.";
          if (error.kind === "rate_limited" || error.kind === "unauthorised") {
            stopped = error.kind === "rate_limited" ? "Tiingo's hourly or daily limit is reached. Try again in an hour." : "Tiingo refused Orion's key.";
            why = stopped;
          } else if (error.kind !== "not_found") why = "Tiingo could not answer just now.";
        }
      }
    }
    if (own) closes.push({ security, close: own.close.toString(), currency: "USD", on: own.date, source: `Orion's stored prices (${own.provider})`, ...(own.date < newest ? { old: true } : {}) });
    else notFound.push({ security, why: why ?? "No price." });
  }
  return { closes, notFound };
}

/** The share in a stored Tiingo request, such as "daily/ABCD/2026-01-01/2026-01-02". */
export const tiingoShareOf = (requestKey: string): string | null => /^(?:daily|monthly)\/([^/]+)\//.exec(requestKey)?.[1] ?? null;
