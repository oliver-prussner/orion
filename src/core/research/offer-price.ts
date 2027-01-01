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

export interface Offer {
  readonly price: string | null;
  /** Sold in units of a share and warrants. */
  readonly perUnit: boolean;
  /** The shares had a market price already, so this is not their first listing. */
  readonly tradedBefore: boolean;
  /** Listed without a sale by the company. */
  readonly direct: boolean;
}

/** Not the units partners hold in the business under an "Up-C" company, which every such prospectus prices too. */
const PER_UNIT = /\beach unit (consist|includ)|\boffering price\b.{0,60}\bper unit\b|\bprice per unit\b/i;
const TRADED = /\blast (reported |quoted )?(sales? |closing |trading )?price\b.{0,80}\b(our|the|common|ordinary|class|ads)|\b(closing|last) (sales? )?price of our\b/i;
const DIRECT = /\bdirect listing\b|\bnot an (underwritten )?(initial public )?offering\b/i;

/** What the cover says beside the price. Pure. */
export function offerOf(lines: readonly string[]): Offer {
  const cover = lines.slice(0, COVER_LINES);
  return { price: offerPrice(lines), perUnit: cover.some((l) => PER_UNIT.test(l)), tradedBefore: cover.some((l) => TRADED.test(l)), direct: cover.some((l) => DIRECT.test(l)) };
}

const MOST_READ = 20;
const AT_ONCE = 4;
const BETWEEN_MS = 450;

/** Reads the covers of the first twenty prospectuses; one that cannot be read has no price. */
export async function readOfferPrices(urls: readonly string[], options: { readonly userAgent: string; readonly fetchImpl?: typeof fetch; readonly wait?: (ms: number) => Promise<void> }): Promise<Map<string, Offer>> {
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const prices = new Map<string, Offer>();
  const asked = urls.slice(0, MOST_READ);
  for (let i = 0; i < asked.length; i += AT_ONCE) {
    if (i > 0) await wait(BETWEEN_MS);
    await Promise.all(
      asked.slice(i, i + AT_ONCE).map(async (url) => {
        const html = await fetchSecDocument(options, url).catch(() => null);
        if (html !== null) prices.set(url, offerOf(htmlText(html, url).lines));
      }),
    );
  }
  return prices;
}
