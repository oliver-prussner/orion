import type { CurrencyCode } from "./currency";
import { compareDates, daysBetween, type PlainDate } from "./dates";
import { Decimal } from "./decimal";
import type { Money } from "./money";

/**
 * Portfolio engine core (B4, issue #32, D-014): replays an account's
 * transactions in date order and derives parcels, cost base, realised gains,
 * income and cash. Pure and deterministic; nothing here is stored by hand.
 *
 * Conventions (match the `transactions` table):
 * - Amounts are gross and positive; the event type gives the direction.
 * - Brokerage is added to a parcel's cost on a buy and deducted from proceeds on a sale.
 * - `fxRate`: 1 unit of the event's currency = fxRate units of the base currency.
 * - Sales use the oldest parcels first (FIFO, D-014).
 * - Splits change quantities, never cost. Scrip-for-scrip takeovers carry each
 *   parcel's cost and acquisition date over to the new security. Units given up
 *   come from the oldest parcels (partial takeovers). With a cash part, the cost
 *   base is split by cash / (cash + market value of the shares): the cash share
 *   is a disposal, the rest rolls over. Roll-over is tested parcel by parcel (as
 *   the ATO does): a parcel whose share of the consideration is below its cost
 *   base is a full disposal at a capital loss, and its new shares start at market
 *   value on the implementation date. With no market value given (scrip only),
 *   every parcel rolls over.
 * - A capital return (C7, issue #103) is spread over the parcels held by units.
 *   It reduces each parcel's cost base; any amount above a parcel's cost base is
 *   a capital gain on the return date (ATO CGT event G1), recorded with zero units
 *   disposed and the parcel's acquisition date, so the 12-month discount test applies.
 * - A demerger (C7, issue #103) keeps the original parcels and creates matching
 *   parcels in the demerged company: units shared out by units held, and
 *   `costBaseShare` of each parcel's cost base moved across. With demerger
 *   roll-over (the default) the new parcels keep the original acquisition date;
 *   without it (`rollover: false`) they count as acquired on the demerger date.
 * - A dividend's `exDate`, when known, is the day the shares stopped carrying it.
 *   The ledger books the cash on `date` (the pay date); returns use the ex-date.
 */

interface EventBase {
  /** Stable id (the transaction id), used to link results back to the ledger. */
  readonly id: string;
  readonly date: PlainDate;
  /** Required when an amount is not in the base currency. */
  readonly fxRate?: Decimal | null;
}

export type LedgerEvent =
  | (EventBase & { readonly type: "buy" | "sell"; readonly securityId: string; readonly quantity: Decimal; readonly amount: Money; readonly fees: Money })
  | (EventBase & { readonly type: "deposit" | "withdrawal" | "interest" | "fee"; readonly amount: Money; readonly securityId?: string | null })
  | (EventBase & {
      readonly type: "dividend";
      readonly securityId: string;
      readonly amount: Money;
      readonly frankingCredit?: Money | null;
      readonly withholdingTax?: Money | null;
      /** Ex-dividend date. Returns date the payout here so prices and flows line up; falls back to `date`. */
      readonly exDate?: PlainDate | null;
    })
  | (EventBase & { readonly type: "split"; readonly securityId: string; readonly from: Decimal; readonly to: Decimal })
  | (EventBase & { readonly type: "capital_return"; readonly securityId: string; readonly amount: Money })
  /**
   * Renounceable rights sold on market (or paid out by the company for rights
   * not taken up). The rights cost nothing, so the whole net amount is a
   * capital gain, spread over the holding's parcels by units and dated from
   * each parcel's acquisition (rights count as acquired with the shares).
   */
  | (EventBase & { readonly type: "rights_sale"; readonly securityId: string; readonly amount: Money })
  | (EventBase & {
      readonly type: "demerger";
      readonly securityId: string;
      readonly newSecurityId: string;
      /** Total units of the demerged company received. */
      readonly newQuantity: Decimal;
      /** Share of the original cost base moved to the demerged company (0.25 = 25%), as published by the company or the ATO. */
      readonly costBaseShare: Decimal;
      /** Demerger roll-over chosen (the usual case). Defaults to true. */
      readonly rollover?: boolean | null;
    })
  | (EventBase & {
      readonly type: "takeover";
      readonly securityId: string;
      readonly quantity: Decimal;
      readonly newSecurityId: string;
      readonly newQuantity: Decimal;
      /** Cash paid as well as the shares (part-cash takeover). */
      readonly cash?: Money | null;
      /** Market value of all the shares received, on the implementation date. Needed when there is cash, to split the cost base. */
      readonly newMarketValue?: Money | null;
    });

