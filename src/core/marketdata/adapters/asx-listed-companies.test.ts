import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SECTORS } from "@/core/db/schema";
import { ProviderError } from "../errors";
import { gicsSectorForIndustryGroup, parseAsxListedCompanies } from "./asx-listed-companies";

// First and last rows of the real file, recorded by provider evaluation part "asx" on 2026-12-19.
const excerpt = readFileSync(new URL("./fixtures/asx-listed-companies-excerpt.csv", import.meta.url), "utf8");

describe("parseAsxListedCompanies", () => {
  it("reads the title and one row per company", () => {
    const list = parseAsxListedCompanies({ body: excerpt }, 1);
    expect(list.title).toBe("ASX listed companies as at Sun Dec 20 02:05:18 AEDT 2026");
    expect(list.companies).toHaveLength(5);
    expect(list.companies[2]).toEqual({ name: "333D LIMITED", code: "T3D", industryGroup: "Commercial & Professional Services" });
  });

  it("handles quotes and commas inside names, skips repeats and blank lines", () => {
    const body = 'Title\r\n\r\nCompany name,ASX code,GICS industry group\r\n"ALPHA, THE ""FIRST"" LTD","AAA","Food, Beverage & Tobacco"\r\n"ALPHA AGAIN","AAA","Banks"\r\n\r\n';
    expect(parseAsxListedCompanies({ body }, 1).companies).toEqual([{ name: 'ALPHA, THE "FIRST" LTD', code: "AAA", industryGroup: "Food, Beverage & Tobacco" }]);
  });

  it("refuses a file without the header, with bad rows, or too short to be the whole list", () => {
    expect(() => parseAsxListedCompanies({ body: "<html>maintenance</html>" })).toThrow(ProviderError);
    expect(() => parseAsxListedCompanies({ body: 'T\n\nCompany name,ASX code,GICS industry group\n"A LTD","a!","Banks"' }, 1)).toThrow(/bad ASX code/);
    expect(() => parseAsxListedCompanies({ body: 'T\n\nCompany name,ASX code,GICS industry group\n"A LTD","AAA"' }, 1)).toThrow(/3 fields/);
    expect(() => parseAsxListedCompanies({ body: excerpt })).toThrow(/only 5 companies/);
  });
});

describe("gicsSectorForIndustryGroup", () => {
  it("maps every industry group in the recorded file to its sector", () => {
    const groups: [string, string | null][] = [
      ["Automobiles & Components", "Consumer Discretionary"],
      ["Banks", "Financials"],
      ["Capital Goods", "Industrials"],
      ["Commercial & Professional Services", "Industrials"],
      ["Consumer Discretionary Distribution & Retail", "Consumer Discretionary"],
      ["Consumer Durables & Apparel", "Consumer Discretionary"],
      ["Consumer Services", "Consumer Discretionary"],
      ["Consumer Staples Distribution & Retail", "Consumer Staples"],
      ["Energy", "Energy"],
      ["Equity Real Estate Investment Trusts (REITs)", "Real Estate"],
      ["Financial Services", "Financials"],
      ["Food, Beverage & Tobacco", "Consumer Staples"],
      ["Health Care Equipment & Services", "Health Care"],
      ["Household & Personal Products", "Consumer Staples"],
      ["Insurance", "Financials"],
      ["Materials", "Materials"],
      ["Media & Entertainment", "Communication Services"],
      ["Pharmaceuticals, Biotechnology & Life Sciences", "Health Care"],
      ["Real Estate Management & Development", "Real Estate"],
      ["Semiconductors & Semiconductor Equipment", "Information Technology"],
      ["Software & Services", "Information Technology"],
      ["Technology Hardware & Equipment", "Information Technology"],
      ["Telecommunication Services", "Communication Services"],
      ["Transportation", "Industrials"],
      ["Utilities", "Utilities"],
      ["Not Applic", null],
      ["Class Pend", null],
    ];
    for (const [group, sector] of groups) {
      expect(gicsSectorForIndustryGroup(group), group).toBe(sector);
      if (sector) expect(SECTORS).toContain(sector);
    }
    expect(gicsSectorForIndustryGroup("  software and services ")).toBe("Information Technology");
  });
});
