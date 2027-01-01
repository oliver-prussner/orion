import { describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import { ProviderError } from "../errors";
import { InMemoryRawResponseStore } from "../raw-store";
import { asicShortPositionsUrl, latestAsicShortPositions, parseAsicShortPositions, recentWeekdays } from "./asic-short-positions";

// Layout recorded from ASIC's file for 14 December 2026 (provider evaluation part "asic");
// the rows below are made up.
const CSV = [
  "Product,Product Code,Reported Short Positions,Total Product in Issue,% of Total Product in Issue Reported as Short Positions",
  "ALPHA MINING LTD ORDINARY,AAA,181029,524226804,.03453257",
  '"BETA, GAMMA HOLDINGS FPO",BBB,78614524,608408009,12.9213493',
  "",
].join("\r\n");

describe("parseAsicShortPositions", () => {
  it("reads every row with exact decimals", () => {
    const rows = parseAsicShortPositions({ body: CSV });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ code: "AAA", product: "ALPHA MINING LTD ORDINARY" });
    expect(rows[0]!.percent.toString()).toBe("0.03453257");
    expect(rows[1]!.product).toBe("BETA, GAMMA HOLDINGS FPO");
    expect(rows[1]!.reportedShort.toString()).toBe("78614524");
  });

  it("reads a percentage that ends in a point, and passes over a product with none in issue", () => {
    const rows = parseAsicShortPositions({ body: [...CSV.split("\r\n").slice(0, 2), "ALPHA BOND 15-SEP-36,ALPHQ,100,100,100.", "ALPHA NOTES,ALPPM,10,0,-"].join("\r\n") });
    expect(rows.map((r) => [r.code, r.percent.toString()])).toEqual([["AAA", "0.03453257"], ["ALPHQ", "100"]]);
  });

  it("rejects a changed header or a bad value", () => {
    expect(() => parseAsicShortPositions({ body: "Code,Short\nAAA,1" })).toThrow(ProviderError);
    expect(() => parseAsicShortPositions({ body: CSV.replace("12.9213493", "n/a") })).toThrow(/bad percentage/);
    expect(() => parseAsicShortPositions({ body: CSV.split("\r\n")[0]! })).toThrow(/no rows/);
  });
});

describe("recentWeekdays", () => {
  it("skips weekends, newest first", () => {
    // 2026-12-21 is a Monday.
    expect(recentWeekdays(plainDate("2026-12-21"), 3)).toEqual(["2026-12-18", "2026-12-17", "2026-12-16"]);
  });
});

describe("latestAsicShortPositions", () => {
  it("skips days not yet published and stores the first file found", async () => {
    const requested: string[] = [];
    const fetchImpl = async (url: string) => {
      requested.push(url);
      return url === asicShortPositionsUrl(plainDate("2026-12-16")) ? new Response(CSV, { status: 200, headers: { "content-type": "text/csv" } }) : new Response("missing", { status: 404 });
    };
    const store = new InMemoryRawResponseStore();
    const result = await latestAsicShortPositions({ store, fetchImpl }, plainDate("2026-12-21"));
    expect(result?.data.tradeDate).toBe("2026-12-16");
    expect(result?.data.positions).toHaveLength(2);
    expect(result?.licence).toBe("redistributable");
    expect(requested).toHaveLength(3);
  });

  it("returns null when no recent file exists", async () => {
    const store = new InMemoryRawResponseStore();
    const result = await latestAsicShortPositions({ store, fetchImpl: async () => new Response("missing", { status: 404 }) }, plainDate("2026-12-21"), 2);
    expect(result).toBeNull();
  });
});
