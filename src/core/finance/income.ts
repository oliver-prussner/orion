import type { CurrencyCode } from "./currency";
import { addYears, compareDates, dateFromParts, dateParts, daysBetween, isAfter, isBefore, type PlainDate } from "./dates";
import { Decimal } from "./decimal";
import { holdingsFromParcels, replayLedger, type LedgerEvent, type LedgerResult } from "./ledger";
import type { HoldingValue } from "./valuation";

/**
 * Australian income view: dividends received over the last 12 months and
 * expected over the next 12, with franking credits, grossed-up yield and yield
 * on cost, per holding and for the portfolio. Pure.
 *
 * - Received comes from the ledger (what was actually paid, with the franking
 *   credits on the statements), dated by pay date.
 * - Expected is "declared" when a provider has published a dividend that is
 *   not paid yet (and is not already in the ledger), and an "estimate"
 *   otherwise: each dividend of the last 12 months repeated a year later at
 *   today's units. Estimates use the provider's dividend history where there
 *   is one, else the ledger's dividends per unit. Every expected payment says
 *   which it is and where it came from.
 * - Expected amounts are before any foreign withholding tax.
 * - Franking credits on expected dividends use the company tax rate (30% by
 *   default): credit = cash x franked share x rate / (1 - rate). Companies
 *   taxed at the 25% base rate frank at 25%, so their credits come out a little high.
 * - Yields use expected income over today's market value; yield on cost uses
 *   the cost base of the units held.
 */

export const COMPANY_TAX_RATE = new Decimal("0.3");
/** A declared dividend this close to an estimate's date replaces the estimate. */
const SAME_DIVIDEND_DAYS = 45;
const ZERO = new Decimal(0);

export function frankingCreditFor(cash: Decimal, frankingPercent: Decimal, taxRate: Decimal = COMPANY_TAX_RATE): Decimal {
  return cash.times(frankingPercent).dividedBy(100).times(taxRate).dividedBy(new Decimal(1).minus(taxRate));
}

/** A dividend per share as a provider reported it. */
export interface ProviderDividend {
  readonly securityId: string;
  readonly exDate: PlainDate;
  readonly payDate: PlainDate | null;
  readonly amount: Decimal;
  readonly currency: CurrencyCode;
  readonly frankingPercent: Decimal | null;
  /** Provider name, shown as the source. */
  readonly provider: string;
}

export interface IncomeAccount {
  readonly events: readonly LedgerEvent[];
  readonly ledger: LedgerResult;
  /** Holdings valued today. */
  readonly holdings: readonly HoldingValue[];
}

export interface IncomeInput {
  readonly asOf: PlainDate;
  readonly baseCurrency: CurrencyCode;
  readonly accounts: readonly IncomeAccount[];
  readonly dividends: readonly ProviderDividend[];
  /** Securities whose dividend history no provider has been read for yet, so "none" would be a guess. */
  readonly unchecked?: ReadonlySet<string>;
  readonly companyTaxRate?: Decimal;
}

export interface ExpectedPayment {
  readonly securityId: string;
  readonly exDate: PlainDate;
  readonly payDate: PlainDate;
  /** True when the pay date is not published (the ex-date is used). */
  readonly payDateUnknown: boolean;
  /** Per share, in `currency`. */
  readonly perShare: Decimal;
  readonly currency: CurrencyCode;
  readonly units: Decimal;
  /** Cash in the base currency, before any withholding tax. */
  readonly cash: Decimal;
  readonly frankingCredit: Decimal;
  readonly basis: "declared" | "estimate";
  /** Where the figure came from, in words. */
  readonly source: string;
}

export interface HoldingIncome {
  readonly securityId: string;
  readonly units: Decimal;
  readonly marketValue: Decimal | null;
  readonly costBase: Decimal;
  readonly received: Decimal;
  readonly receivedFranking: Decimal;
  readonly expected: Decimal;
  readonly expectedFranking: Decimal;
  /** Expected income over market value; null without a price. */
  readonly yield: Decimal | null;
  readonly grossedUpYield: Decimal | null;
  readonly yieldOnCost: Decimal | null;
  /** True when any expected payment is an estimate. */
  readonly estimated: boolean;
  /** Why nothing is expected, when that is so. */
  readonly note: string | null;
}

