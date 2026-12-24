import { describe, expect, it } from "vitest";
import { parseOutput } from "@/core/ai/gateway";
import { exampleResearchFile } from "./fixtures/example-report";
import { citedClaimRefs, MAX_RESEARCH_FILE_BYTES, parseResearchFile, researchParts } from "./report-file";
import { researchJsonSchema, researchRefreshPrompt, researchReportPrompt, researchSessionPrompt } from "./template";

const parse = (value: unknown) => parseResearchFile(JSON.stringify(value));
const errorsOf = (value: unknown) => {
  const result = parse(value);
  if (result.ok) throw new Error("expected the file to be rejected");
  return result.errors.join("\n");
};

describe("research file", () => {
  it("accepts the example file and lists its parts in report order", () => {
    const result = parse(exampleResearchFile());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(researchParts(result.file).map((p) => p.key)).toEqual([
      "business",
      "competitive_advantages",
      "management",
      "financials",
      "industry",
      "growth_and_risks",
      "why_this_could_fail",
      "assessment",
    ]);
    expect(result.warnings.map((w) => w.message)).toEqual([
      "Factual claims without a supporting excerpt: C3, C8. Check them against the source.",
      "1 claim is speculation.",
    ]);
  });

  it("refuses text that is not JSON or too large", () => {
    expect(parseResearchFile("not json")).toMatchObject({ ok: false });
    const big = parseResearchFile(" ".repeat(MAX_RESEARCH_FILE_BYTES + 1));
    expect(big).toEqual({ ok: false, errors: ["The file is larger than 1024 KB."] });
  });

  it("requires every section and the why-this-could-fail part", () => {
    const file = exampleResearchFile() as unknown as { sections: Record<string, Record<string, unknown>> };
    delete file.sections.industry;
    delete file.sections.growth_and_risks!.whyThisCouldFail;
    const errors = errorsOf(file);
    expect(errors).toContain("sections.industry");
    expect(errors).toContain("sections.growth_and_risks.whyThisCouldFail");
  });

  it("checks figures: company-reported claims only, with a period, a standard line and digits", () => {
    const file = exampleResearchFile();
    const business = file.sections.business;
    const withFigure = (claim: object) => ({ ...file, sections: { ...file.sections, business: { ...business, claims: [business.claims[0], { ...business.claims[1], ...claim }] } } });
    expect(parse(file).ok).toBe(true);
    expect(errorsOf(withFigure({ period: undefined }))).toContain("has a figure but no period");
    expect(errorsOf(withFigure({ category: "analytical_inference", sourceRef: undefined, excerpt: undefined, page: undefined }))).toContain("only company_reported claims may carry");
    expect(errorsOf(withFigure({ figure: { line: "ebitda", value: "1", unit: "millions", currency: "AUD" } }))).toContain("standard statement lines");
    expect(errorsOf(withFigure({ figure: { line: "revenue", value: "1,200", unit: "millions", currency: "AUD" } }))).toContain("as digits");
  });

  it("refuses unknown fields and categories", () => {
    const file = exampleResearchFile() as unknown as Record<string, unknown>;
    file.rating = "buy";
    expect(errorsOf(file)).toContain("rating");
    const bad = exampleResearchFile();
    (bad.sections.business.claims[0] as { category: string }).category = "fact";
    expect(errorsOf(bad)).toContain("sections.business.claims[0].category");
  });

  it("requires a source for factual claims and refuses unknown source refs", () => {
    const file = exampleResearchFile();
    delete file.sections.business.claims[0]!.sourceRef;
    delete file.sections.business.claims[0]!.excerpt;
    delete file.sections.business.claims[0]!.page;
    file.sections.financials.claims[0]!.sourceRef = "S9";
    const errors = errorsOf(file);
    expect(errors).toContain("Claim C1 is company_reported and must cite a source.");
    expect(errors).toContain("Claim C6 cites S9, which is not in the source list.");
  });

  it("checks claim markers both ways and refuses duplicate refs", () => {
    const file = exampleResearchFile();
    file.sections.industry.body = "Demand depends on batteries [C99].";
    file.sections.management.claims[0]!.ref = "C1";
    const errors = errorsOf(file);
    expect(errors).toContain("The text cites [C99], but no claim has that ref.");
    expect(errors).toContain("Industry and macro: claims C7 are never cited in the text.");
    expect(errors).toContain("Claim C1 is used twice");
  });

  it("requires every assessment dimension exactly once", () => {
    const file = exampleResearchFile();
    file.sections.assessment.ratings = file.sections.assessment.ratings.filter((r) => r.dimension !== "valuation");
    expect(errorsOf(file)).toContain("The assessment must rate: Valuation.");
  });

  it("refuses sources retrieved after the research date or published after retrieval", () => {
    const file = exampleResearchFile();
    file.sources[0]!.retrievedOn = "2026-12-17";
    file.sources[1]!.publishedOn = "2026-12-16";
    const errors = errorsOf(file);
    expect(errors).toContain("Source S1 was retrieved after the research date");
    expect(errors).toContain("Source S2 is published after it was retrieved.");
  });

  it("format 2: requires primary sources, excerpts, period tokens and publication dates", () => {
    const file = exampleResearchFile();
    file.sources.push({ ref: "S3", type: "news", title: "Graphite news", publisher: "A newspaper", url: "https://example.com/news", retrievedOn: "2026-12-15", periodCovered: "2026" });
    file.sections.business.claims[0]!.sourceRef = "S3";
    delete file.sections.financials.claims[0]!.excerpt;
    file.sections.management.claims[0]!.period = "30 June 2026";
    const errors = errorsOf(file);
    expect(errors).toContain("Claim C1 is company_reported, so it must cite the company's own document; S3 is news.");
    expect(errors).toContain("sections.financials.claims[0].excerpt: Claim C6 is company_reported and must quote");
    expect(errors).toContain('Claim C5 period "30 June 2026" is not a period.');
    expect(errors).toContain("sources[2].publishedOn: Source S3 needs its publication date");
    expect(errors).toContain('Source S3 period "2026" is not a period.');
  });

  it("format 2: a verified fact may rest on a government publication but not a data provider", () => {
    const file = exampleResearchFile();
    file.sources.push({ ref: "S3", type: "government_publication", title: "Mineral resources report", publisher: "A government agency", url: "https://example.com/gov", publishedOn: "2026-06-01", retrievedOn: "2026-12-15" });
    file.sections.industry.claims[0] = { ref: "C7", text: "Graphite is listed as a critical mineral.", category: "verified_fact", sourceRef: "S3", excerpt: "graphite", period: "CY2026" };
    expect(parse(file).ok).toBe(true);
    file.sources[2]!.type = "data_provider";
    expect(errorsOf(file)).toContain("Claim C7 is verified_fact, so it must cite a primary source");
  });

  it("still imports a format 1 file, without the format 2 checks and with a warning", () => {
    const file = { ...exampleResearchFile(), formatVersion: 1 as const };
    delete file.sources[1]!.publishedOn;
    delete file.sections.financials.claims[0]!.excerpt;
    const result = parse(file);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.warnings[0]!.message).toMatch(/^This file uses format 1, so the stricter evidence checks of format 2/);
    expect(errorsOf({ ...file, formatVersion: 3 })).toContain("formatVersion");
  });

  it("warns when most claims are judgement rather than sourced", () => {
    const file = exampleResearchFile();
    for (const c of [...file.sections.competitive_advantages.claims, ...file.sections.growth_and_risks.claims]) {
      c.category = "analytical_inference";
      delete c.sourceRef;
      delete c.page;
    }
    const result = parse(file);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.warnings.map((w) => w.message)).toContain("7 of 11 claims are assumptions, inference or speculation, and only 4 cite a source. The conclusion rests mostly on judgement: check it harder before relying on it.");
  });

  it("refuses sources without a web address", () => {
    const file = exampleResearchFile();
    (file.sources[0] as { url: string }).url = "annual report page 4";
    expect(errorsOf(file)).toContain("sources[0].url");
  });

  it("finds claim markers in text", () => {
    expect(citedClaimRefs("A [C1], b [C12] and [S1] [c3]")).toEqual(["C1", "C12"]);
  });
});

