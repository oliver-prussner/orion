import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import { newestCloses } from "../newest-closes";
import { parseHoldings, readFundLists } from "./ishares-holdings";

// Made-up companies and prices, in the layout of the file read on 30 December 2026.
const HEADER = "Ticker,Name,Sector,Asset Class,Market Value,Weight (%),Notional Value,Shares,Price,Location,Exchange,Currency,FX Rate,Market Currency";
const row = (ticker: string, price: string, { exchange = "ASX - All Markets", currency = "AUD", name = `${ticker} LTD, UNITS` } = {}) => `"${ticker}","${name}","Materials","Equity","1,000.00","1.00","1,000.00","100.00","${price}","Australia","${exchange}","${currency}","1.00","AUD"`;
const file = (day: string, ...rows: string[]) => [`Fund Holdings as of,"${day}"`, HEADER, ...rows, "", '"The content is made up."'].join("\r\n");

describe("iShares' lists of ASX shares (D-175)", () => {
  it("reads the day and the ASX prices, and leaves out cash and futures", () => {
    const { on, prices } = parseHoldings(file("9-Dec-2026", row("AAA", "1,234.50"), row("1AB", "0.40"), row("AUD", "100.00", { exchange: "-" }), row("APH7", "8,000.00", { exchange: "Sydney Futures Exchange" }), row("USX", "5.00", { currency: "USD" }), row("NIL", "0.00")));
    expect(on).toBe("2026-12-09");
    expect([...prices].map(([t, p]) => [t, p.price.toString(), p.name])).toEqual([["AAA", "1234.5", "AAA LTD, UNITS"], ["1AB", "0.4", "1AB LTD, UNITS"]]);
  });

  it("refuses a file it no longer understands", () => {
    expect(() => parseHoldings("<html>Sorry</html>")).toThrow("no day");
    expect(() => parseHoldings(file("29-Dec-2026", row("AAA", "1.00")).replace(",Price,", ",Cost,"))).toThrow("no Price column");
    expect(() => parseHoldings(file("29-Dec-2026"))).toThrow("no ASX shares");
  });

  it("gives the fund it could read when the other fails", async () => {
    const fetchImpl = async (url: string) => (url.endsWith("robots.txt") ? new Response("User-agent: *\nDisallow: /*.dl$") : url.includes("IOZ_holdings") ? new Response(file("29-Dec-2026", row("AAA", "2.00")), { headers: { "content-type": "text/csv" } }) : new Response("", { status: 503 }));
    const { lists, unread } = await readFundLists({ fetchImpl });
    expect(lists.map((l) => [l.fund, l.on, l.prices.size])).toEqual([["IOZ", "2026-12-29", 1]]);
    expect(unread).toEqual([expect.stringContaining("Small Ordinaries (ISO): The site answered HTTP 503")]);
  });

  it("takes the newer price, the stored one for the same day, and flags a real disagreement", () => {
    const list = { fund: "IOZ", covers: "S&P/ASX 200", page: "https://example.com/ioz", ...parseHoldings(file("29-Dec-2026", row("NEW", "2.00"), row("SAME", "0.40"), row("ODD", "3.00"), row("OLD", "9.00"))) };
    const own = (date: string, close: string) => ({ name: "Own name", date: plainDate(date), close: toDecimal(close), provider: "eodhd" });
    const stored = new Map([["SAME", own("2026-12-29", "0.395")], ["ODD", own("2026-12-29", "2.50")], ["OLD", own("2026-12-24", "8.00")], ["LATER", own("2026-12-30", "1.00")]]);
    const { closes, notFound } = newestCloses(["NEW", "SAME", "ODD", "OLD", "LATER", "TINY"], stored, [list]);
    expect(closes.map((c) => [c.security, c.close, c.on, c.rounded, "disagree" in c])).toEqual([
      ["ASX:NEW", "2", "2026-12-29", true, false],
      ["ASX:SAME", "0.395", "2026-12-29", false, false],
      ["ASX:ODD", "2.5", "2026-12-29", false, true],
      ["ASX:OLD", "9", "2026-12-29", true, false],
      ["ASX:LATER", "1", "2026-12-30", false, false],
    ]);
    expect(notFound).toEqual(["TINY"]);
  });
});