export interface IncomeTotals {
  readonly cash: Decimal;
  readonly franking: Decimal;
  readonly grossedUp: Decimal;
}

export interface IncomeMonth {
  /** "2027-03" */
  readonly month: string;
  readonly declared: Decimal;
  readonly estimated: Decimal;
  readonly franking: Decimal;
}

export interface IncomeView {
  readonly asOf: PlainDate;
  /** Last 12 months, from the ledger (cash after withholding tax; grossed up before it). */
  readonly received: IncomeTotals;
  /** Next 12 months. */
  readonly expected: IncomeTotals & { readonly declared: Decimal; readonly estimated: Decimal };
  readonly yield: Decimal | null;
  readonly grossedUpYield: Decimal | null;
  readonly yieldOnCost: Decimal | null;
  readonly holdings: readonly HoldingIncome[];
  /** Expected payments, soonest first. */
  readonly payments: readonly ExpectedPayment[];
  /** Every month from this one to the one a year ahead, by pay date. */
  readonly calendar: readonly IncomeMonth[];
  readonly notes: readonly string[];
}

const monthOf = (date: PlainDate) => date.slice(0, 7);

export function incomeView(input: IncomeInput): IncomeView {
  const { asOf, baseCurrency } = input;
  const taxRate = input.companyTaxRate ?? COMPANY_TAX_RATE;
  const yearAgo = addYears(asOf, -1);
  const yearAhead = addYears(asOf, 1);
  const inPast = (d: PlainDate) => isAfter(d, yearAgo) && !isAfter(d, asOf);
  const inFuture = (d: PlainDate) => isAfter(d, asOf) && !isAfter(d, yearAhead);
  const notes: string[] = [];

  // Today's holdings across accounts.
  const today = new Map<string, { units: Decimal; costBase: Decimal; marketValue: Decimal | null; rate: Decimal | null; priceCurrency: CurrencyCode | null }>();
  for (const a of input.accounts) {
    for (const h of a.holdings) {
      const cur = today.get(h.securityId);
      const rate = h.price && h.marketValue !== null && !h.quantity.isZero() && !h.price.close.isZero() ? h.marketValue.dividedBy(h.quantity.times(h.price.close)) : null;
      today.set(h.securityId, {
        units: (cur?.units ?? ZERO).plus(h.quantity),
        costBase: (cur?.costBase ?? ZERO).plus(h.costBase),
        marketValue: cur && cur.marketValue === null ? null : h.marketValue === null ? null : (cur?.marketValue ?? ZERO).plus(h.marketValue),
        rate: rate ?? cur?.rate ?? null,
        priceCurrency: h.price?.currency ?? cur?.priceCurrency ?? null,
      });
    }
  }
  /** Units held at the start of `date` (bought before the ex-date), across accounts. */
  const unitsBefore = (securityId: string, date: PlainDate): Decimal => {
    let units = ZERO;
    for (const a of input.accounts) {
      const before = a.events.filter((e) => isBefore(e.date, date));
      const h = holdingsFromParcels(replayLedger(baseCurrency, before).parcels).find((x) => x.securityId === securityId);
      if (h) units = units.plus(h.quantity);
    }
    return units;
  };
  const toBase = (securityId: string, currency: CurrencyCode): Decimal | null => {
    if (currency === baseCurrency) return new Decimal(1);
    const t = today.get(securityId);
    return t && t.priceCurrency === currency ? t.rate : null;
  };

  // Received: the ledger's dividends paid in the last 12 months.
  const exDateOf = new Map<string, PlainDate>();
  for (const a of input.accounts) for (const e of a.events) if (e.type === "dividend") exDateOf.set(e.id, e.exDate ?? e.date);
  const ledgerDividends = input.accounts.flatMap((a) => a.ledger.income.filter((i) => i.type === "dividend" && i.securityId !== null));
  const received = new Map<string, { cash: Decimal; franking: Decimal; gross: Decimal }>();
  for (const i of ledgerDividends) {
    if (!inPast(i.date)) continue;
    const r = received.get(i.securityId!) ?? { cash: ZERO, franking: ZERO, gross: ZERO };
    received.set(i.securityId!, { cash: r.cash.plus(i.gross).minus(i.withholdingTax), franking: r.franking.plus(i.frankingCredit), gross: r.gross.plus(i.gross) });
  }
  const recorded = (securityId: string, d: ProviderDividend) =>
    ledgerDividends.some((i) => i.securityId === securityId && (exDateOf.get(i.eventId) === d.exDate || (d.payDate !== null && i.date === d.payDate)));

  // Expected: declared first, then estimates from the last year's dividends.
  const payments: ExpectedPayment[] = [];
  const skippedFx = new Set<string>();
  for (const [securityId, held] of today) {
    const provider = input.dividends.filter((d) => d.securityId === securityId);
    const declared = provider.filter((d) => inFuture(d.payDate ?? d.exDate) && !recorded(securityId, d));
    for (const d of declared) {
      const units = isAfter(d.exDate, asOf) ? held.units : unitsBefore(securityId, d.exDate);
      const rate = toBase(securityId, d.currency);
      if (rate === null) {
        skippedFx.add(securityId);
        continue;
      }
      if (units.isZero()) continue;
      const cash = d.amount.times(units).times(rate);
      payments.push({
        securityId,
        exDate: d.exDate,
        payDate: d.payDate ?? d.exDate,
        payDateUnknown: d.payDate === null,
        perShare: d.amount,
        currency: d.currency,
        units,
        cash,
        frankingCredit: d.frankingPercent ? frankingCreditFor(cash, d.frankingPercent, taxRate) : ZERO,
        basis: "declared",
        source: `Declared, ${d.provider}`,
      });
    }
    const sameAsDeclared = (exDate: PlainDate) => declared.some((d) => Math.abs(daysBetween(d.exDate, exDate)) <= SAME_DIVIDEND_DAYS);
    const history = provider.filter((d) => inPast(d.exDate));
    if (history.length > 0) {
      for (const d of history) {
        const exDate = addYears(d.exDate, 1);
        const payDate = addYears(d.payDate ?? d.exDate, 1);
        if (sameAsDeclared(exDate) || !inFuture(payDate)) continue;
        const rate = toBase(securityId, d.currency);
        if (rate === null) {
          skippedFx.add(securityId);
          continue;
        }
        const cash = d.amount.times(held.units).times(rate);
        payments.push({
          securityId,
          exDate,
          payDate,
          payDateUnknown: d.payDate === null,
          perShare: d.amount,
          currency: d.currency,
          units: held.units,
          cash,
          frankingCredit: d.frankingPercent ? frankingCreditFor(cash, d.frankingPercent, taxRate) : ZERO,
          basis: "estimate",
          source: `Estimate: repeats the ${d.exDate} dividend (${d.provider})`,
        });
      }
    } else {
      // No provider history: the ledger's dividends per unit held at the time.
      for (const i of ledgerDividends.filter((x) => x.securityId === securityId)) {
        const ex = exDateOf.get(i.eventId) ?? i.date;
        if (!inPast(ex)) continue;
        const exDate = addYears(ex, 1);
        const payDate = addYears(i.date, 1);
        if (sameAsDeclared(exDate) || !inFuture(payDate)) continue;
        const unitsThen = unitsBefore(securityId, ex);
        if (unitsThen.isZero()) continue;
        const perShare = i.gross.dividedBy(unitsThen);
        const cash = perShare.times(held.units);
        payments.push({
          securityId,
          exDate,
          payDate,
          payDateUnknown: false,
          perShare,
          currency: baseCurrency,
          units: held.units,
          cash,
          frankingCredit: i.gross.isZero() ? ZERO : i.frankingCredit.dividedBy(i.gross).times(cash),
          basis: "estimate",
          source: `Estimate: repeats the ${i.date} dividend in your ledger`,
        });
      }
    }
  }
  payments.sort((a, b) => compareDates(a.payDate, b.payDate) || a.securityId.localeCompare(b.securityId));

  const ratio = (x: Decimal, of: Decimal | null) => (of && of.greaterThan(0) ? x.dividedBy(of) : null);
  const holdings: HoldingIncome[] = [...today]
    .map(([securityId, held]): HoldingIncome => {
      const mine = payments.filter((p) => p.securityId === securityId);
      const expected = mine.reduce((s, p) => s.plus(p.cash), ZERO);
      const expectedFranking = mine.reduce((s, p) => s.plus(p.frankingCredit), ZERO);
      const r = received.get(securityId);
      return {
        securityId,
        units: held.units,
        marketValue: held.marketValue,
        costBase: held.costBase,
        received: r?.cash ?? ZERO,
        receivedFranking: r?.franking ?? ZERO,
        expected,
        expectedFranking,
        yield: ratio(expected, held.marketValue),
        grossedUpYield: ratio(expected.plus(expectedFranking), held.marketValue),
        yieldOnCost: ratio(expected, held.costBase),
        estimated: mine.some((p) => p.basis === "estimate"),
        note: skippedFx.has(securityId)
          ? "No exchange rate for its dividend currency."
          : mine.length === 0
            ? input.unchecked?.has(securityId)
              ? "Dividend history not loaded yet, so any dividends are missing here."
              : "No dividends in the last 12 months and none declared."
            : null,
      };
    })
    .sort((a, b) => b.expected.comparedTo(a.expected) || a.securityId.localeCompare(b.securityId));

  const sum = (xs: Decimal[]) => xs.reduce((s, x) => s.plus(x), ZERO);
  const receivedCash = sum([...received.values()].map((r) => r.cash));
  const receivedFranking = sum([...received.values()].map((r) => r.franking));
  const receivedGross = sum([...received.values()].map((r) => r.gross));
  const expectedCash = sum(payments.map((p) => p.cash));
  const expectedFranking = sum(payments.map((p) => p.frankingCredit));
  const pricedHoldings = holdings.filter((h) => h.marketValue !== null);
  const value = sum(pricedHoldings.map((h) => h.marketValue!));
  const pricedIncome = sum(pricedHoldings.map((h) => h.expected));
  const pricedFranking = sum(pricedHoldings.map((h) => h.expectedFranking));
  if (pricedHoldings.length < holdings.length) notes.push("Holdings without a price are left out of the yields.");

  const calendar: IncomeMonth[] = [];
  for (let m = 0; m <= 12; m++) {
    const month = monthOf(addMonthsToMonth(asOf, m));
    const mine = payments.filter((p) => monthOf(p.payDate) === month);
    calendar.push({
      month,
      declared: sum(mine.filter((p) => p.basis === "declared").map((p) => p.cash)),
      estimated: sum(mine.filter((p) => p.basis === "estimate").map((p) => p.cash)),
      franking: sum(mine.map((p) => p.frankingCredit)),
    });
  }

  return {
    asOf,
    received: { cash: receivedCash, franking: receivedFranking, grossedUp: receivedGross.plus(receivedFranking) },
    expected: {
      cash: expectedCash,
      franking: expectedFranking,
      grossedUp: expectedCash.plus(expectedFranking),
      declared: sum(payments.filter((p) => p.basis === "declared").map((p) => p.cash)),
      estimated: sum(payments.filter((p) => p.basis === "estimate").map((p) => p.cash)),
    },
    yield: ratio(pricedIncome, value),
    grossedUpYield: ratio(pricedIncome.plus(pricedFranking), value),
    yieldOnCost: ratio(expectedCash, sum(holdings.map((h) => h.costBase))),
    holdings,
    payments,
    calendar,
    notes,
  };
}

/** The first day of the month `months` after `date`'s month. */
function addMonthsToMonth(date: PlainDate, months: number): PlainDate {
  const { year, month } = dateParts(date);
  const total = year * 12 + (month - 1) + months;
  return dateFromParts(Math.floor(total / 12), (total % 12) + 1, 1);
}
