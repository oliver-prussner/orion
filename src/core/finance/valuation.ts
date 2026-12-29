import type { CurrencyCode } from "./currency";
import { addDays, compareDates, isAfter, type PlainDate } from "./dates";
import { Decimal } from "./decimal";
import { holdingsFromParcels, LedgerError, replayLedger, type LedgerEvent } from "./ledger";
import type { Money } from "./money";

/**
 * Daily portfolio values in the base currency (B4, issue #34). Pure: prices and
 * exchange rates come in through lookup functions, so the same code runs on
 * stored data and on test fixtures.
 *
 * Performance is measured on the holdings, with the cash kept outside the
 * account (CommSec settles from a separate bank account). So each day's
 * external flow is money that went into or came out of the holdings:
 * - buy: + (amount + brokerage);  sell: - (amount - brokerage);
 * - dividend: - (cash after withholding) on the ex-date (pay date if unknown): paid out, so it counts as return;
 * - fee linked to a security: + amount (paid in for nothing, so it lowers the return);
 * - deposit, withdrawal, interest and account fees: none (they belong to the cash, not the holdings);
 * - split and takeover: none.
 * These flows feed `timeWeightedReturn` and `xirr` directly.
 */

export interface PricePoint {
  readonly close: Decimal;
  readonly currency: CurrencyCode;
  /** The trading date the close belongs to (on or before the date asked for). */
  readonly date: PlainDate;
}

/** Last close on or before `date`, or null when none is known. */
export type PriceLookup = (securityId: string, date: PlainDate) => PricePoint | null;
/** Units of `to` for 1 unit of `from` on (or last before) `date`, or null. */
export type FxLookup = (from: CurrencyCode, to: CurrencyCode, date: PlainDate) => Decimal | null;

export interface HoldingValue {
  readonly securityId: string;
  readonly quantity: Decimal;
  readonly costBase: Decimal;
  /** Null when no price (or no exchange rate) is known. */
  readonly price: PricePoint | null;
  readonly marketValue: Decimal | null;
  readonly unrealisedGain: Decimal | null;
}

export interface DailyValue {
  readonly date: PlainDate;
  readonly holdings: readonly HoldingValue[];
  /** Sum of market values; null if any holding has no price. */
  readonly value: Decimal | null;
  readonly costBase: Decimal;
  /** External flow into the holdings on this day (see module comment). */
  readonly flow: Decimal;
  /** The same flow split by security (sums to `flow`), so one holding can be left out of a return. */
  readonly securityFlows?: ReadonlyMap<string, Decimal>;
  /** Securities with no usable price on this day. */
  readonly missingPrices: readonly string[];
}

const ZERO = new Decimal(0);

/** Every calendar day from `from` to `to`, inclusive. */
export function calendarDays(from: PlainDate, to: PlainDate): PlainDate[] {
  const days: PlainDate[] = [];
  for (let d = from; !isAfter(d, to); d = addDays(d, 1)) days.push(d);
  return days;
}

export function dailyValues(
  baseCurrency: CurrencyCode,
  events: readonly LedgerEvent[],
  dates: readonly PlainDate[],
  prices: PriceLookup,
  fx: FxLookup,
): DailyValue[] {
  const bySecurity = flowsBySecurityAndDate(baseCurrency, events);
  let applied = 0;
  return dates.map((date) => {
    while (applied < events.length && compareDates(events[applied]!.date, date) <= 0) applied++;
    const state = replayLedger(baseCurrency, events.slice(0, applied));
    const missing: string[] = [];
    const holdings = holdingsFromParcels(state.parcels).map((h): HoldingValue => {
      const price = prices(h.securityId, date);
      const rate = price === null ? null : price.currency === baseCurrency ? new Decimal(1) : fx(price.currency, baseCurrency, date);
      if (price === null || rate === null) {
        missing.push(h.securityId);
        return { ...h, price, marketValue: null, unrealisedGain: null };
      }
      const marketValue = h.quantity.times(price.close).times(rate);
      return { securityId: h.securityId, quantity: h.quantity, costBase: h.costBase, price, marketValue, unrealisedGain: marketValue.minus(h.costBase) };
    });
    const value = missing.length > 0 ? null : holdings.reduce((sum, h) => sum.plus(h.marketValue!), ZERO);
    return {
      date,
      holdings,
      value,
      costBase: holdings.reduce((sum, h) => sum.plus(h.costBase), ZERO),
      flow: [...(bySecurity.get(date)?.values() ?? [])].reduce((sum, f) => sum.plus(f), ZERO),
      securityFlows: bySecurity.get(date) ?? new Map(),
      missingPrices: missing,
    };
  });
}

