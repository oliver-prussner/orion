import { describe, expect, it } from "vitest";
import { InMemoryRawResponseStore } from "../raw-store";
import { fetchForm4, form4XmlUrl, parseForm4 } from "./sec-form4";

// Made-up Form 4 in the SEC ownershipDocument layout (no real filer or company).
const FORM4 = `<?xml version="1.0"?>
<ownershipDocument>
  <documentType>4</documentType>
  <issuer><issuerCik>0000000001</issuerCik><issuerName>Example Widgets Inc</issuerName><issuerTradingSymbol>EXW</issuerTradingSymbol></issuer>
  <reportingOwner>
    <reportingOwnerId><rptOwnerCik>0000000009</rptOwnerCik><rptOwnerName>Doe Jane &amp; Co</rptOwnerName></reportingOwnerId>
    <reportingOwnerRelationship><isDirector>1</isDirector><isOfficer>true</isOfficer><officerTitle>Chief Financial Officer</officerTitle><isTenPercentOwner>0</isTenPercentOwner></reportingOwnerRelationship>
  </reportingOwner>
  <aff10b5One>0</aff10b5One>
  <nonDerivativeTable>
    <nonDerivativeTransaction>
      <securityTitle><value>Common Stock</value></securityTitle>
      <transactionDate><value>2027-02-01</value></transactionDate>
      <transactionCoding><transactionFormType>4</transactionFormType><transactionCode>P</transactionCode></transactionCoding>
      <transactionAmounts><transactionShares><value>1,000</value></transactionShares><transactionPricePerShare><value>12.345</value></transactionPricePerShare><transactionAcquiredDisposedCode><value>A</value></transactionAcquiredDisposedCode></transactionAmounts>
    </nonDerivativeTransaction>
    <nonDerivativeTransaction>
      <transactionCoding><transactionCode>P</transactionCode></transactionCoding>
      <transactionAmounts><transactionShares><value>500</value></transactionShares><transactionPricePerShare><value>12.10</value><footnoteId id="F1"/></transactionPricePerShare></transactionAmounts>
    </nonDerivativeTransaction>
    <nonDerivativeTransaction>
      <transactionCoding><transactionCode>F</transactionCode></transactionCoding>
      <transactionAmounts><transactionShares><value>200</value></transactionShares><transactionPricePerShare><value>12</value></transactionPricePerShare></transactionAmounts>
    </nonDerivativeTransaction>
  </nonDerivativeTable>
</ownershipDocument>`;

describe("parseForm4", () => {
  it("counts a price given only in a footnote as no price, and still refuses one that is not a number", () => {
    const priced = (inner: string) => parseForm4({ body: FORM4.replace("<transactionPricePerShare><value>12</value></transactionPricePerShare>", `<transactionPricePerShare>${inner}</transactionPricePerShare>`) });
    expect(priced('\n  <footnoteId id="F1"/>\n')).toMatchObject({ otherTransactions: 1 });
    expect(priced('\n  <footnoteId id="F1"/>\n').bought.value.toFixed(2)).toBe("18395.00");
    expect(() => priced("<value>twelve</value>")).toThrow("price is not a number");
  });

  it("sums on-market buys and sales and reads who filed", () => {
    const s = parseForm4({ body: FORM4 });
    expect(s.owner).toBe("Doe Jane & Co");
    expect(s.roles).toEqual(["director", "officer"]);
    expect(s.officerTitle).toBe("Chief Financial Officer");
    // 1,000 x 12.345 + 500 x 12.10 = 12,345 + 6,050 = 18,395
    expect(s.bought.shares.toString()).toBe("1500");
    expect(s.bought.value.toFixed(2)).toBe("18395.00");
    expect(s.sold.shares.toString()).toBe("0");
    expect(s.otherTransactions).toBe(1);
    expect(s.underPlan).toBe(false);
  });

  it("reads sales under a 10b5-1 plan", () => {
    const body = FORM4.replace("<aff10b5One>0", "<aff10b5One>1").replace(/<transactionCode>P/g, "<transactionCode>S");
    const s = parseForm4({ body });
    expect(s.sold.shares.toString()).toBe("1500");
    expect(s.bought.shares.toString()).toBe("0");
    expect(s.underPlan).toBe(true);
  });

  it("rejects documents that aren't Form 4s and bad numbers", () => {
    expect(() => parseForm4({ body: "<html></html>" })).toThrow(/ownership document/);
    expect(() => parseForm4({ body: FORM4.replace("<value>500</value>", "<value>lots</value>") })).toThrow(/share count/);
  });
});

describe("fetchForm4", () => {
  it("finds the XML beside the styled copy and reuses the stored copy", async () => {
    expect(form4XmlUrl("https://www.sec.gov/Archives/edgar/data/1/000000000127000001/xslF345X05/form4.xml")).toBe("https://www.sec.gov/Archives/edgar/data/1/000000000127000001/form4.xml");
    const store = new InMemoryRawResponseStore();
    let calls = 0;
    const fetchImpl = (async (url: string) => {
      calls++;
      expect(url).toBe("https://www.sec.gov/Archives/edgar/data/1/000000000127000001/form4.xml");
      return new Response(FORM4, { status: 200, headers: { "content-type": "application/xml" } });
    }) as never;
    const url = "https://www.sec.gov/Archives/edgar/data/1/000000000127000001/xslF345X05/form4.xml";
    const one = await fetchForm4({ store, userAgent: "test", fetchImpl }, "0000000001-27-000001", url);
    const two = await fetchForm4({ store, userAgent: "test", fetchImpl }, "0000000001-27-000001", url);
    expect([one.fromCache, two.fromCache, calls]).toEqual([false, true, 1]);
    expect(two.data.bought.shares.toString()).toBe("1500");
    await expect(fetchForm4({ store, userAgent: "test", fetchImpl }, "x", "https://www.sec.gov/Archives/edgar/data/1/2/doc.htm")).rejects.toThrow(/no XML/);
  });
});
