import { describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import { ProviderError } from "../errors";
import { parseSecIndustry, parseSecSubmissions } from "./sec-filings";

// A made-up company in the shape EDGAR's submissions endpoint returns.
const body = JSON.stringify({
  cik: "0000999999",
  name: "EXAMPLE CORP",
  filings: {
    recent: {
      accessionNumber: ["0000999999-27-000010", "0000999999-27-000009", "0000999999-26-000120"],
      filingDate: ["2027-02-03", "2027-01-30", "2026-11-01"],
      reportDate: ["2027-02-01", "2026-12-31", ""],
      acceptanceDateTime: ["2027-02-03T16:05:12.000Z", "2027-01-30T21:00:00.000Z", ""],
      form: ["4", "8-K", "10-Q"],
      items: ["", "2.02,9.01", ""],
      primaryDocument: ["xslF345X05/form4.xml", "ex-8k.htm", "q3.htm"],
      primaryDocDescription: ["FORM 4", "8-K", ""],
    },
  },
});

describe("parseSecSubmissions", () => {
  it("reads filings newest first with items, dates and document links", () => {
    const filings = parseSecSubmissions({ body });
    expect(filings.map((f) => [f.form, f.filingDate, f.reportDate, f.items])).toEqual([
      ["4", "2027-02-03", "2027-02-01", []],
      ["8-K", "2027-01-30", "2026-12-31", ["2.02", "9.01"]],
      ["10-Q", "2026-11-01", null, []],
    ]);
    expect(filings[1]!.url).toBe("https://www.sec.gov/Archives/edgar/data/999999/000099999927000009/ex-8k.htm");
    expect(filings[0]!.acceptedAt!.toISOString()).toBe("2027-02-03T16:05:12.000Z");
    expect(filings[2]!.acceptedAt).toBeNull();
    expect(filings[2]!.description).toBeNull();
  });

  it("keeps only filings since a date", () => {
    expect(parseSecSubmissions({ body }, plainDate("2027-01-30")).map((f) => f.form)).toEqual(["4", "8-K"]);
  });

  it("refuses responses it cannot read", () => {
    expect(() => parseSecSubmissions({ body: "<html>" })).toThrow(ProviderError);
    expect(() => parseSecSubmissions({ body: JSON.stringify({ cik: 1, filings: { recent: { accessionNumber: ["a"], filingDate: [], form: ["4"] } } }) })).toThrow(/length/);
  });
});

describe("parseSecIndustry", () => {
  it("reads the SIC code and its name", () => {
    expect(parseSecIndustry({ body: JSON.stringify({ cik: "0000999999", sic: "3571", sicDescription: "Electronic Computers", filings: {} }) })).toEqual({
      sic: "3571",
      description: "Electronic Computers",
    });
  });

  it("pads a three-digit code and accepts a number", () => {
    expect(parseSecIndustry({ body: JSON.stringify({ sic: 100 }) })).toEqual({ sic: "0100", description: null });
  });

  it("gives null when EDGAR has no industry", () => {
    expect(parseSecIndustry({ body: JSON.stringify({ sic: "", sicDescription: "" }) })).toBeNull();
    expect(parseSecIndustry({ body: JSON.stringify({}) })).toBeNull();
  });

  it("rejects a body that is not JSON", () => {
    expect(() => parseSecIndustry({ body: "<html>" })).toThrow(ProviderError);
  });
});