/** External flows into the holdings per date, in the base currency. */
export function flowsByDate(baseCurrency: CurrencyCode, events: readonly LedgerEvent[]): Map<string, Decimal> {
  const flows = new Map<string, Decimal>();
  for (const [date, bySecurity] of flowsBySecurityAndDate(baseCurrency, events)) {
    flows.set(date, [...bySecurity.values()].reduce((sum, f) => sum.plus(f), ZERO));
  }
  return flows;
}

/** External flows per date and security, in the base currency. Every flow belongs to one security. */
export function flowsBySecurityAndDate(baseCurrency: CurrencyCode, events: readonly LedgerEvent[]): Map<string, Map<string, Decimal>> {
  const toBase = (event: LedgerEvent, m: Money): Decimal => {
    if (m.currency === baseCurrency) return m.amount;
    if (!event.fxRate) throw new LedgerError(event.id, `${m.currency} amount needs an exchange rate to ${baseCurrency}`);
    return m.amount.times(event.fxRate);
  };
  const flows = new Map<string, Map<string, Decimal>>();
  const add = (date: PlainDate, securityId: string, amount: Decimal) => {
    const day = flows.get(date) ?? new Map<string, Decimal>();
    day.set(securityId, (day.get(securityId) ?? ZERO).plus(amount));
    flows.set(date, day);
  };
  for (const e of events) {
    switch (e.type) {
      case "buy":
        add(e.date, e.securityId, toBase(e, e.amount).plus(toBase(e, e.fees)));
        break;
      case "sell":
        add(e.date, e.securityId, toBase(e, e.amount).minus(toBase(e, e.fees)).negated());
        break;
      case "dividend":
        // Dated on the ex-date when known: that is when the price drops, so returns, volatility and drawdowns don't show a false move.
        add(e.exDate ?? e.date, e.securityId, toBase(e, e.amount).minus(e.withholdingTax ? toBase(e, e.withholdingTax) : ZERO).negated());
        break;
      case "fee":
        if (e.securityId) add(e.date, e.securityId, toBase(e, e.amount));
        break;
      default:
        break;
    }
  }
  return flows;
}

/**
 * Every security the events ever brought into the account, including shares
 * received in a takeover or demerger, which may have no trade of their own.
 */
export function eventSecurityIds(events: readonly LedgerEvent[]): string[] {
  return [...new Set(events.flatMap((e) => [...("securityId" in e && e.securityId ? [e.securityId] : []), ...("newSecurityId" in e ? [e.newSecurityId] : [])]))];
}

/**
 * Securities joined by a takeover or demerger (value moves between them with no
 * flow), so a return that leaves one out must leave out the others too.
 */
export function linkedSecurities(events: readonly LedgerEvent[]): Map<string, Set<string>> {
  const links = new Map<string, Set<string>>();
  const join = (a: string, b: string) => {
    links.set(a, (links.get(a) ?? new Set()).add(b));
    links.set(b, (links.get(b) ?? new Set()).add(a));
  };
  for (const e of events) if (e.type === "takeover" || e.type === "demerger") join(e.securityId, e.newSecurityId);
  return links;
}
