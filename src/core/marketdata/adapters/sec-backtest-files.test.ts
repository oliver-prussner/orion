import { describe, expect, it } from "vitest";
import { dayToDate, epochDay, parseFailsLine, previousWeekday } from "./sec-fails-prices";
import { issuerSymbol, parseSecDate, readInsiderOwners, readInsiderPurchases, readInsiderSubmissions } from "./sec-form345";

describe("SEC fails-to-deliver prices", () => {
  it("dates the price to the weekday before settlement and keeps it exact", () => {
    // 2024-01-08 is a Monday, so the close is Friday's.
    const row = parseFailsLine("20240108|123456789|BRK.B|1200|EXAMPLE | CO CL B|363.4");
    expect(row).toEqual({ cusip: "123456789", symbol: "BRKB", day: epochDay("2024-01-05"), price: 3_634_000 });
    expect(dayToDate(previousWeekday(epochDay("2024-01-10")))).toBe("2024-01-09");
    expect(parseFailsLine("20240109|1|A|5|A CO|.0512")?.price).toBe(512);
  });

  it("skips the header, the trailer and rows without a price", () => {
    for (const line of ["SETTLEMENT DATE|CUSIP|SYMBOL|QUANTITY (FAILS)|DESCRIPTION|PRICE", "20240109|1|A|5|A CO|.", "Trailer record count 5", "20240109|1|A|5|A CO|0.00", ""]) expect(parseFailsLine(line)).toBeNull();
  });
});

describe("SEC insider data sets", () => {
  it("reads dates and tickers as filers type them", () => {
    expect(parseSecDate("05-MAR-2019")).toBe("2019-03-05");
    expect(parseSecDate("2019-03-05")).toBeNull();
    expect(["NYSE: BRK.B", "(abc)", "GOOG, GOOGL", "NASDAQ:XYZ", "NONE", "N/A", ""].map(issuerSymbol)).toEqual(["BRKB", "ABC", "GOOG", "XYZ", null, null, null]);
  });

  it("adds up on-market purchases by directors and officers", async () => {
    const subs = await readInsiderSubmissions(["ACCESSION_NUMBER\tFILING_DATE\tDOCUMENT_TYPE\tISSUERCIK\tISSUERTRADINGSYMBOL", "a-1\t05-MAR-2019\t4\t0000012345\tabc"]);
    expect(subs).toEqual([{ accession: "a-1", filedOn: "2019-03-05", cik: "12345", symbol: "ABC", form: "4" }]);
    const owners = await readInsiderOwners(["ACCESSION_NUMBER\tRPTOWNERCIK\tRPTOWNER_RELATIONSHIP", "a-1\t9\tDirector", "a-1\t10\tOfficer", "a-2\t11\tTenPercentOwner"]);
    expect([...owners]).toEqual([["a-1", "9"]]);
    const buys = await readInsiderPurchases(["ACCESSION_NUMBER\tTRANS_CODE\tTRANS_SHARES\tTRANS_PRICEPERSHARE", "a-1\tP\t100\t2.5", "a-1\tP\t50\t3", "a-1\tS\t10\t3", "a-2\tP\t10\t"]);
    // 100 x 2.50 + 50 x 3 = 400.
    expect([buys.size, buys.get("a-1")!.shares.toString(), buys.get("a-1")!.valueUsd.toString()]).toEqual([1, "150", "400"]);
    await expect(readInsiderPurchases(["ACCESSION_NUMBER\tTRANS_CODE"])).rejects.toThrow(/TRANS_SHARES/);
  });
});