export interface Parcel {
  readonly securityId: string;
  /** The buy (or, after a takeover, the original buy) that created it. */
  readonly sourceEventId: string;
  readonly acquiredOn: PlainDate;
  readonly quantity: Decimal;
  /** Cost base in the base currency, including brokerage. */
  readonly costBase: Decimal;
}

export interface RealisedGain {
  readonly saleEventId: string;
  readonly securityId: string;
  readonly sourceEventId: string;
  readonly acquiredOn: PlainDate;
  readonly disposedOn: PlainDate;
  readonly quantity: Decimal;
  readonly costBase: Decimal;
  /** Share of the sale proceeds after brokerage, in the base currency. */
  readonly proceeds: Decimal;
  readonly gain: Decimal;
  readonly daysHeld: number;
}

export interface IncomeRecord {
  readonly eventId: string;
  readonly type: "dividend" | "interest";
  readonly securityId: string | null;
  readonly date: PlainDate;
  /** Cash amount before withholding tax, in the base currency. */
  readonly gross: Decimal;
  readonly frankingCredit: Decimal;
  readonly withholdingTax: Decimal;
}

export interface LedgerResult {
  readonly baseCurrency: CurrencyCode;
  /** Open parcels, oldest first within each security. */
  readonly parcels: readonly Parcel[];
  readonly realisedGains: readonly RealisedGain[];
  readonly income: readonly IncomeRecord[];
  /** Cash moved by the recorded events, per currency. Negative when trades were paid from outside the account. */
  readonly cash: ReadonlyMap<CurrencyCode, Decimal>;
}

export class LedgerError extends Error {
  constructor(
    readonly eventId: string,
    message: string,
  ) {
    super(`Transaction ${eventId}: ${message}`);
    this.name = "LedgerError";
  }
}

const ZERO = new Decimal(0);

