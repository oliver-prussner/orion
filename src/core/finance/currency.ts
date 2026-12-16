/**
 * ISO 4217 currency codes Orion supports, with their minor units (decimal places).
 * Markets in scope are ASX and US (D-012); other common codes are listed so FX and
 * foreign-listed holdings can be represented. Add codes here when needed.
 */
const MINOR_UNITS = {
  AUD: 2,
  USD: 2,
  NZD: 2,
  GBP: 2,
  EUR: 2,
  CAD: 2,
  CHF: 2,
  HKD: 2,
  SGD: 2,
  CNY: 2,
  JPY: 0,
} as const satisfies Record<string, number>;

export type CurrencyCode = keyof typeof MINOR_UNITS;

export class UnknownCurrencyError extends Error {
  constructor(code: string) {
    super(`Unknown or unsupported currency code ${JSON.stringify(code)}`);
    this.name = "UnknownCurrencyError";
  }
}

export function isCurrencyCode(code: string): code is CurrencyCode {
  return Object.hasOwn(MINOR_UNITS, code);
}

/** Validates a currency code. Codes are case-sensitive upper case, as in ISO 4217. */
export function currency(code: string): CurrencyCode {
  if (!isCurrencyCode(code)) throw new UnknownCurrencyError(code);
  return code;
}

/** Number of decimal places in the currency's smallest unit (AUD 2, JPY 0). */
export function minorUnits(code: CurrencyCode): number {
  return MINOR_UNITS[code];
}

export const SUPPORTED_CURRENCIES: readonly CurrencyCode[] = Object.keys(MINOR_UNITS) as CurrencyCode[];
