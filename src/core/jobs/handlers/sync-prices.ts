import { addDays, dateParts, daysBetween, isBefore, plainDate, type Decimal, type PlainDate } from "@/core/finance";
import type { PricesRepository, PriceSyncTarget } from "@/core/db/repositories/prices";
import { lastTradingDayBefore, ProviderError, type PriceBar, type PriceProvider } from "@/core/marketdata";
import { isFollowedExchange, PRICED_ABROAD } from "@/core/marketdata/exchanges";
import { MARKET_FUNDS } from "@/core/portfolio";
import { PermanentJobError, type JobHandler } from "../runner";

export const SYNC_PRICES_JOB = "sync-prices";

/** EODHD's free plan allows 20 calls a day; keep 1 for Saturday's ASX symbol list and 1 for a hand-run check. */
export const PRICE_CALLS_PER_RUN = 18;
/** Tiingo's free plan allows 50 calls an hour and 1,000 a day (D-151). */
export const US_PRICE_CALLS_PER_RUN = 45;
/** On Sundays the corporate actions job needs most of the day's calls, so prices left over from Saturday get only a few. */
export const PRICE_CALLS_ON_SUNDAY = 5;
/** History fetched for a security with no stored prices (the free plan's limit). */
export const PRICE_HISTORY_DAYS = 365;
/** Days re-read before the latest stored close, so provider corrections are picked up. */
export const PRICE_OVERLAP_DAYS = 5;

/** EODHD exchange suffix per Orion exchange code. */
const EODHD_SUFFIX: Record<string, string> = { ASX: "AU", NASDAQ: "US", NYSE: "US", LSE: "LSE", TSX: "TO", TSXV: "V", XETRA: "XETRA", STO: "ST", HEL: "HE" };

/**
 * Calls kept each day for companies abroad that Claude passed over (D-167): those on hold come first, each at most
 * every two weeks, so a fall to the price worth another look is noticed. With 25 on hold (30 Dec 2026) that keeps up. At most a quarter of a short day's calls.
 */
export const ABROAD_LOOK_CALLS = 2;
const ABROAD_LOOK_EVERY_DAYS = 14;
/** One call a day is kept for ASX companies on hold (D-175), each at most every two weeks: most are too small for iShares' lists. Not on a short day. */
const ASX_ON_HOLD_CALLS = 1;
/**
 * US companies on hold are read with the US source's spare calls, each about twice a week (D-170). Those set aside are not: the
 * free plan serves 500 different shares a month.
 */
const US_LOOK_EVERY_DAYS = 3;
/** A first close abroad further than this many times from the price someone looked up is another company or another unit. */
const MISMATCH_TIMES = 3;
const REFERENCE_WITHIN_DAYS = 10;

/** The provider symbol for a security, or null when Orion does not know it. */
export function eodhdSymbol(target: Pick<PriceSyncTarget, "symbol" | "ticker" | "exchangeCode">): string | null {
  if (target.symbol) return target.symbol;
  const suffix = EODHD_SUFFIX[target.exchangeCode];
  // London codes may end in a dot (BP.), which EODHD leaves out. EODHD writes share classes with a dash: BRK.B -> BRK-B.US.
  return suffix ? `${target.ticker.replace(/\.+$/, "").replace(/\./g, "-")}.${suffix}` : null;
}

/** True for a Sunday. */
export function isSunday(day: PlainDate): boolean {
  const { year, month, day: d } = dateParts(day);
  return new Date(Date.UTC(year, month - 1, d)).getUTCDay() === 0;
}

/** Whether the closes are of the company, and in the unit, that the looked-up price is: the nearest one in time is near it in size. */
function agrees(bars: readonly PriceBar[], reference: { readonly price: Decimal; readonly on: PlainDate }): boolean {
  const apart = (b: PriceBar) => Math.abs(daysBetween(b.date, reference.on));
  const nearest = [...bars].sort((a, b) => apart(a) - apart(b))[0];
  if (!nearest || apart(nearest) > REFERENCE_WITHIN_DAYS) return false;
  const times = nearest.close.dividedBy(reference.price);
  return times.lessThan(MISMATCH_TIMES) && times.times(MISMATCH_TIMES).greaterThan(1);
}

