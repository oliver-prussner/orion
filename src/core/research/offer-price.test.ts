import { describe, expect, it } from "vitest";
import { offerPrice, readOfferPrices } from "./offer-price";

// Made-up prospectuses.
describe("offerPrice", () => {
  it("finds the price in a sentence and in the cover's table", () => {
    expect(offerPrice(["12,000,000 shares", "This is an initial public offering of Made Up Inc. The initial public offering price per share is $17.00."])).toBe("17.00");
    expect(offerPrice(["| Per share | Total", "Initial public offering price | $ | 18.50 | $ | 222,000,000"])).toBe("18.50");
  });

  it("takes no total, range or assumed price for it", () => {
    expect(offerPrice(["Initial public offering price | $222,000,000", "The public offering price is estimated at between $15.00 and $17.00."])).toBeNull();
    expect(offerPrice(["We assume an initial public offering price; proceeds are $200 million."])).toBeNull();
  });

  it("leaves out a prospectus that cannot be read", async () => {
    const at = (n: number) => `https://www.sec.gov/Archives/edgar/data/1/${n}/p.htm`;
    const fetchImpl = (async (url: string) => (url === at(1) ? new Response("<p>The initial public offering price is $9.00 per share.</p>") : new Response("", { status: 404 }))) as unknown as typeof fetch;
    expect([...(await readOfferPrices([at(1), at(2)], { userAgent: "Test", fetchImpl }))]).toEqual([[at(1), "9.00"]]);
  });
});
