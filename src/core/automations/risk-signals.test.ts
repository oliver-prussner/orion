import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import type { SignalKind } from "@/core/research/signals";
import { linkPhrase, riskSignals, type RiskSignalInputs } from "./risk-signals";

const base: RiskSignalInputs = {
  today: plainDate("2027-02-10"),
  tickers: new Map([
    ["s1", "AAA"],
    ["s2", "BBB"],
  ]),
  reviews: [],
  agedClaims: [],
  concentration: null,
  shorts: [],
  insiderSales: [],
  results: [],
};

describe("riskSignals", () => {
  it("tells once when a company becomes one of Orion's picks", () => {
    const [alert, ...rest] = riskSignals({ ...base, newPicks: [{ securityId: "s1", since: "2027-02-10", score: "68", price: "12.34 AUD on 2027-02-09" }] });
    expect(rest).toEqual([]);
    expect(alert).toMatchObject({ signal: "new_pick", key: "pick:s1:2027-02-10", securityId: "s1", materiality: "material", title: "AAA: now one of Orion's picks" });
    expect(alert!.reason).toContain("68 out of 100 at a price of 12.34 AUD on 2027-02-09");
  });

  it("passes on the daily scan's warnings that have no alert of their own, with why they may not matter", () => {
    const warning = (signalId: string, kind: SignalKind) => ({ signalId, securityId: "s1", kind, summary: "Made-up: sales growth slowed." });
    const out = riskSignals({ ...base, warnings: [warning("w1", "quarter_turned_down"), warning("w2", "director_selling"), warning("w3", "late_report"), warning("w4", "short_interest_rising")] });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ signal: "warning_signal", key: "warning:w1", materiality: "notable", title: "AAA: latest quarter turning down" });
    expect(out[0]!.reason).toMatch(/^Made-up: sales growth slowed\. Why it may not matter: The results came out weeks/);
  });

  it("flags research whose review date has come, not before", () => {
    const out = riskSignals({
      ...base,
      reviews: [
        { securityId: "s1", versionId: "v1", versionNumber: 3, reviewDueOn: plainDate("2027-02-10") },
        { securityId: "s2", versionId: "v2", versionNumber: 1, reviewDueOn: plainDate("2027-02-11") },
      ],
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ signal: "review_due", key: "review:v1", title: "AAA: research review due", materiality: "notable" });
    expect(out[0]!.reason).toBe("Research v3 was due for review on 2027-02-10. Check its claims and figures against the latest results and announcements.");
  });

  it("flags positions above the single-company limit, once per policy version", () => {
    const out = riskSignals({
      ...base,
      concentration: { limitPercent: toDecimal("20"), policyVersion: 2, weights: new Map([["s1", toDecimal("23.456")], ["s2", toDecimal("20")]]) },
    });
    expect(out.map((a) => a.key)).toEqual(["policy:s1:v2"]);
    expect(out[0]!.reason).toBe("AAA is 23.5% of the priced portfolio on 2027-02-10, above the 20% limit in policy version 2. Review whether to trim or to change the limit.");
  });

  it("flags short positions that rose, material ones as material, and ignores falls and first sightings", () => {
    const short = (eventId: string, changePoints: string | null, material = false) => ({ eventId, securityId: "s2", occurredOn: plainDate("2027-02-07"), percent: "6.10", changePoints, material, source: "ASIC short position reports", url: null });
    const out = riskSignals({ ...base, shorts: [short("e1", "1.20", true), short("e2", "-1.50"), short("e3", null)] });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ signal: "shorts_rising", materiality: "material", title: "BBB: short position up to 6.10%" });
    expect(out[0]!.reason).toBe("Reported short positions rose 1.20 points to 6.10% of shares on 2027-02-07. Source: ASIC short position reports.");
  });

  it("tells of a share count that moved, with what to check (D-183)", () => {
    const moved = (eventId: string, up: boolean, material: boolean, split = false) => ({ eventId, securityId: "s1", title: "Shares on the ASX up 12.3% to 112.3 million since 31 December: new shares were issued", occurredOn: plainDate("2027-02-03"), up, split, material, source: "ASIC short position reports", url: null });
    const out = riskSignals({ ...base, shareCounts: [moved("e1", true, true), moved("e2", false, false), moved("e3", true, true, true)] });
    expect(out.map((a) => [a.key, a.materiality, a.reason.slice(0, 40)])).toEqual([["shares:e1", "material", "Each share is now a smaller part of the "], ["shares:e2", "notable", "Each remaining share is now a larger par"], ["shares:e3", "material", "A split or consolidation changes the num"]]);
    expect(out[0]!.title).toBe("AAA: shares on the ASX up 12.3% to 112.3 million since 31 December: new shares were issued");
  });

  it("flags results dates from today to seven days ahead", () => {
    const r = (catalystId: string, eventDate: string) => ({ catalystId, securityId: "s1", eventDate: plainDate(eventDate), confirmed: true, source: "Company calendar" });
    const out = riskSignals({ ...base, results: [r("c0", "2027-02-09"), r("c1", "2027-02-10"), r("c2", "2027-02-17"), r("c3", "2027-02-18")] });
    expect(out.map((a) => a.key)).toEqual(["results:c1:2027-02-10", "results:c2:2027-02-17"]);
    expect(out[0]!.title).toBe("AAA: results on 2027-02-10");
    // A date Orion worked out is told once however it moves, and a bare deadline three weeks ahead.
    const expected = (id: string, eventDate: string, atDeadline: boolean) => ({ ...r(id, eventDate), confirmed: false, expected: true, atDeadline });
    const worked = riskSignals({ ...base, results: [expected("e1", "2027-02-12", false), { ...expected("e2", "2027-03-03", true), what: "quarterly report", watch: ["Cash: over a year of it"] }, expected("e3", "2027-03-04", true)] });
    expect(worked.map((a) => [a.key, a.title])).toEqual([["results:e1", "AAA: results expected around 2027-02-12"], ["results:e2", "AAA: quarterly report due by 2027-03-03"]]);
    expect(worked[1]!.reason).toBe("Quarterly report due by 2027-03-03. Most companies report earlier. Write down what you expect before that day. Your reasons to check: Cash: over a year of it. Source: Company calendar.");
  });

  it("flags on-market insider selling of US$1m or more, leaving out planned sales", () => {
    const sale = (eventId: string, securityId: string, owner: string, soldValue: string, underPlan = false) => ({ eventId, securityId, occurredOn: plainDate("2027-02-08"), owner, soldValue, underPlan, url: null });
    const out = riskSignals({
      ...base,
      insiderSales: [
        // AAA: two sellers, 600,000 + 400,000 = 1,000,000 -> material; the planned 5m sale doesn't count.
        sale("e1", "s1", "Doe Jane", "600000.00"),
        sale("e2", "s1", "Roe Rick", "400000.00"),
        sale("e3", "s1", "Big Holder", "5000000.00", true),
        // BBB: one seller under the threshold.
        sale("e4", "s2", "Doe Jane", "999999.99"),
      ],
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ signal: "insider_selling", securityId: "s1", materiality: "material", key: "insider:s1:e1,e2", title: "AAA: insiders sold about US$1,000,000 on market" });
    expect(out[0]!.figures).toMatchObject({ soldValueUsd: "1000000.00", sellers: 2 });
  });

  it("flags directors of an ASX company selling, once a month", () => {
    const sale = (eventId: string, director: string, valueAud: string | null) => ({ eventId, securityId: "s1", director, disclosedOn: plainDate("2027-02-08"), valueAud, url: null });
    const out = riskSignals({ ...base, directorSales: [sale("e1", "A Smith", "2000000.00"), sale("e2", "B Jones", "3000000.00")] });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ signal: "insider_selling", key: "director-selling:s1:2027-02", materiality: "material", title: "AAA: 2 directors sold shares on market within 30 days (A$ 5,000,000 in total)" });
    expect(riskSignals({ ...base, directorSales: [sale("e1", "A Smith", "20000.00")] })).toEqual([]);
    // The company's own announcement of the sale is the same news (D-126).
    const announced = { eventId: "e3", securityIds: ["s1"], flag: "insider_sale" as const, timing: null, title: "Sale of shares by founders", occurredOn: "2027-02-05", source: "financial-filings", url: null };
    expect(riskSignals({ ...base, directorSales: [sale("e1", "A Smith", "2000000.00")], filings: [announced] })).toHaveLength(1);
    expect(riskSignals({ ...base, filings: [announced, { ...announced, eventId: "e4" }] })).toMatchObject([{ signal: "filing_red_flag", key: "director-selling:s1:2027-02", materiality: "material", title: "AAA: founders or directors sold shares" }]);
  });

  it("flags research resting on sources over a year old, notable from a quarter of its sourced claims", () => {
    const aged = (versionId: string, securityId: string, agedClaims: number, sourcedClaims: number) => ({ securityId, versionId, versionNumber: 2, sourcedClaims, agedClaims, oldestSourceOn: plainDate("2025-08-01") });
    const out = riskSignals({ ...base, agedClaims: [aged("v1", "s1", 1, 8), aged("v2", "s2", 2, 8), aged("v3", "s2", 0, 8)] });
    expect(out.map((o) => [o.key, o.materiality])).toEqual([
      ["claims:v1:info", "info"],
      ["claims:v2:notable", "notable"],
    ]);
    expect(out[1]!.title).toBe("BBB: 2 of 8 research claims rest on sources over a year old");
  });
  it("raises a material alert for a filing red flag and a notable one for news released at a quiet time", () => {
    const filing = { title: "8-K: change of auditor", occurredOn: "2027-02-05", source: "sec-edgar", url: "https://www.sec.gov/x" };
    const out = riskSignals({
      ...base,
      filings: [
        { ...filing, eventId: "e1", securityIds: ["s1"], flag: "auditor_change", timing: "friday_evening" },
        { ...filing, eventId: "e2", securityIds: ["s2"], flag: null, timing: "weekend", title: "Chief executive resigns", source: "financial-filings", url: null },
      ],
    });
    expect(out.map((a) => [a.signal, a.key, a.materiality, a.title])).toEqual([
      ["filing_red_flag", "filing:e1:s1", "material", "AAA: auditor change"],
      ["quiet_release", "quiet:e2:s2", "notable", "BBB: news released at a weekend"],
    ]);
    expect(out[0]!.reason).toContain("8-K: change of auditor. Announced 2027-02-05, after the close on a Friday.");
    expect(out[0]!.evidence).toEqual([{ source: "SEC EDGAR", url: "https://www.sec.gov/x" }]);
    expect(out[1]!.reason).toContain("Source: ASX announcement.");
  });

  it("raises a notable alert on a followed company for material news at a linked one", () => {
    const out = riskSignals({
      ...base,
      linked: [{ eventId: "e9", securityId: "s1", relatedLabel: "ASX:ZZZ", via: "competes with", title: "Wins a large contract", occurredOn: plainDate("2027-02-08"), source: "ASX announcement", url: null }],
    });
    expect(out.map((a) => [a.signal, a.key, a.materiality, a.title])).toEqual([["linked_news", "linked:e9:s1", "notable", "AAA: material news at ASX:ZZZ"]]);
    expect(out[0]!.reason).toBe(
      "ASX:ZZZ: Wins a large contract. Announced 2027-02-08. Your links say AAA competes with ASX:ZZZ, so this can matter for AAA too, before its own news shows it. Check whether it touches your reasons for owning it. Source: ASX announcement.",
    );
    expect(linkPhrase("AAA", "linked through Lithium", "ASX:ZZZ")).toBe("AAA and ASX:ZZZ are linked through Lithium");
  });
});
