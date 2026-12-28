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
  const plain = text.replace(/\s*\[C\d{1,4}\]/g, "").replace(/\s+/g, " ").trim();
  return plain.split(/(?<=[.!?])\s+(?=[A-Z])/).slice(0, sentences).join(" ");
}

/** Highest opportunity score first; companies without one keep their order, after the rest. */
export function orderByOpportunity<T>(items: readonly T[], score: (item: T) => Decimal | null): T[] {
  return items
    .map((item, i) => ({ item, i, k: score(item) }))
    .sort((a, b) => (a.k && b.k ? b.k.comparedTo(a.k) || a.i - b.i : a.k ? -1 : b.k ? 1 : a.i - b.i))
    .map((x) => x.item);
}
