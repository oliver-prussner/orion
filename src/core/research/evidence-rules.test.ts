import { describe, expect, it } from "vitest";
import { judgementHeavyWarning, parsePeriodToken, strictEvidenceIssues } from "./evidence-rules";

describe("period tokens", () => {
  it("reads years, halves and quarters on a financial or calendar basis", () => {
    expect(parsePeriodToken("FY2026")).toEqual({ basis: "FY", year: 2026, part: "full" });
    expect(parsePeriodToken("H1 FY2026")).toEqual({ basis: "FY", year: 2026, part: "H1" });
    expect(parsePeriodToken("Q3 CY2025")).toEqual({ basis: "CY", year: 2025, part: "Q3" });
  });

  it("refuses anything else", () => {
    for (const bad of ["2026", "FY26", "fy2026", "H3 FY2026", "Q1FY2026", "June 2026", "FY2026 H1"]) expect(parsePeriodToken(bad)).toBeNull();
  });
});

describe("strict evidence rules", () => {
  it("passes a reported claim with an annual report, an excerpt and a token", () => {
    const sources = [{ ref: "S1", type: "annual_report" as const, publishedOn: "2026-09-30", periodCovered: "FY2026" }];
    const claims = [{ claim: { ref: "C1", category: "company_reported", sourceRef: "S1", excerpt: "Revenue: nil", period: "FY2026" }, path: ["c", 0] }];
    expect(strictEvidenceIssues(sources, claims)).toEqual([]);
  });

  it("lets opinions and guidance rest on any source without an excerpt", () => {
    const sources = [{ ref: "S1", type: "broker_research" as const, publishedOn: "2026-09-30" }];
    const claims = ["external_opinion", "analyst_consensus", "company_guidance"].map((category, i) => ({ claim: { ref: `C${i + 1}`, category, sourceRef: "S1" }, path: ["c", i] }));
    expect(strictEvidenceIssues(sources, claims)).toEqual([]);
  });
});

describe("judgement-heavy warning", () => {
  const claim = (category: string, sourceRef?: string) => ({ ref: "C", category, sourceRef });

  it("warns only when more than half the claims are judgement", () => {
    expect(judgementHeavyWarning([claim("speculation"), claim("company_reported", "S1")])).toBeNull();
    expect(judgementHeavyWarning([claim("speculation"), claim("orion_assumption"), claim("company_reported", "S1")])).toBe(
      "2 of 3 claims are assumptions, inference or speculation, and only 1 cite a source. The conclusion rests mostly on judgement: check it harder before relying on it.",
    );
    expect(judgementHeavyWarning([])).toBeNull();
  });
});
