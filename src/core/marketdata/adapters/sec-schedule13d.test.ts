import { describe, expect, it } from "vitest";
import { InMemoryRawResponseStore } from "../raw-store";
import { fetchSchedule13d, parseSchedule13d } from "./sec-schedule13d";

// Made-up holders and company, in the layout of SEC's Schedule 13D XML.
const person = (name: string, percent: string) => `<reportingPersonInfo><reportingPersonCIK>0000000009</reportingPersonCIK><reportingPersonName>${name}</reportingPersonName><aggregateAmountOwned>1000.00</aggregateAmountOwned><percentOfClass>${percent}</percentOfClass></reportingPersonInfo>`;
const xml = (people: string) => `<?xml version="1.0"?><edgarSubmission xmlns="http://www.sec.gov/edgar/schedule13D"><headerData><submissionType>SCHEDULE 13D</submissionType></headerData><formData><coverPageHeader><issuerInfo><issuerCIK>0000012345</issuerCIK><issuerName>Made-up &amp; Co</issuerName></issuerInfo></coverPageHeader><reportingPersons>${people}</reportingPersons></formData></edgarSubmission>`;

describe("Schedule 13D", () => {
  it("reads the company and the largest holder of a group", () => {
    expect(parseSchedule13d({ body: xml(person("Sample GP", "0.8") + person("Sample Fund LP", "8.9") + person("Alex Example", "8.9")) })).toEqual({ issuerCik: "12345", issuerName: "Made-up & Co", holder: "Sample Fund LP", percent: "8.9" });
  });

  it("refuses other documents and unclear percentages", () => {
    expect(() => parseSchedule13d({ body: "<html></html>" })).toThrow(/not a Schedule 13D/);
    expect(() => parseSchedule13d({ body: xml(person("Sample Fund", "about 9")) })).toThrow(/no percentage/);
  });

  it("fetches the XML beside the styled copy", async () => {
    let asked = "";
    const fetchImpl = async (url: string | URL | Request) => ((asked = String(url)), new Response(xml(person("Sample Fund", "5.1"))));
    const options = { store: new InMemoryRawResponseStore(), userAgent: "test", fetchImpl };
    const r = await fetchSchedule13d(options, "a-1", "https://www.sec.gov/Archives/edgar/data/1/2/xslSCHEDULE_13D_X01/primary_doc.xml");
    expect(asked).toBe("https://www.sec.gov/Archives/edgar/data/1/2/primary_doc.xml");
    expect(r.data.percent).toBe("5.1");
    await expect(fetchSchedule13d(options, "a-2", "https://www.sec.gov/Archives/edgar/data/1/2/doc.htm")).rejects.toMatchObject({ kind: "unsupported" });
  });
});
