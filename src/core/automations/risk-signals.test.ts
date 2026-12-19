import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import { riskSignals, type RiskSignalInputs } from "./risk-signals";

const base: RiskSignalInputs = {
  today: plainDate("2027-02-10"),
  tickers: new Map([
    ["s1", "AAA"],
    ["s2", "BBB"],
  ]),
  reviews: [],
  concentration: null,
  shorts: [],
  results: [],
};

describe("riskSignals", () => {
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
    expect(out[0]!.reason).toBe("AAA is 23.46% of the priced portfolio on 2027-02-10, above the 20.00% limit in policy version 2. Review whether to trim or to change the limit.");
  });

  it("flags short positions that rose, material ones as material, and ignores falls and first sightings", () => {
    const short = (eventId: string, changePoints: string | null, material = false) => ({ eventId, securityId: "s2", occurredOn: plainDate("2027-02-07"), percent: "6.10", changePoints, material, source: "ASIC short position reports", url: null });
    const out = riskSignals({ ...base, shorts: [short("e1", "1.20", true), short("e2", "-1.50"), short("e3", null)] });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ signal: "shorts_rising", materiality: "material", title: "BBB: short position up to 6.10%" });
    expect(out[0]!.reason).toBe("Reported short positions rose 1.20 points to 6.10% of shares on 2027-02-07. Source: ASIC short position reports.");
  });

  it("flags results dates from today to seven days ahead", () => {
    const r = (catalystId: string, eventDate: string) => ({ catalystId, securityId: "s1", eventDate: plainDate(eventDate), confirmed: true, source: "Company calendar" });
    const out = riskSignals({ ...base, results: [r("c0", "2027-02-09"), r("c1", "2027-02-10"), r("c2", "2027-02-17"), r("c3", "2027-02-18")] });
    expect(out.map((a) => a.key)).toEqual(["results:c1:2027-02-10", "results:c2:2027-02-17"]);
  });
});
