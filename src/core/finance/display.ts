import type { Decimal } from "./decimal";

/** Figures as text for the screen. Exact decimals in, no float conversion. */

/** 12345.6 -> "12,345.60". */
export function groupDigits(value: Decimal, places: number): string {
  const [whole, fraction] = value.toFixed(places).split(".");
  const sign = whole!.startsWith("-") ? "-" : "";
  const digits = whole!.replace("-", "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}${digits}${fraction ? `.${fraction}` : ""}`;
}

/** A fraction as a signed percentage with a real minus sign: 0.1234 -> "+12.3%". One that rounds to nothing has no sign: "0.0%". */
export function signedPercent(fraction: Decimal, places = 1): string {
  const percent = fraction.times(100).toDecimalPlaces(places);
  return `${percent.isZero() ? "" : percent.isNegative() ? "\u2212" : "+"}${groupDigits(percent.abs(), places)}%`;
}

/** A gain or loss in whole dollars: "+$6,404", "\u2212$467", "$0". */
export function signedDollars(amount: Decimal): string {
  const text = `$${groupDigits(amount.abs(), 0)}`;
  return text === "$0" ? text : `${amount.isNegative() ? "\u2212" : "+"}${text}`;
}

const SYMBOLS: Readonly<Record<string, string>> = { AUD: "$", USD: "US$" };

/** A share price with its currency: "$15.94", "US$407.20", "GBP 3.10". A valuation can be below zero: "\u2212$6.26". */
export function priceText(price: Decimal, currency: string, places = 2): string {
  const text = `${SYMBOLS[currency] ?? `${currency} `}${groupDigits(price.abs(), places)}`;
  return price.isNegative() && !price.toDecimalPlaces(places).isZero() ? `\u2212${text}` : text;
}

/** A price as it was traded, set or paid, keeping the part-cents that priceText rounds away: "$10.50", "$0.045". */
export function exactPriceText(price: Decimal, currency: string): string {
  return priceText(price, currency, Math.min(Math.max(price.decimalPlaces(), 2), 4));
}
