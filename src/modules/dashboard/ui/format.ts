import type { Decimal } from "@/core/finance";

/** 12345.6 -> "12,345.60" (display only; no arithmetic). */
export function grouped(value: Decimal, places: number): string {
  const [whole, fraction] = value.toFixed(places).split(".");
  const sign = whole!.startsWith("-") ? "-" : "";
  const digits = whole!.replace("-", "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}${digits}${fraction ? `.${fraction}` : ""}`;
}

/** A fraction as a signed percentage: 0.1234 -> "+12.3%", with a real minus sign. */
export function percent(fraction: Decimal, places = 1): string {
  const text = fraction.times(100).toFixed(places).replace("-", "\u2212");
  return `${fraction.isPositive() && !fraction.isZero() ? "+" : ""}${text}%`;
}

/** Text colour class for a gain or loss. */
export function tone(value: Decimal): string {
  if (value.isZero()) return "";
  return value.isNegative() ? "text-negative" : "text-positive";
}
