import { describe, expect, it } from "vitest";
import { buildPdf } from "./testing/build-pdf";
import { CashFlowReportReadError, normaliseFigure, parseCashFlowReportText, readCashFlowReportMarkdown, readCashFlowReportPdf } from "./cash-flow-report";

// Made-up companies and figures, laid out the way pdf.js reads lodged reports
// (text in content order, joined by spaces), as recorded on 2026-12-19.
const FIVE_B = [
  "Quarterly Activities Report Appendix 5B), comprising: directors' fees.",
  "Appendix 5B Mining exploration entity or oil and gas exploration entity quarterly cash flow report",
  "Name of entity Example Gold Limited ABN Quarter ended (“current quarter”) 11 222 333 444 31 December 2025",
  "Consolidated statement of cash flows Current quarter (3-months) $A’000 Year to date (6 months) $A’000",
  "1.9 Net cash from / (used in) operating activities (1,234) (2,468) 2. Cash flows from investing activities - -",
  "2.6 Net cash from / (used in) investing activities (56) (78) 3. Cash flows from financing activities",
  "3.10 Net cash from / (used in) financing activities - 9,000 4. Net increase / (decrease) in cash",
  "4.1 Cash and cash equivalents at beginning of period 4,000 1,000 4.2 Net cash from / (used in) operating activities (item 1.9 above) (1,234) (2,468)",
  "4.6 Cash and cash equivalents at end of period 7,710 7,710 5. Reconciliation",
  "7.5 Unused financing facilities available at quarter end - 7.6 Include in the box below",
  "8.1 Net cash from / (used in) operating activities (item 1.9) (1,234) 8.6 Total available funding (item 8.4 + item 8.5) 7,710",
  "8.7 Estimated quarters of funding available (item 8.6 divided by item 8.3) 6.2 Note: if the entity has reported",
].join(" ");

const FOUR_C = [
  "Appendix 4C (17/07/20) Page 1 ASX RELEASE 23 rd July 2026 Appendix 4C & Quarterly Activities Report for the period ended 30 th June 2026",
  "Appendix 4C Quarterly cash flow report for entities subject to Listing Rule 4.7B",
  "Name of entity Example Software Limited ABN Quarter ended (“current quarter”) 55 666 777 888 30 June 2026",
  "Consolidated statement of cash flows Current quarter $US’000 Year to date (12 months) $US’000",
  "1.9 Net cash from / (used in) operating activities (300) (2,900) Appendix 4C Quarterly cash flow report",
  "2.6 Net cash from / (used in) investing activities (12) (40) 3. Cash flows from financing activities 0 0",
  "3.10 Net cash from / (used in) financing activities 1,500 1,450 4. Net increase",
  "4.6 Cash and cash equivalents at end of period 10,050 10,050 5. Reconciliation",
  "7.5 Unused financing facilities available at quarter end 250 7.6 Include",
  "8.5 Estimated quarters of funding available (item 8.4 divided by item 8.1) 34 Note:",
].join(" ");

describe("parseCashFlowReportText", () => {
  it("reads a 5B that follows an activities report", () => {
    expect(parseCashFlowReportText(FIVE_B)).toEqual({
      form: "5B",
      quarterEnded: "2025-12-31",
      currency: "AUD",
      unit: "1000",
      cash: "7710",
      operating: "-1234",
      investing: "-56",
      financing: "0",
      unusedFacilities: "0",
      reportedQuarters: "6.2",
    });
  });

  it("reads a 4C in US dollars, not taking the release date for the quarter", () => {
    expect(parseCashFlowReportText(FOUR_C)).toEqual({
      form: "4C",
      quarterEnded: "2026-06-30",
      currency: "USD",
      unit: "1000",
      cash: "10050",
      operating: "-300",
      investing: "-12",
      financing: "1500",
      unusedFacilities: "250",
      reportedQuarters: "34",
    });
  });

  it("reads N/A quarters of funding as none", () => {
    const text = FIVE_B.replace("(item 8.6 divided by item 8.3) 6.2", "(item 8.6 divided by item 8.3) N/A");
    expect(parseCashFlowReportText(text).reportedQuarters).toBeNull();
  });

  it("names the items it could not find", () => {
    const text = FIVE_B.replace("2.6 Net cash", "2.6 Net money").replace("4.6 Cash", "4.6 Money");
    expect(() => parseCashFlowReportText(text)).toThrow("Items 2.6, 4.6 could not be read");
  });

  it("refuses a document that is neither form", () => {
    expect(() => parseCashFlowReportText("Annual report 2026 Quarter ended (x) 30 June 2026")).toThrow(CashFlowReportReadError);
  });

  it("refuses an impossible quarter end", () => {
    expect(() => parseCashFlowReportText(FIVE_B.replace("31 December 2025", "31 June 2025"))).toThrow("not a real date");
  });
});

