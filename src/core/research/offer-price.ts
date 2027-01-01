import { fetchSecDocument } from "@/core/marketdata";
import { htmlText } from "@/core/sources/html-text";

/** What a company's shares were first sold for, from its final prospectus. */

/** The price stands on the cover. */
const COVER_LINES = 220;
const PRICE = /\b(?:initial public offering price|public offering price|offering price|price to (?:the )?public)\b(?:(?!\$|between|estimated|assum).){0,90}?(US\$|\$)[\s|]*(\d{1,4}(?:\.\d{1,4})?)(?![\d,.]*\d| ?(?:million|billion))/i;

/** As the prospectus gives it; null when its cover does not say it in a way this knows. Pure. */
export function offerPrice(lines: readonly string[]): string | null {
  for (const line of lines.slice(0, COVER_LINES)) {
    const found = PRICE.exec(line);
    if (found) return found[2]!;
  }
  return null;
}

const MOST_READ = 20;
const AT_ONCE = 4;
const BETWEEN_MS = 450;

/** Reads the covers of the first twenty prospectuses; one that cannot be read has no price. */
export async function readOfferPrices(urls: readonly string[], options: { readonly userAgent: string; readonly fetchImpl?: typeof fetch; readonly wait?: (ms: number) => Promise<void> }): Promise<Map<string, string>> {
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const prices = new Map<string, string>();
  const asked = urls.slice(0, MOST_READ);
  for (let i = 0; i < asked.length; i += AT_ONCE) {
    if (i > 0) await wait(BETWEEN_MS);
    await Promise.all(
      asked.slice(i, i + AT_ONCE).map(async (url) => {
        const html = await fetchSecDocument(options, url).catch(() => null);
        const price = html === null ? null : offerPrice(htmlText(html, url).lines);
        if (price !== null) prices.set(url, price);
      }),
    );
  }
  return prices;
}
