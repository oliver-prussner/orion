import { describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import { fetchSecDailyIndex, parseSecDailyIndex, secDailyIndexUrl } from "./sec-daily-index";

// Layout of EDGAR's form index, with made-up companies.
const index = (rows: string[]) =>
  ["Description:           Daily Index of EDGAR Dissemination Feed by Form Type", "Last Data Received:    Dec 23, 2026", "", "Form Type   Company Name                                                  CIK         Date Filed  File Name", "-".repeat(150), ...rows, ""].join("\n");
const row = (form: string, name: string, cik: string, accession: string) => `${form.padEnd(12)}${name.padEnd(62)}${cik.padEnd(12)}20261223    edgar/data/${cik}/${accession}.txt         `;

describe("SEC daily index", () => {
  it("builds the address from the day's quarter", () => {
    expect(secDailyIndexUrl(plainDate("2026-12-23"))).toBe("https://www.sec.gov/Archives/edgar/daily-index/2026/QTR4/form.20261223.idx");
    expect(secDailyIndexUrl(plainDate("2027-01-04"))).toContain("/2027/QTR1/form.20270104.idx");
  });
  it("reads each row, form types with spaces included", () => {
    expect(parseSecDailyIndex(index([row("4", "MADE-UP CORP /DE/", "1234", "0001234567-26-000001"), row("SC 13D/A", "OTHER INC", "99", "0001234567-26-000002")]))).toEqual([
      { form: "4", cik: "1234", filedOn: "2026-12-23", accessionNumber: "0001234567-26-000001", url: "https://www.sec.gov/Archives/edgar/data/1234/0001234567-26-000001.txt" },
      { form: "SC 13D/A", cik: "99", filedOn: "2026-12-23", accessionNumber: "0001234567-26-000002", url: "https://www.sec.gov/Archives/edgar/data/99/0001234567-26-000002.txt" },
    ]);
  });
  it("fails on a changed layout instead of returning nothing", () => {
    expect(() => parseSecDailyIndex("<html>")).toThrow(/no table/);
    expect(() => parseSecDailyIndex(index(["4 | MADE-UP | 1234"]))).toThrow(/0 of 1/);
  });
  it("says there is no index when SEC refuses the file, and reports other failures", async () => {
    const answer = (status: number) => ({ userAgent: "test", fetchImpl: (async () => new Response("", { status })) as typeof fetch });
    expect(await fetchSecDailyIndex(answer(403), plainDate("2026-12-25"))).toBeNull();
    await expect(fetchSecDailyIndex(answer(503), plainDate("2026-12-23"))).rejects.toThrow(/503/);
  });
});