describe("normaliseFigure", () => {
  it.each([
    ["(2,928)", "-2928"],
    ["15,372", "15372"],
    ["-", "0"],
    ["—", "0"],
    ["nil", "0"],
    ["(0)", "0"],
    ["12.5", "12.5"],
    ["-450", "-450"],
  ])("%s → %s", (printed, expected) => {
    expect(normaliseFigure(printed)).toBe(expected);
  });
});

describe("readCashFlowReportPdf", () => {
  it("reads the figures from a PDF's text in content order", async () => {
    const parts = FOUR_C.match(/.{1,90}(\s|$)/g)!.map((text, i) => ({ text: text.trim(), x: 20, y: 800 - i * 12 }));
    const draft = await readCashFlowReportPdf(buildPdf(parts));
    expect(draft).toMatchObject({ form: "4C", quarterEnded: "2026-06-30", operating: "-300", cash: "10050" });
  });
});

// The layout of a lodged 5B as the filings provider turns it into markdown (seen 2027-01-02); made-up company and figures.
const MARKDOWN = `Spending in the quarter: 1.9 Net cash from / (used in) operating activities (9,999) as Appendix 5B shows.
<!-- page 12 -->
_Rule 5.5_
## **Appendix 5B**
## **Mining exploration entity or oil and gas exploration entity quarterly cash flow report**
Name of entity Example Minerals Ltd ABN Quarter ended (“current quarter”) 11 222 333 444 30 September 2026
|**Con**|**solidated statement of cash flows**|**Current quarter**<br>**$A’000**|**Year to date**<br>**(3 months)**<br>**$A’000**|
|---|---|---|---|
|**1.9**|**Net cash from / (used in) operating**<br>**activities**|**(1,500)**|**(1,500)**|
|**2.6**|**Net cash from / (used in) investing**<br>**activities**|**(4,000)**|**(4,000)**|
|**3.10**|**Net cash from / (used in) financing**<br>|**(100)**|**(100)**|
||**activities**|||
|4.1|Cash and cash equivalents at beginning of<br>period|20,000|20,000|
|4.2|Net cash from / (used in) operating<br>activities (item 1.9 above)|(1,500)|(1,500)|
|4.5|Effect of movement in exchange rates on<br>cash held|-|-|
|**4.6**|**Cash and cash equivalents at end of**<br>**period**|**14,401**|**14,401**|
|7.5|**Unused financing facilities available at quarter end**|-|
|8.7|**Estimated quarters of funding available (item 8.6 divided by**<br>**item 8.3)**|2.75|`;

describe("readCashFlowReportMarkdown", () => {
  it("reads the form, not what the activities report says before it", () => {
    expect(readCashFlowReportMarkdown(MARKDOWN)).toEqual({ form: "5B", quarterEnded: "2026-09-30", currency: "AUD", unit: "1000", cash: "14401", operating: "-1500", investing: "-4000", financing: "-100", unusedFacilities: "0", reportedQuarters: "2.75" });
  });

  it("refuses figures that do not add up, or cannot be checked", () => {
    expect(() => readCashFlowReportMarkdown(MARKDOWN.replaceAll("14,401", "41,401"))).toThrow("do not add up");
    expect(() => readCashFlowReportMarkdown(MARKDOWN.replace("|4.1|", "|4.x|"))).toThrow("could not be checked");
    expect(() => readCashFlowReportMarkdown("Quarterly activities report. No form.")).toThrow(CashFlowReportReadError);
  });
});
