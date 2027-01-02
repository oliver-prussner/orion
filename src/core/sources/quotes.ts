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

/** Whether the number is printed in the quote, whatever its commas and sign. */
export function numberInQuote(quote: string, value: Decimal): boolean {
  return (quote.replace(/(\d),(?=\d{3})/g, "$1").match(/\d+(?:\.\d+)?/g) ?? []).some((n) => toDecimal(n).equals(value.abs()));
}
