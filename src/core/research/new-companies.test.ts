import { describe, expect, it } from "vitest";
import type { DiscoveryEvidence } from "./discovery-evidence";
import { foundByOrion, isOpenIdea, nextResearchStep, type PendingDrafts } from "./new-companies";

const none: DiscoveryEvidence = { hasPrice: false, qualityScore: false, research: "none", valuation: false, bearCase: false, opportunityScore: false };
const noDrafts: PendingDrafts = { valuation: false, bearCase: false, qualityScore: false, opportunityScore: false };
const step = (e: Partial<DiscoveryEvidence>, d: Partial<PendingDrafts> = {}) => nextResearchStep({ ...none, ...e }, { ...noDrafts, ...d });

describe("nextResearchStep", () => {
  it("walks a new company from research to a decision, one step at a time", () => {
    expect(step({})).toMatchObject({ step: "research", who: "claude" });
    expect(step({ research: "draft" })).toMatchObject({ step: "wait_for_data", who: "orion" });
    const priced = { research: "draft", hasPrice: true } as const;
    expect(step(priced)).toMatchObject({ step: "valuation", who: "claude" });
    expect(step(priced, { valuation: true })).toMatchObject({ step: "bear_case", who: "claude" });
    expect(step(priced, { valuation: true, bearCase: true })).toMatchObject({ step: "quality_score", who: "claude" });
    expect(step(priced, { valuation: true, bearCase: true, qualityScore: true })).toMatchObject({ step: "opportunity_score", who: "claude" });
    expect(step(priced, { valuation: true, bearCase: true, qualityScore: true, opportunityScore: true })).toEqual({
      step: "review_drafts",
      who: "ollie",
      what: "Drafts wait for ollie: research, valuation, case against, quality score, opportunity score.",
    });
    expect(step({ hasPrice: true, research: "published", valuation: true, bearCase: true, qualityScore: true, opportunityScore: true })).toMatchObject({ step: "decide", who: "ollie" });
  });

  it("names only the drafts still waiting", () => {
    const e = { hasPrice: true, research: "published", valuation: true, qualityScore: true, opportunityScore: true } as const;
    expect(step(e, { bearCase: true }).what).toBe("Drafts wait for ollie: case against.");
  });
});

it("sends a waiting case back to Claude when news came out after its valuation was drafted (D-113)", () => {
  const e = { research: "draft", hasPrice: true } as const;
  const ready = { valuation: true, bearCase: true, qualityScore: true, opportunityScore: true };
  const newsSince = { on: "2027-02-20", text: "Half year results (made-up)" };
  expect(step(e, { ...ready, newsSince })).toMatchObject({ step: "valuation", who: "claude", what: expect.stringContaining("2027-02-20: Half year results (made-up)") });
  expect(step(e, { ...ready, newsSince: null })).toMatchObject({ step: "review_drafts", who: "ollie" });
  // Once accepted, the re-research queue covers it.
  expect(step({ ...e, valuation: true }, { ...ready, newsSince })).toMatchObject({ who: "ollie" });
});

it("does not ask again for a score that was saved with too little evidence for a total", () => {
  const e = { ...none, hasPrice: true, research: "published", valuation: true, bearCase: true } as const;
  expect(nextResearchStep(e, noDrafts, { quality: true, opportunity: true })).toMatchObject({ step: "decide", who: "ollie" });
  expect(nextResearchStep(e, noDrafts, { quality: false, opportunity: true })).toMatchObject({ step: "quality_score", who: "claude" });
});

describe("foundByOrion", () => {
  const signal = (securityId: string, reference: string, at: string, kind = "discovery_prescreen") => ({ securityId, reference, kind, createdAt: new Date(at) });
  it("keeps the latest US run in rank order, then ASX names from the last 90 days", () => {
    const found = foundByOrion(
      [
        signal("asx-old", "prescreen-asx:A", "2026-08-01T00:00:00Z"),
        signal("asx-new", "prescreen-asx:B", "2026-12-20T00:00:00Z"),
        signal("second", "prescreen:CY2025", "2027-01-02T00:00:02Z"),
        signal("first", "prescreen:CY2025", "2027-01-02T00:00:01Z"),
        signal("last-year", "prescreen:CY2024", "2026-01-03T00:00:00Z"),
        signal("other", "form4:1", "2027-01-02T00:00:00Z", "insider_buying"),
      ],
      new Date("2027-01-03T00:00:00Z"),
    );
    expect(found.map((s) => s.securityId)).toEqual(["first", "second", "asx-new"]);
  });
});

it("treats decided and dropped ideas as finished", () => {
  expect([null, "spotted", "triaged", "researched", "decided", "dropped"].map((s) => isOpenIdea(s as never))).toEqual([true, true, true, true, false, false]);
});
