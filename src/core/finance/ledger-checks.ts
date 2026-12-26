import { addDays, type PlainDate } from "./dates";
import { toDecimal, type Decimal } from "./decimal";
import { replayLedger, type LedgerEvent } from "./ledger";
import type { CurrencyCode } from "./currency";

/**
 * Ledger checks against dividends and splits a provider reported (issue #170).
 * The ledger stays the source of truth: these only point at entries that look
 * missing, for ollie to add or explain.
 */

export interface ReportedAction {
  readonly securityId: string;
  readonly type: "dividend" | "split";
  readonly exDate: PlainDate;
  /** Dividends: when it is paid; null if unknown. */
  readonly payDate?: PlainDate | null;
  /** Dividends: cash per share. */
  readonly amount?: Decimal | null;
  readonly currency?: CurrencyCode | null;
}

export interface MissingEntry<A extends ReportedAction = ReportedAction> {
  readonly action: A;
  /** Units held at the end of the day before the ex-date. */
  readonly unitsHeld: Decimal;
  /** Dividends: units held x cash per share, in the dividend's currency. */
  readonly expectedAmount: Decimal | null;
}

/** A dividend is looked for this long after it is paid (statements and contract notes can lag). */
export const DIVIDEND_GRACE_DAYS = 14;
/** Without a pay date, a dividend is assumed paid within this many days of the ex-date. */
export const DIVIDEND_ASSUMED_PAY_DAYS = 45;
/** A recorded split within this many days of the ex-date counts. */
export const SPLIT_WINDOW_DAYS = 14;

function unitsBefore(baseCurrency: CurrencyCode, events: readonly LedgerEvent[], securityId: string, exDate: PlainDate): Decimal {
  const { parcels } = replayLedger(
    baseCurrency,
    events.filter((e) => e.date < exDate),
  );
  return parcels.filter((p) => p.securityId === securityId).reduce((sum, p) => sum.plus(p.quantity), toDecimal(0));
}

/**
 * Reported dividends and splits on a security while the account held it, with
 * no matching ledger entry. A dividend matches a recorded dividend on the same
 * security from three days before its ex-date to two weeks after it is paid; a
 * split matches a recorded split within two weeks of its ex-date. Dividends
 * are only checked once two weeks have passed since they were paid. `events`
 * must be in ledger order and replay without errors.
 */
export function missingLedgerEntries<A extends ReportedAction>(
  baseCurrency: CurrencyCode,
  events: readonly LedgerEvent[],
  actions: readonly A[],
  asOf: PlainDate,
): MissingEntry<A>[] {
  const missing: MissingEntry<A>[] = [];
  for (const action of actions) {
    if (action.exDate > asOf) continue;
    let window: { from: PlainDate; to: PlainDate };
    if (action.type === "dividend") {
      const paid = action.payDate ?? addDays(action.exDate, DIVIDEND_ASSUMED_PAY_DAYS);
      window = { from: addDays(action.exDate, -3), to: addDays(paid, DIVIDEND_GRACE_DAYS) };
      if (window.to >= asOf) continue; // not overdue yet
    } else {
      window = { from: addDays(action.exDate, -SPLIT_WINDOW_DAYS), to: addDays(action.exDate, SPLIT_WINDOW_DAYS) };
    }
    const recorded = events.some((e) => e.type === action.type && "securityId" in e && e.securityId === action.securityId && e.date >= window.from && e.date <= window.to);
    if (recorded) continue;
    const unitsHeld = unitsBefore(baseCurrency, events, action.securityId, action.exDate);
    if (!unitsHeld.greaterThan(0)) continue;
    const expectedAmount = action.type === "dividend" && action.amount ? unitsHeld.times(action.amount) : null;
    missing.push({ action, unitsHeld, expectedAmount });
  }
  return missing;
}
