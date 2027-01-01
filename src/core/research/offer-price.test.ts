import { describe, expect, it } from "vitest";
import { offerOf, offerPrice, readOfferPrices } from "./offer-price";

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
    expect([...(await readOfferPrices([at(1), at(2)], { userAgent: "Test", fetchImpl }))]).toEqual([[at(1), { price: "9.00", perUnit: false, tradedBefore: false, direct: false }]]);
  });

  it("marks units, shares that traded before and direct listings", () => {
    const marks = (line: string) => Object.entries(offerOf([line])).flatMap(([k, v]) => (v === true ? [k] : []));
    expect(marks("We are offering 2,000,000 units at $2.60. Each unit consists of one ordinary share and one warrant.")).toEqual(["perUnit"]);
    expect(marks("On June 3, 2026, the last reported sales price of our ordinary shares on Nasdaq was $4.10.")).toEqual(["tradedBefore"]);
    expect(marks("We will buy partnership interests from its owners at $60.00 per common unit.")).toEqual([]);
    expect(marks("This is a direct listing of shares held by the registered shareholders.")).toEqual(["direct"]);
    expect(marks("Prior to this offering, there has been no public market for our common stock.")).toEqual([]);
  });
});
