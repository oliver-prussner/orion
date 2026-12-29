import { crc32, deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import { dayToDate, epochDay, failsHalfOf, failsHalvesToTry, fetchFailsCloses, parseFailsLine, previousWeekday } from "./sec-fails-prices";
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

/** A zip with one file, as SEC publishes. */
function zipOf(text: string): Buffer {
  const [name, raw] = [Buffer.from("cnsfails202611b"), Buffer.from(text)];
  const data = deflateRawSync(raw);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc32(raw), 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(raw.length, 24);
  central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(local.length + name.length + data.length, 16);
  return Buffer.concat([local, name, data, central, name, end]);
}

describe("the newest closes in SEC's files (D-156)", () => {
  const FILE = "SETTLEMENT DATE|CUSIP|SYMBOL|QUANTITY (FAILS)|DESCRIPTION|PRICE\r\n20261127|1|AAA|5|A CO|12.5\r\n20261130|1|AAA|5|A CO|11.25\r\n20261120|2|BRK.B|5|B CO|.0512\r\nTrailer record count 3\r\n";

  it("names the files that could be out and not read, newest first, over a year end", () => {
    expect([failsHalfOf(plainDate("2026-11-15")), failsHalfOf(plainDate("2026-11-16"))]).toEqual(["202611a", "202611b"]);
    expect(failsHalvesToTry(plainDate("2027-01-10"), plainDate("2026-11-27"))).toEqual(["202701a", "202612b", "202612a"]);
    expect(failsHalvesToTry(plainDate("2027-01-10"), null)).toHaveLength(5);
    expect(failsHalvesToTry(plainDate("2027-01-10"), plainDate("2027-01-08"))).toEqual([]);
  });

  it("unzips a file and keeps each symbol's newest close, looking in both folders", async () => {
    const asked: string[] = [];
    const fetchImpl = async (url: string) => {
      asked.push(url);
      return url.includes("/other/") ? new Response(new Uint8Array(zipOf(FILE))) : new Response("", { status: 404 });
    };
    // 30 November 2026 is a Monday, so its close is Friday's.
    expect([...(await fetchFailsCloses({ userAgent: "test", fetchImpl }, "202611b"))!]).toEqual([
      ["AAA", { close: "11.2500", on: "2026-11-27" }],
      ["BRKB", { close: "0.0512", on: "2026-11-19" }],
    ]);
    expect(asked).toHaveLength(2);
  });

  it("gives nothing for a file not out yet, and refuses one it cannot read", async () => {
    const answer = (body: BodyInit, status = 200) => fetchFailsCloses({ userAgent: "test", fetchImpl: async () => new Response(body, { status }) }, "202611b");
    expect(await answer("", 403)).toBeNull();
    await expect(answer("<html>")).rejects.toThrow("not a zip");
    await expect(answer(new Uint8Array(zipOf("a new layout")))).rejects.toThrow("no line");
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