type Outcome =
  | { status: "stored"; symbol: string; from: PlainDate; written: number }
  | { status: "failed"; symbol: string; reason: string };

/**
 * Daily job (#18): stores end-of-day prices for every security in a portfolio
 * or on a watchlist, every company researched or valued, and every account benchmark, within the provider's daily call limit. Held securities and
 * those longest without a price go first; the rest wait for the next run.
 * A security that already has its market's newest close costs no call.
 * Each security is its own step, so a retry skips those already stored.
 * Hitting the provider's limit ends the run early without failing it.
 * Shares on other exchanges are stored only once the first close agrees with a
 * price someone looked up, since a code or a unit can differ there (D-167).
 * One call a day reads an ASX company on hold (D-175); calls left over read those Claude passed over (D-161).
 * The US source's spare calls read US companies on hold (D-170).
 * With a second source for US shares (D-151), those use its calls instead, and
 * fall back to the first source when it refuses the key or its limit is reached.
 */
export function syncPricesHandler(deps: {
  provider: () => PriceProvider;
  prices: PricesRepository;
  providerId: string;
  callsPerRun?: number;
  /** A source of its own for US shares; null when its key is not set. */
  usProvider?: () => PriceProvider | null;
  /** Adds the US companies on hold that Orion does not list yet; called only when the US source is there. */
  addUsLooks?: () => Promise<void>;
}): JobHandler {
  return async (ctx) => {
    const payload = ctx.job.payload as { day?: unknown } | null;
    if (typeof payload?.day !== "string") throw new PermanentJobError("sync-prices payload needs a day (YYYY-MM-DD)");
    const day = plainDate(payload.day);
    // A close that cannot exist yet is not worth a call: each market's own weekends and holidays count.
    const newest = (exchangeCode: string) => lastTradingDayBefore(day, exchangeCode);
    let provider: PriceProvider;
    try {
      provider = deps.provider();
    } catch (error) {
      if (error instanceof ProviderError && error.kind === "unauthorised") throw new PermanentJobError(error.message);
      throw error;
    }

    const targets = await deps.prices.syncTargets(deps.providerId, MARKET_FUNDS);
    const due = targets.filter((t) => t.latestDate === null || isBefore(t.latestDate, newest(t.exchangeCode)));
    const budget = deps.callsPerRun ?? (isSunday(day) ? PRICE_CALLS_ON_SUNDAY : PRICE_CALLS_PER_RUN);
    const results: Record<string, Outcome> = {};
    const unknown: string[] = [];
    let calls = 0;
    let limited = false;
    const us = deps.usProvider?.() ?? null;
    let usCalls = 0;
    let usStopped = false;

    // Calls nobody followed needs show whether a company Claude passed over came down to the price worth another look (D-161).
    // A company that cannot be listed must not cost everyone else the morning's prices; the result says so.
    let usLooksError: string | null = null;
    if (us) {
      try {
        await deps.addUsLooks?.();
      } catch (error) {
        console.error("Listing US companies on hold failed:", error);
        usLooksError = "US companies on hold could not be listed for their prices; see the log.";
      }
    }
    const [spare, onHoldAsx, abroad, onHoldUs] = await Promise.all([
      deps.prices.lookTargets(deps.providerId, day, budget),
      deps.prices.lookTargets(deps.providerId, day, budget >= 8 ? ASX_ON_HOLD_CALLS : 0, { exchanges: ["ASX"], everyDays: ABROAD_LOOK_EVERY_DAYS, onHoldOnly: true }),
      deps.prices.lookTargets(deps.providerId, day, Math.min(ABROAD_LOOK_CALLS, Math.floor(budget / 4)), { exchanges: PRICED_ABROAD, everyDays: ABROAD_LOOK_EVERY_DAYS }),
      us ? deps.prices.lookTargets(deps.providerId, day, US_PRICE_CALLS_PER_RUN, { exchanges: ["NASDAQ", "NYSE"], everyDays: US_LOOK_EVERY_DAYS, onHoldOnly: true }) : [],
    ]);
    const dueIds = new Set(targets.map((t) => t.securityId));
    const wanted = (t: PriceSyncTarget) => !dueIds.has(t.securityId) && (t.latestDate === null || isBefore(t.latestDate, newest(t.exchangeCode)));
    const looksFirst = [...onHoldAsx, ...abroad].filter(wanted);
    const looksUs = onHoldUs.filter(wanted);
    const onlyViaUs = new Set(looksUs.map((t) => t.securityId));
    const firstIds = new Set(looksFirst.map((t) => t.securityId));
    const looks = [...looksFirst, ...looksUs, ...spare.filter((t) => wanted(t) && !firstIds.has(t.securityId))];
    const order = [...looksFirst, ...due, ...looks.slice(looksFirst.length)];
    const known = await deps.prices.lookedUpPrices(order.filter((t) => t.latestDate === null && !isFollowedExchange(t.exchangeCode)).map((t) => t.securityId));
    const unchecked: string[] = [];
    const asked = new Set<string>();

    for (const target of order) {
      const ownSymbol = eodhdSymbol(target);
      if (!ownSymbol) {
        unknown.push(`${target.exchangeCode}:${target.ticker}`);
        continue;
      }
      const reference = known.get(target.securityId) ?? null;
      if (!reference && target.latestDate === null && !isFollowedExchange(target.exchangeCode)) {
        unchecked.push(`${target.exchangeCode}:${target.ticker}`);
        continue;
      }
      const viaUs: boolean = us !== null && !usStopped && usCalls < US_PRICE_CALLS_PER_RUN && EODHD_SUFFIX[target.exchangeCode] === "US";
      if (!viaUs && onlyViaUs.has(target.securityId)) continue;
      if (!viaUs && (calls >= budget || limited)) {
        if (us === null || usStopped) break;
        continue;
      }
      if (viaUs) usCalls++;
      else calls++;
      asked.add(target.securityId);
      const source: PriceProvider = viaUs ? us! : provider;
      const symbol: string = viaUs ? target.ticker : ownSymbol;
      const from = target.latestDate ? addDays(target.latestDate, -PRICE_OVERLAP_DAYS) : addDays(day, -PRICE_HISTORY_DAYS);
      results[symbol] = await ctx.step(target.securityId, async (): Promise<Outcome> => {
        try {
          const result = await source.getDailyPrices({ provider: source.id, symbol, currency: target.currency }, { from, to: addDays(day, -1) });
          if (reference && !agrees(result.data, reference)) return { status: "failed", symbol, reason: "price_mismatch" };
          return { status: "stored", symbol, from, written: await deps.prices.upsert(target.securityId, result.data, result) };
        } catch (error) {
          if (!(error instanceof ProviderError)) throw error;
          return { status: "failed", symbol, reason: error.kind };
        }
      });
      const outcome: Outcome | undefined = results[symbol];
      if (outcome?.status !== "failed") continue;
      if (viaUs) usStopped ||= outcome.reason === "rate_limited" || outcome.reason === "unauthorised";
      else limited ||= outcome.reason === "rate_limited";
    }

    const looksRead = looks.filter((t) => asked.has(t.securityId)).length;
    const done = Object.keys(results).length - looksRead;
    return {
      day,
      ...(usLooksError ? { usLooksError } : {}),
      newestExpected: Object.fromEntries([...new Set(targets.map((t) => t.exchangeCode))].map((code) => [code, newest(code)])),
      securities: targets.length,
      upToDate: targets.length - due.length,
      fetched: done,
      waiting: due.length - done - unknown.length - unchecked.length,
      rateLimited: limited,
      looksRead,
      ...(us ? { usCalls, usStopped } : {}),
      noSymbol: unknown,
      // Abroad, with no valuation or look that gives a price to check the first close against.
      unchecked,
      results,
    };
  };
}
