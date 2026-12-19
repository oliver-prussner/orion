import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ProviderError } from "../errors";
import { cashRateChanges, parseRbaSeries } from "./rba-cash-rate";

// Layout as in the RBA's statistical table CSVs (Title, Units, Series ID rows, dd-Mon-yyyy rows); made-up rates.
const CSV = [
  "F1 INTEREST RATES AND YIELDS - MONEY MARKET",
  "Title,Cash Rate Target,Interbank Overnight Cash Rate",
  "Units,Per cent,Per cent",
  "Series ID,FIRMMCRTD,FIRMMCRID",
  "01-Feb-2027,4.10,4.09",
  "02-Feb-2027,4.10,",
  "17-Feb-2027,3.85,3.84",
  "18-Feb-2027,3.85,3.85",
  "",
].join("\n");

describe("RBA cash rate target", () => {
  it("reads one series by id, skipping blank cells", () => {
    const points = parseRbaSeries({ body: CSV }, "FIRMMCRID");
    expect(points.map((p) => [p.date, p.value.toString()])).toEqual([
      ["2027-02-01", "4.09"],
      ["2027-02-17", "3.84"],
      ["2027-02-18", "3.85"],
    ]);
  });

  it("finds each change with the old and new rate", () => {
    const changes = cashRateChanges(parseRbaSeries({ body: CSV }, "FIRMMCRTD"));
    expect(changes.map((c) => [c.date, c.from.toString(), c.to.toString()])).toEqual([["2027-02-17", "4.1", "3.85"]]);
  });

  it("fails loudly on a missing series or a bad value", () => {
    expect(() => parseRbaSeries({ body: CSV }, "NOPE")).toThrow(ProviderError);
    expect(() => parseRbaSeries({ body: CSV.replace("3.85,3.84", "n/a,3.84") }, "FIRMMCRTD")).toThrow(/bad value/);
    expect(() => parseRbaSeries({ body: "Title,X" }, "FIRMMCRTD")).toThrow(/Series ID/);
  });

  it("reads the live F1 layout (recorded excerpt of the RBA's file, 2026-12-19)", () => {
    const body = readFileSync(new URL("./fixtures/rba-f1-excerpt.csv", import.meta.url), "utf8");
    const points = parseRbaSeries({ body }, "FIRMMCRTD");
    expect(points[0]!.date).toBe("2011-01-04");
    // The newest row has no cash rate yet (published the next day) and is skipped.
    expect(points.at(-1)!.date).toBe("2026-12-17");
    expect(points.at(-1)!.value.toString()).toBe("4.85");
  });
});
