import { withoutClaimMarks } from "@/core/research/factor-words";
import { priceChange, priceStanding, type Decimal, type PriceCases, type PriceStanding } from "@/core/finance";

/** The words on a company's Overview. Pure. */

const STANDINGS: Record<PriceStanding, string> = {
  below_bad: "Cheaper than even the bad case. Check that the valuation is still right.",
  cheap: "Below what it looks worth.",
  fair: "Close to what it looks worth.",
  dear: "Above what it looks worth.",
  above_good: "Dearer than even the good case.",
};

const SHORT: Record<PriceStanding, string> = { below_bad: "Below the bad case", cheap: "Looks cheap", fair: "Fairly priced", dear: "Looks dear", above_good: "Above the good case" };

/** The same, in two or three words, for a row in a list. */
export function standingWords(price: Decimal, cases: PriceCases): string {
  return SHORT[priceStanding(price, cases)];
}

/** One or two short sentences on whether the price is right. */
export function priceWords(price: Decimal, cases: PriceCases, buyBelow: Decimal | null): string {
  const standing = STANDINGS[priceStanding(price, cases)];
  if (!buyBelow) return standing;
  const change = priceChange(price, buyBelow).fraction;
  if (!change.isNegative()) return `${standing} It is at or below your buy price.`;
  const percent = change.abs().times(100).toFixed(0);
  return `${standing} It would need to fall ${percent === "0" ? "less than 1" : percent}% to reach your buy price.`;
}

/** The opening sentences of a research summary, without its [C1] claim markers. */
export function opening(text: string, sentences = 2): string {
  const plain = withoutClaimMarks(text).replace(/\s+/g, " ").trim();
  return plain.split(/(?<=[.!?])\s+(?=[A-Z])/).slice(0, sentences).join(" ");
}
