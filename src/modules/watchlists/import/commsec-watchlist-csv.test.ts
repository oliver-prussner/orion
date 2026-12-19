import { describe, expect, it } from "vitest";
import { parseCommsecWatchlistCsv, splitCsvLine, WatchlistCsvError } from "./commsec-watchlist-csv";

// Made-up codes, names and prices in CommSec's layout.
const HEADER =
  "Code,Name,Exch.,Cur.,Last,Change,Chg. %,Pre/Post,Bid,Offer,Open,High,Low,Close,Volume,Industry,Sector,Status,Notes,Exercise Price,Contract Size,Open Interest (%),Expiry,Entry Price (editable),Target Price (editable),Date Added";
const row = (code: string, name: string, entry = "", target = "", added = "07/06/2025", exch = "ASX", cur = "AUD") =>
  `${code},${name},${exch},${cur},1.5,-0.01,-0.5,,1.4,1.6,1.5,1.55,1.45,1.51,"1,013,211","Pharmaceuticals, Biotechnology & Life Sciences",Health Care,Closed,-,-,-,-,-,${entry},${target},${added}`;
const file = (...rows: string[]) => `﻿${HEADER}\r\n${rows.join("\r\n")}`;

describe("splitCsvLine", () => {
  it("keeps commas inside quotes and unescapes doubled quotes", () => {
    expect(splitCsvLine('A,"1,013,211","say ""hi""",')).toEqual(["A", "1,013,211", 'say "hi"', ""]);
  });
});

describe("parseCommsecWatchlistCsv", () => {
  it("reads code, name, entry and target prices and the date added; ignores CommSec's quote columns", () => {
    const entries = parseCommsecWatchlistCsv(file(row("AAA", "ALPHA EXAMPLE LTD", "35.13", "", "28/10/2026"), row("BBB", "BETA EXAMPLE PLC", "-", "2.10")));
    expect(entries).toEqual([
      { exchange: "ASX", code: "AAA", name: "ALPHA EXAMPLE LTD", addedOn: "2026-10-28", entryPrice: "35.13", targetPrice: null, sector: "Health Care" },
      { exchange: "ASX", code: "BBB", name: "BETA EXAMPLE PLC", addedOn: "2025-06-07", entryPrice: null, targetPrice: "2.10", sector: "Health Care" },
    ]);
  });

  it("keeps only CommSec sectors that are one of Orion's 11 sector names", () => {
    const other = row("CCC", "GAMMA EXAMPLE LTD").replace(",Health Care,", ",Not Applicable,");
    const lower = row("DDD", "DELTA EXAMPLE LTD").replace(",Health Care,", ",health  care,");
    expect(parseCommsecWatchlistCsv(file(other, lower)).map((e) => e.sector)).toEqual([null, "Health Care"]);
    const noSector = file(row("EEE", "E")).replace(",Sector,", ",Sectr,");
    expect(parseCommsecWatchlistCsv(noSector)[0]!.sector).toBeNull();
  });

  it("reads a file without a trailing newline or byte-order mark", () => {
    expect(parseCommsecWatchlistCsv(`${HEADER}\n${row("AAA", "A")}`)).toHaveLength(1);
  });

  it("accepts US listings priced in USD", () => {
    expect(parseCommsecWatchlistCsv(file(row("ZZZ", "ZED INC", "", "", "01/12/2026", "NASDAQ", "USD")))[0]).toMatchObject({ exchange: "NASDAQ", code: "ZZZ" });
  });

  it.each([
    ["headings", `Code,Name\nAAA,A`, /missing/],
    ["an empty file", HEADER, /no securities/],
    ["column count", file(`${row("AAA", "A")},extra`), /expected 26 columns/],
    ["exchange", file(row("AAA", "A", "", "", "07/06/2025", "LSE", "GBP")), /exchange "LSE"/],
    ["currency", file(row("AAA", "A", "", "", "07/06/2025", "ASX", "USD")), /priced in "USD"/],
    ["code", file(row("TOOLONGCODE", "A")), /not a valid ASX code/],
    ["price", file(row("AAA", "A", "abc")), /entry price "abc"/],
    ["zero price", file(row("AAA", "A", "0")), /entry price "0"/],
    ["date format", file(row("AAA", "A", "", "", "2025-06-07")), /DD\/MM\/YYYY/],
    ["impossible date", file(row("AAA", "A", "", "", "31/02/2025")), /not a real date/],
    ["duplicates", file(row("AAA", "A"), row("AAA", "A")), /appears twice/],
  ])("fails loudly on a bad %s", (_label, text, message) => {
    expect(() => parseCommsecWatchlistCsv(text)).toThrow(WatchlistCsvError);
    expect(() => parseCommsecWatchlistCsv(text)).toThrow(message);
  });
});
