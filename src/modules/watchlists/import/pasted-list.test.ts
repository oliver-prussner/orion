import { describe, expect, it } from "vitest";
import { parsePastedList, PastedListError } from "./pasted-list";

describe("parsePastedList", () => {
  it("reads code and name per line, skipping headings and repeats", () => {
    const entries = parsePastedList("Code Company\nAAA Alpha Example\nbbb\tBeta Example Ltd\nCCC, Gamma ETF\nAAA Alpha again\n\n", "ASX");
    expect(entries.map((e) => [e.exchange, e.code, e.name])).toEqual([
      ["ASX", "AAA", "Alpha Example"],
      ["ASX", "BBB", "Beta Example Ltd"],
      ["ASX", "CCC", "Gamma ETF"],
    ]);
  });

  it("takes EXCHANGE:CODE for listings off the default exchange", () => {
    expect(parsePastedList("nasdaq:zzz Zed Inc\nNYSE:ZZ.B", "ASX").map((e) => `${e.exchange}:${e.code}:${e.name}`)).toEqual(["NASDAQ:ZZZ:Zed Inc", "NYSE:ZZ.B:null"]);
  });

  it("refuses unknown exchanges, bad codes and empty input", () => {
    expect(() => parsePastedList("LSE:AAA", "ASX")).toThrow(PastedListError);
    expect(() => parsePastedList("NASDAQ:A1", "ASX")).toThrow(/not a valid NASDAQ code/);
    expect(() => parsePastedList("TOOLONGCODE", "ASX")).toThrow(/not a valid ASX code/);
    expect(() => parsePastedList("  \n ", "ASX")).toThrow(/at least one/);
    expect(() => parsePastedList("Code ETF", "ASX")).toThrow(/No codes/);
  });
});
