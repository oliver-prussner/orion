import { compareDates, isAfter, isBefore, periodLength, PeriodLengthError, standardLine, type PlainDate } from "@/core/finance";
import { ProviderError } from "./errors";
import type { CorporateAction, DateRange, FinancialStatement, FxQuote, PriceBar, ProviderId } from "./types";

/**
 * Checks an adapter's normalised output before anything else sees it
 * (CLAUDE.md §5: validate API responses at the boundary). Problems raise a
 * ProviderError of kind invalid_response rather than passing bad data on.
 */

function fail(provider: ProviderId, message: string): never {
  throw new ProviderError(provider, "invalid_response", message);
}

function checkOrderedUniqueInRange(provider: ProviderId, what: string, dates: readonly PlainDate[], range?: DateRange) {
  for (let i = 1; i < dates.length; i++) {
    const order = compareDates(dates[i - 1]!, dates[i]!);
    if (order === 0) fail(provider, `${what}: duplicate date ${dates[i]}`);
    if (order > 0) fail(provider, `${what}: dates out of order at ${dates[i]}`);
  }
  if (range) {
    for (const date of dates) {
      if (isBefore(date, range.from) || isAfter(date, range.to)) {
        fail(provider, `${what}: date ${date} is outside ${range.from} to ${range.to}`);
      }
    }
  }
}

export function validatePriceBars(provider: ProviderId, bars: readonly PriceBar[], range?: DateRange): PriceBar[] {
  checkOrderedUniqueInRange(provider, "prices", bars.map((b) => b.date), range);
  for (const bar of bars) {
    const values = [bar.open, bar.high, bar.low, bar.close, bar.adjustedClose, bar.volume];
    if (values.some((v) => v !== null && v.isNegative() && !v.isZero())) fail(provider, `prices: negative value on ${bar.date}`);
    if (bar.high && bar.low && bar.high.lessThan(bar.low)) fail(provider, `prices: high below low on ${bar.date}`);
  }
  return [...bars];
}

export function validateFxQuotes(provider: ProviderId, quotes: readonly FxQuote[], range?: DateRange): FxQuote[] {
  checkOrderedUniqueInRange(provider, "fx", quotes.map((q) => q.date), range);
  for (const q of quotes) {
    if (q.base === q.quote) fail(provider, `fx: base and quote are both ${q.base}`);
    if (!q.rate.isPositive() || q.rate.isZero()) fail(provider, `fx: non-positive rate on ${q.date}`);
  }
  return [...quotes];
}

export function validateStatements(provider: ProviderId, statements: readonly FinancialStatement[]): FinancialStatement[] {
  for (const s of statements) {
    if (isAfter(s.periodStart, s.periodEnd)) fail(provider, `statement ${s.fiscalPeriod}: period starts after it ends`);
    if (!s.unit.isPositive() || s.unit.isZero()) fail(provider, `statement ${s.fiscalPeriod}: unit must be positive`);
    if (s.lineItems.some((li) => li.label.trim() === "")) fail(provider, `statement ${s.fiscalPeriod}: line item without a label`);
    if (s.type !== "balance_sheet") {
      try {
        const length = periodLength(s.periodStart, s.periodEnd);
        if (length !== s.periodLength) fail(provider, `statement ${s.fiscalPeriod}: dates make it ${length}, not ${s.periodLength}`);
      } catch (error) {
        if (error instanceof PeriodLengthError) fail(provider, `statement ${s.fiscalPeriod}: ${error.message}`);
        throw error;
      }
    }
    const codes = new Set<string>();
    for (const li of s.lineItems) {
      if (li.code === null) continue;
      const line = standardLine(li.code);
      if (!line) fail(provider, `statement ${s.fiscalPeriod}: unknown line code ${li.code}`);
      if (line.statement !== s.type) fail(provider, `statement ${s.fiscalPeriod}: ${li.code} belongs on the ${line.statement} statement`);
      if (codes.has(li.code)) fail(provider, `statement ${s.fiscalPeriod}: ${li.code} appears twice`);
      codes.add(li.code);
    }
  }
  return [...statements];
}

export function validateCorporateActions(provider: ProviderId, actions: readonly CorporateAction[], range?: DateRange): CorporateAction[] {
  for (const a of actions) {
    if (range && (isBefore(a.exDate, range.from) || isAfter(a.exDate, range.to))) {
      fail(provider, `corporate action: ex-date ${a.exDate} is outside the requested range`);
    }
    if (a.type === "dividend") {
      if (!a.amount.isPositive() || a.amount.isZero()) fail(provider, `dividend on ${a.exDate}: amount must be positive`);
      if (a.frankingPercent && (a.frankingPercent.isNegative() || a.frankingPercent.greaterThan(100))) {
        fail(provider, `dividend on ${a.exDate}: franking must be 0 to 100%`);
      }
      if (a.payDate && isBefore(a.payDate, a.exDate)) fail(provider, `dividend on ${a.exDate}: paid before ex-date`);
    } else if (a.from.lessThanOrEqualTo(0) || a.to.lessThanOrEqualTo(0)) {
      fail(provider, `split on ${a.exDate}: ratio must be positive`);
    }
  }
  return [...actions];
}
