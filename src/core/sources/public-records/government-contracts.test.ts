import { describe, expect, it } from "vitest";
import { austenderUrl, fetchAustender, fetchUsaspending, parseAustender, parseUsaspending } from "./government-contracts";

// The layouts of 2026-12-24 with made-up companies, people and amounts.
const release = (over: object = {}) => ({
  ocid: "prod-1",
  date: "2026-12-20T23:55:46Z",
  language: "EN",
  parties: [
    { id: "a", name: "Made-up Works Pty Ltd", additionalIdentifiers: [{ id: "00000000000", scheme: "AU-ABN" }], contactPoint: { name: "Made-up Person", email: "person@example.com" }, roles: ["supplier"] },
    { id: "b", name: "Department of Examples", roles: ["procuringEntity"] },
  ],
  contracts: [{ id: "CN0000001", description: "Made-up maintenance", value: { currency: "AUD", amount: "1173858.71" }, status: "active" }],
  tag: ["contract"],
  ...over,
});
const page = (releases: object[], links?: object) => JSON.stringify({ uri: "x", releases, ...(links ? { links } : {}) });
const award = { internal_id: 1, "Award ID": "X1", "Recipient Name": "MADE-UP DEFENSE CORP", "Award Amount": 58569049, "Awarding Agency": "Department of Examples", "Base Obligation Date": "2026-12-16", Description: "MADE-UP DOCKS", "Last Modified Date": "2026-12-16 17:17:06", generated_internal_id: "CONT_AWD_X1_1_2_3" };

describe("AusTender", () => {
  it("reads the supplier, agency and exact value, and no contact details", () => {
    const { contracts } = parseAustender(page([release()]));
    expect(contracts).toMatchObject([{ id: "CN0000001", supplier: "Made-up Works Pty Ltd", agency: "Department of Examples", value: "1173858.71", currency: "AUD" }]);
    expect(JSON.stringify(contracts)).not.toMatch(/person/i);
  });
  it("leaves out amendments, shared contracts and missing values", () => {
    const two = release().parties.concat([{ ...release().parties[0]!, name: "Second Pty Ltd" }]);
    expect(parseAustender(page([release({ tag: ["contractAmendment"] }), release({ parties: two }), release({ contracts: [{ id: "CN2" }] })])).contracts).toEqual([]);
  });
  it("follows a next page only on AusTender's own host", async () => {
    expect(parseAustender(page([], { next: "https://api.tenders.gov.au/ocds/next" })).next).toBe("https://api.tenders.gov.au/ocds/next");
    expect(parseAustender(page([], { next: "https://example.com/next" })).next).toBeNull();
    await expect(fetchAustender("https://example.com/x")).rejects.toThrow(/not an AusTender/);
  });
  it("reads days without contracts as an empty page, not a failure", async () => {
    const answer = (message: string) => async () => new Response(JSON.stringify({ errorCode: 100, message }), { status: 400 });
    const url = austenderUrl(new Date("2026-12-25T00:00:00Z"), new Date("2026-12-26T00:00:00Z"));
    expect(await fetchAustender(url, answer("No Records found for Date Range ['2026-12-25T00:00:00Z'-'2026-12-26T00:00:00Z']"))).toEqual({ contracts: [], next: null, hasMore: false });
    await expect(fetchAustender(url, answer("Bad date"))).rejects.toThrow(/HTTP 400/);
  });
  it("builds the address and rejects an unexpected body", () => {
    expect(austenderUrl(new Date("2026-12-20T00:00:00.000Z"), new Date("2026-12-21T00:00:00.000Z"))).toBe("https://api.tenders.gov.au/ocds/findByDates/contractPublished/2026-12-20T00:00:00Z/2026-12-21T00:00:00Z");
    expect(() => parseAustender("<html>")).toThrow(/not JSON/);
    expect(() => parseAustender("{}")).toThrow(/releases/);
  });
});

describe("USAspending", () => {
  it("reads awards and whether there is another page", async () => {
    const body = JSON.stringify({ results: [award, { ...award, "Recipient Name": null }], page_metadata: { page: 1, hasNext: true } });
    const seen: RequestInit[] = [];
    const r = await fetchUsaspending({ from: "2026-12-10", to: "2026-12-20", minimum: 5000000, page: 1 }, async (_url, init) => (seen.push(init!), new Response(body)));
    expect(seen[0]).toMatchObject({ method: "POST" });
    expect(JSON.parse(String(seen[0]!.body))).toMatchObject({ page: 1, sort: "Award Amount" });
    expect(r.hasMore).toBe(true);
    expect(r.contracts).toMatchObject([{ supplier: "MADE-UP DEFENSE CORP", value: "58569049.00", currency: "USD", signedOn: "2026-12-16", url: "https://www.usaspending.gov/award/CONT_AWD_X1_1_2_3" }]);
    expect(r.contracts[0]!.publishedAt.toISOString()).toBe("2026-12-16T17:17:06.000Z");
  });
  it("rejects an unexpected body", () => expect(() => parseUsaspending('{"results":[{}]}')).toThrow());
});
