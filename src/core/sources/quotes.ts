import { toDecimal, type Decimal } from "@/core/finance";
import type { FetchLike } from "./check-url";
import { ReportReadError } from "./polite-fetch";
import { quotesMissingFromReport } from "./report-pages";
import { quotesMissingFromPage } from "./web-page";

/**
 * Checks Claude's quotes against the page they are said to come from (D-192):
 * Orion opens the page or report itself, so a quote that is not there, or a
 * page nobody can open, never becomes a record. Throws ReportReadError when
 * the page cannot be read.
 */
export async function quotesNotFound(url: string, quotes: readonly string[], options: { fetchImpl?: FetchLike; secUserAgent?: string } = {}): Promise<string[]> {
  if (/\.pdf$/i.test(new URL(url).pathname)) return quotesMissingFromReport(url, quotes, options.fetchImpl);
  try {
    return await quotesMissingFromPage(url, quotes, options);
  } catch (error) {
    if (error instanceof ReportReadError && error.message.startsWith("This is a PDF")) return quotesMissingFromReport(url, quotes, options.fetchImpl);
    throw error;
  }
}

const SCALES: Record<string, number> = { billion: 1e9, bn: 1e9, b: 1e9, million: 1e6, mn: 1e6, m: 1e6 };
const scaleWord = "(billion|bn|b|million|mn|m)(?![a-z])";

/**
 * Whether the number is printed in the quote, whatever its commas and sign.
 * With a unit in millions or billions, a number printed with the other word
 * counts too: "$1.39 billion" holds 1390 when the unit is "US$ million". In a
 * range, "1.39 to 1.44 billion", the word belongs to both ends.
 */
export function numberInQuote(quote: string, value: Decimal, unit = ""): boolean {
  const text = quote.replace(/(\d),(?=\d{3})/g, "$1").toLowerCase();
  const wanted = new RegExp(`(?<![a-z])${scaleWord}`).exec(unit.toLowerCase())?.[1];
  const found = [...text.matchAll(new RegExp(`(\\d+(?:\\.\\d+)?)(?:\\s*${scaleWord})?(?=(\\s*(?:-|–|—|to|and)\\s*(?:a\\$|us\\$|\\$)?\\s*\\d+(?:\\.\\d+)?\\s*${scaleWord})?)`, "g"))];
  return found.some(([, number, own, , ofRange]) => {
    const printed = toDecimal(number!);
    const scaled = (scale: string) => wanted !== undefined && printed.times(SCALES[scale]!).equals(value.abs().times(SCALES[wanted]!));
    // "$1.39 billion" is not 1.39 million.
    if (own && wanted) return scaled(own);
    return printed.equals(value.abs()) || (ofRange !== undefined && scaled(ofRange));
  });
}