describe("research template", () => {
  it("builds a session prompt with the company, the date and the JSON Schema", () => {
    const prompt = researchSessionPrompt({ exchange: "ASX", code: "egx", name: "Example Graphite Ltd", asOf: "2026-12-16" });
    expect(prompt).toContain("Research Example Graphite Ltd (ASX: EGX). The research date is 2026-12-16.");
    expect(prompt).toContain("whyThisCouldFail");
    expect(prompt).toContain("Do not calculate ratios");
    expect(JSON.parse(researchJsonSchema())).toMatchObject({ type: "object", required: expect.arrayContaining(["sections", "sources"]) });
  });

  it("builds a refresh prompt that carries the previous version for checking", () => {
    const prompt = researchRefreshPrompt(
      { exchange: "ASX", code: "EGX", name: "Example Graphite Ltd", asOf: "2027-03-07" },
      { versionNumber: 2, asOf: "2026-12-16", summary: "Old summary.", conclusion: "Old conclusion.", sections: [{ title: "Business", body: "Mines graphite [C1]." }] },
    );
    expect(prompt).toContain("The research date is 2027-03-07.");
    expect(prompt).toContain("Orion already holds version 2 of this research, as of 2026-12-16.");
    expect(prompt).toContain("### Previous conclusion\n\nOld conclusion.");
    expect(prompt).toContain("### Business\n\nMines graphite [C1].");
    expect(prompt).toContain("never treat the earlier version itself as a source");
  });

  it("adds ollie's checklist, with its version, only when there is one", () => {
    const request = { exchange: "ASX", code: "egx", name: "Example Graphite Ltd", asOf: "2026-12-16" } as const;
    expect(researchSessionPrompt(request, null)).not.toContain("Checklist from past lessons");
    expect(researchSessionPrompt(request, { versionNumber: 1, items: [] })).not.toContain("Checklist from past lessons");
    const prompt = researchSessionPrompt(request, { versionNumber: 3, items: ["Check customer concentration", "Read the remuneration report"] });
    expect(prompt).toContain("## Checklist from past lessons (checklist version 3)");
    expect(prompt).toContain("- Check customer concentration\n- Read the remuneration report");
    // The checklist comes before the JSON Schema and the task.
    expect(prompt.indexOf("Checklist from past lessons")).toBeLessThan(prompt.indexOf("## JSON Schema"));
  });

  it("validates API output with the same rules as imports", () => {
    expect(parseOutput(researchReportPrompt, JSON.stringify(exampleResearchFile())).security.code).toBe("EGX");
    const bad = exampleResearchFile();
    bad.sections.assessment.ratings = [];
    expect(() => parseOutput(researchReportPrompt, JSON.stringify(bad))).toThrow(/must rate/);
  });
});