/** Replays events (already in ledger order) and returns the derived portfolio state. */
export function replayLedger(baseCurrency: CurrencyCode, events: readonly LedgerEvent[]): LedgerResult {
  const parcels = new Map<string, Parcel[]>();
  const realisedGains: RealisedGain[] = [];
  const income: IncomeRecord[] = [];
  const cash = new Map<CurrencyCode, Decimal>();

  const moveCash = (m: Money, sign: 1 | -1) => cash.set(m.currency, (cash.get(m.currency) ?? ZERO).plus(m.amount.times(sign)));
  const toBase = (event: LedgerEvent, m: Money): Decimal => {
    if (m.currency === baseCurrency) return m.amount;
    if (!event.fxRate) throw new LedgerError(event.id, `${m.currency} amount needs an exchange rate to ${baseCurrency}`);
    return m.amount.times(event.fxRate);
  };
  const sameCurrency = (event: LedgerEvent, a: Money, b: Money) => {
    if (a.currency !== b.currency) throw new LedgerError(event.id, `amount is in ${a.currency} but ${b.currency} was also given`);
  };
  const positive = (event: LedgerEvent, what: string, value: Decimal) => {
    if (!value.greaterThan(0)) throw new LedgerError(event.id, `${what} must be greater than zero`);
  };
  const notNegative = (event: LedgerEvent, what: string, value: Decimal) => {
    if (value.isNegative()) throw new LedgerError(event.id, `${what} must not be negative`);
  };

  let previous: PlainDate | null = null;
  for (const event of events) {
    if (previous && compareDates(previous, event.date) > 0) {
      throw new LedgerError(event.id, `dated ${event.date}, before the previous transaction (${previous}); sort by date first`);
    }
    previous = event.date;

    switch (event.type) {
      case "buy": {
        positive(event, "quantity", event.quantity);
        notNegative(event, "amount", event.amount.amount);
        notNegative(event, "brokerage", event.fees.amount);
        sameCurrency(event, event.amount, event.fees);
        const cost = toBase(event, event.amount).plus(toBase(event, event.fees));
        const list = parcels.get(event.securityId) ?? [];
        list.push({ securityId: event.securityId, sourceEventId: event.id, acquiredOn: event.date, quantity: event.quantity, costBase: cost });
        parcels.set(event.securityId, list);
        moveCash(event.amount, -1);
        moveCash(event.fees, -1);
        break;
      }
      case "sell": {
        positive(event, "quantity", event.quantity);
        notNegative(event, "amount", event.amount.amount);
        notNegative(event, "brokerage", event.fees.amount);
        sameCurrency(event, event.amount, event.fees);
        const list = parcels.get(event.securityId) ?? [];
        const held = list.reduce((total, p) => total.plus(p.quantity), ZERO);
        if (held.lessThan(event.quantity)) {
          throw new LedgerError(event.id, `sells ${event.quantity} units but only ${held} are held on ${event.date}`);
        }
        const proceeds = toBase(event, event.amount).minus(toBase(event, event.fees));
        let remaining = event.quantity;
        let proceedsLeft = proceeds;
        while (remaining.greaterThan(0)) {
          const parcel = list[0]!;
          const used = Decimal.min(parcel.quantity, remaining);
          const whole = used.equals(parcel.quantity);
          const cost = whole ? parcel.costBase : parcel.costBase.times(used).dividedBy(parcel.quantity);
          remaining = remaining.minus(used);
          // The last slice takes what is left, so the parts add up to the proceeds exactly.
          const share = remaining.isZero() ? proceedsLeft : proceeds.times(used).dividedBy(event.quantity);
          proceedsLeft = proceedsLeft.minus(share);
          realisedGains.push({
            saleEventId: event.id,
            securityId: event.securityId,
            sourceEventId: parcel.sourceEventId,
            acquiredOn: parcel.acquiredOn,
            disposedOn: event.date,
            quantity: used,
            costBase: cost,
            proceeds: share,
            gain: share.minus(cost),
            daysHeld: daysBetween(parcel.acquiredOn, event.date),
          });
          if (whole) list.shift();
          else list[0] = { ...parcel, quantity: parcel.quantity.minus(used), costBase: parcel.costBase.minus(cost) };
        }
        if (list.length === 0) parcels.delete(event.securityId);
        moveCash(event.amount, 1);
        moveCash(event.fees, -1);
        break;
      }
      case "deposit":
      case "interest":
        positive(event, "amount", event.amount.amount);
        moveCash(event.amount, 1);
        if (event.type === "interest") {
          income.push({ eventId: event.id, type: "interest", securityId: null, date: event.date, gross: toBase(event, event.amount), frankingCredit: ZERO, withholdingTax: ZERO });
        }
        break;
      case "withdrawal":
      case "fee":
        positive(event, "amount", event.amount.amount);
        moveCash(event.amount, -1);
        break;
      case "dividend": {
        positive(event, "amount", event.amount.amount);
        const withholding = event.withholdingTax ?? null;
        if (withholding) {
          sameCurrency(event, event.amount, withholding);
          notNegative(event, "withholding tax", withholding.amount);
        }
        if (event.frankingCredit) notNegative(event, "franking credit", event.frankingCredit.amount);
        moveCash(event.amount, 1);
        if (withholding) moveCash(withholding, -1);
        income.push({
          eventId: event.id,
          type: "dividend",
          securityId: event.securityId,
          date: event.date,
          gross: toBase(event, event.amount),
          frankingCredit: event.frankingCredit ? toBase(event, event.frankingCredit) : ZERO,
          withholdingTax: withholding ? toBase(event, withholding) : ZERO,
        });
        break;
      }
      case "split": {
        positive(event, "split ratio", event.from);
        positive(event, "split ratio", event.to);
        const list = parcels.get(event.securityId);
        if (!list) throw new LedgerError(event.id, `split of a security that is not held`);
        parcels.set(
          event.securityId,
          list.map((p) => ({ ...p, quantity: p.quantity.times(event.to).dividedBy(event.from) })),
        );
        break;
      }
      case "capital_return": {
        positive(event, "amount", event.amount.amount);
        const list = parcels.get(event.securityId);
        if (!list) throw new LedgerError(event.id, "capital return on a security that is not held");
        const held = list.reduce((total, p) => total.plus(p.quantity), ZERO);
        const total = toBase(event, event.amount);
        let left = total;
        parcels.set(
          event.securityId,
          list.map((p, index) => {
            // The last parcel takes the remainder so the parts add up to the return exactly.
            const share = index === list.length - 1 ? left : total.times(p.quantity).dividedBy(held);
            left = left.minus(share);
            const reduction = Decimal.min(share, p.costBase);
            const excess = share.minus(reduction);
            if (excess.greaterThan(0)) {
              realisedGains.push({
                saleEventId: event.id,
                securityId: event.securityId,
                sourceEventId: p.sourceEventId,
                acquiredOn: p.acquiredOn,
                disposedOn: event.date,
                quantity: ZERO,
                costBase: ZERO,
                proceeds: excess,
                gain: excess,
                daysHeld: daysBetween(p.acquiredOn, event.date),
              });
            }
            return { ...p, costBase: p.costBase.minus(reduction) };
          }),
        );
        moveCash(event.amount, 1);
        break;
      }
      case "rights_sale": {
        positive(event, "amount", event.amount.amount);
        const list = parcels.get(event.securityId);
        if (!list) throw new LedgerError(event.id, "rights sale on a security that is not held");
        const held = list.reduce((total, p) => total.plus(p.quantity), ZERO);
        const total = toBase(event, event.amount);
        let left = total;
        list.forEach((p, index) => {
          // The last parcel takes the remainder so the parts add up to the proceeds exactly.
          const share = index === list.length - 1 ? left : total.times(p.quantity).dividedBy(held);
          left = left.minus(share);
          realisedGains.push({
            saleEventId: event.id,
            securityId: event.securityId,
            sourceEventId: p.sourceEventId,
            acquiredOn: p.acquiredOn,
            disposedOn: event.date,
            quantity: ZERO,
            costBase: ZERO,
            proceeds: share,
            gain: share,
            daysHeld: daysBetween(p.acquiredOn, event.date),
          });
        });
        moveCash(event.amount, 1);
        break;
      }
      case "demerger": {
        positive(event, "new quantity", event.newQuantity);
        if (event.costBaseShare.isNegative() || event.costBaseShare.greaterThan(1)) {
          throw new LedgerError(event.id, "cost base share must be between 0 and 1");
        }
        if (event.newSecurityId === event.securityId) throw new LedgerError(event.id, "demerger must create a different security");
        const list = parcels.get(event.securityId);
        if (!list) throw new LedgerError(event.id, "demerger of a security that is not held");
        const held = list.reduce((total, p) => total.plus(p.quantity), ZERO);
        const rollover = event.rollover ?? true;
        let given = ZERO;
        const created: Parcel[] = [];
        const kept = list.map((p, index) => {
          // The last parcel takes the remainder so new units add up exactly.
          const quantity = index === list.length - 1 ? event.newQuantity.minus(given) : event.newQuantity.times(p.quantity).dividedBy(held);
          given = given.plus(quantity);
          const moved = p.costBase.times(event.costBaseShare);
          created.push(
            rollover
              ? { securityId: event.newSecurityId, sourceEventId: p.sourceEventId, acquiredOn: p.acquiredOn, quantity, costBase: moved }
              : { securityId: event.newSecurityId, sourceEventId: event.id, acquiredOn: event.date, quantity, costBase: moved },
          );
          return { ...p, costBase: p.costBase.minus(moved) };
        });
        parcels.set(event.securityId, kept);
        const target = parcels.get(event.newSecurityId) ?? [];
        parcels.set(event.newSecurityId, [...target, ...created].sort((a, b) => compareDates(a.acquiredOn, b.acquiredOn)));
        break;
      }
      case "takeover": {
        positive(event, "quantity", event.quantity);
        positive(event, "new quantity", event.newQuantity);
        if (event.newSecurityId === event.securityId) throw new LedgerError(event.id, "takeover must exchange into a different security");
        const list = parcels.get(event.securityId) ?? [];
        const held = list.reduce((total, p) => total.plus(p.quantity), ZERO);
        if (held.lessThan(event.quantity)) {
          throw new LedgerError(event.id, `exchanges ${event.quantity} units but only ${held} are held on ${event.date}`);
        }
        const cashBase = event.cash ? toBase(event, event.cash) : ZERO;
        notNegative(event, "cash", cashBase);
        let marketValue = ZERO;
        if (cashBase.greaterThan(0)) {
          if (!event.newMarketValue) throw new LedgerError(event.id, "a takeover with cash needs the market value of the shares received to split the cost base");
          marketValue = toBase(event, event.newMarketValue);
          positive(event, "market value of the shares received", marketValue);
        }

        // Units given up come from the oldest parcels first, like a sale.
        const slices: Parcel[] = [];
        let remaining = event.quantity;
        while (remaining.greaterThan(0)) {
          const parcel = list[0]!;
          const used = Decimal.min(parcel.quantity, remaining);
          const whole = used.equals(parcel.quantity);
          const cost = whole ? parcel.costBase : parcel.costBase.times(used).dividedBy(parcel.quantity);
          slices.push({ ...parcel, quantity: used, costBase: cost });
          remaining = remaining.minus(used);
          if (whole) list.shift();
          else list[0] = { ...parcel, quantity: parcel.quantity.minus(used), costBase: parcel.costBase.minus(cost) };
        }
        if (list.length === 0) parcels.delete(event.securityId);

        // Scrip only: the market value is optional. When given, it lets each parcel be tested for roll-over.
        if (cashBase.isZero() && event.newMarketValue) {
          marketValue = toBase(event, event.newMarketValue);
          positive(event, "market value of the shares received", marketValue);
        }
        const consideration = cashBase.plus(marketValue);
        const cashFraction = cashBase.isZero() ? ZERO : cashBase.dividedBy(consideration);

        let given = ZERO;
        const converted: Parcel[] = slices.map((slice, index) => {
          const last = index === slices.length - 1;
          const quantity = last ? event.newQuantity.minus(given) : event.newQuantity.times(slice.quantity).dividedBy(event.quantity);
          given = given.plus(quantity);
          const share = slice.quantity.dividedBy(event.quantity);
          const record = (proceeds: Decimal, cost: Decimal, units: Decimal) =>
            realisedGains.push({
              saleEventId: event.id,
              securityId: event.securityId,
              sourceEventId: slice.sourceEventId,
              acquiredOn: slice.acquiredOn,
              disposedOn: event.date,
              quantity: units,
              costBase: cost,
              proceeds,
              gain: proceeds.minus(cost),
              daysHeld: daysBetween(slice.acquiredOn, event.date),
            });
          // Scrip-for-scrip roll-over is only available to a parcel the exchange makes a gain on
          // (tested per parcel). A parcel at a loss is a full disposal: its new shares start at market value.
          const rollover = consideration.isZero() || consideration.times(share).greaterThanOrEqualTo(slice.costBase);
          if (!rollover) {
            record(consideration.times(share), slice.costBase, slice.quantity);
            return { securityId: event.newSecurityId, sourceEventId: event.id, acquiredOn: event.date, quantity, costBase: marketValue.times(share) };
          }
          if (cashBase.greaterThan(0)) {
            // The cash part is a disposal of that share of the cost base.
            const cashCost = slice.costBase.times(cashFraction);
            record(cashBase.times(share), cashCost, slice.quantity.times(cashFraction));
            return { ...slice, securityId: event.newSecurityId, quantity, costBase: slice.costBase.minus(cashCost) };
          }
          return { ...slice, securityId: event.newSecurityId, quantity };
        });
        if (event.cash) moveCash(event.cash, 1);
        const target = parcels.get(event.newSecurityId) ?? [];
        parcels.set(event.newSecurityId, [...target, ...converted].sort((a, b) => compareDates(a.acquiredOn, b.acquiredOn)));
        break;
      }
    }
  }

  return {
    baseCurrency,
    parcels: [...parcels.values()].flat(),
    realisedGains,
    income,
    cash,
  };
}

export interface Holding {
  readonly securityId: string;
  readonly quantity: Decimal;
  readonly costBase: Decimal;
  /** Earliest acquisition date among the open parcels. */
  readonly firstAcquiredOn: PlainDate;
}

/** Totals the open parcels per security. */
export function holdingsFromParcels(parcels: readonly Parcel[]): Holding[] {
  const bySecurity = new Map<string, Holding>();
  for (const p of parcels) {
    const current = bySecurity.get(p.securityId);
    bySecurity.set(p.securityId, {
      securityId: p.securityId,
      quantity: (current?.quantity ?? ZERO).plus(p.quantity),
      costBase: (current?.costBase ?? ZERO).plus(p.costBase),
      firstAcquiredOn: current && compareDates(current.firstAcquiredOn, p.acquiredOn) <= 0 ? current.firstAcquiredOn : p.acquiredOn,
    });
  }
  return [...bySecurity.values()];
}

