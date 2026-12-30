import { describe, expect, it } from "vitest";
import { discoveryEvidenceLine, missingDiscoveryEvidence } from "./discovery-evidence";

const none = { hasPrice: false, qualityScore: false, research: "none" as const, valuation: false, bearCase: false, opportunityScore: false };

describe("discovery evidence", () => {
  it("lists everything a fresh candidate lacks, in research order", () => {
    expect(missingDiscoveryEvidence(none)).toEqual(["a stored price", "a full quality score", "accepted research", "a valuation", "an accepted case against", "an opportunity score"]);
  });

  it("notes a draft and drops what is in", () => {
    expect(discoveryEvidenceLine({ ...none, hasPrice: true, qualityScore: true, research: "draft" })).toBe(
      "Still missing before a decision: accepted research (a draft exists), a valuation, an accepted case against, an opportunity score.",
    );
  });

  it("says when the evidence is complete", () => {
    expect(missingDiscoveryEvidence({ hasPrice: true, qualityScore: true, research: "published", valuation: true, bearCase: true, opportunityScore: true })).toEqual([]);
  });
});
