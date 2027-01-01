/**
 * What a discovery candidate ("Found by Orion") still lacks before ollie can
 * decide on it, in the order the research normally fills it in. Pure, so the
 * Discover page and the connector can say the same thing.
 */
export interface DiscoveryEvidence {
  readonly hasPrice: boolean;
  readonly qualityScore: boolean;
  readonly research: "none" | "draft" | "published";
  readonly valuation: boolean;
  readonly bearCase: boolean;
  readonly opportunityScore: boolean;
}

export const DISCOVERY_EVIDENCE_STEPS = [
  { key: "hasPrice", label: "a stored price" },
  { key: "qualityScore", label: "a full quality score" },
  { key: "research", label: "accepted research" },
  { key: "valuation", label: "a valuation" },
  { key: "bearCase", label: "an accepted case against" },
  { key: "opportunityScore", label: "an opportunity score" },
] as const;

/** Labels of the evidence still missing, in research order; empty when everything is in. */
export function missingDiscoveryEvidence(e: DiscoveryEvidence): string[] {
  return DISCOVERY_EVIDENCE_STEPS.filter((s) => (s.key === "research" ? e.research !== "published" : !e[s.key])).map((s) =>
    s.key === "research" && e.research === "draft" ? "accepted research (a draft exists)" : s.label,
  );
}

/** One sentence for a card: what is missing, or that the evidence is complete. */
export function discoveryEvidenceLine(e: DiscoveryEvidence): string {
  const missing = missingDiscoveryEvidence(e);
  if (missing.length === 0) return "Evidence in: price, quality score, research, valuation, case against and opportunity score.";
  return `Still missing before a decision: ${missing.join(", ")}.`;
}
