import type { ResearchFile } from "../report-file";

/**
 * A made-up research file for tests and the end-to-end import flow. The company,
 * figures and sources are invented; nothing here describes a real security.
 */
export function exampleResearchFile(): ResearchFile {
  const claim = (ref: string, text: string, category: ResearchFile["sections"]["business"]["claims"][number]["category"], extra: object = {}) => ({
    ref,
    text,
    category,
    ...extra,
  });
  return {
    format: "orion-research",
    formatVersion: 2,
    security: { exchange: "ASX", code: "EGX", name: "Example Graphite Ltd (made-up)" },
    asOf: "2026-12-16",
    producedBy: { tool: "claude.ai", model: "Claude Opus 5.5" },
    summary: "A made-up graphite developer used to test Orion. It has one project, no revenue and funding needs ahead.",
    sources: [
      {
        ref: "S1",
        type: "annual_report",
        title: "Example Graphite Ltd Annual Report 2026",
        publisher: "Example Graphite Ltd",
        url: "https://example.com/egx/annual-report-2026.pdf",
        publishedOn: "2026-09-30",
        retrievedOn: "2026-12-15",
        periodCovered: "FY2026",
      },
      {
        ref: "S2",
        type: "investor_presentation",
        title: "Example Graphite investor presentation, November 2026",
        publisher: "Example Graphite Ltd",
        url: "https://example.com/egx/presentation-2026-11.pdf",
        publishedOn: "2026-11-10",
        retrievedOn: "2026-12-15",
      },
    ],
    sections: {
      business: {
        body: "Example Graphite is developing one graphite project [C1] and has no revenue yet [C2].",
        claims: [
          claim("C1", "The company owns 100% of one graphite project.", "company_reported", { sourceRef: "S1", excerpt: "100% owned flagship project", page: 4 }),
          claim("C2", "The company reported no revenue in FY2026.", "company_reported", { sourceRef: "S1", excerpt: "Revenue: nil", page: 30, period: "FY2026", figure: { line: "revenue", value: "0", unit: "millions", currency: "AUD" } }),
        ],
      },
      competitive_advantages: {
        body: "Management says the deposit is low cost [C3]; no independent study confirms it yet [C4].",
        claims: [
          claim("C3", "Management describes the deposit as low cost.", "company_guidance", { sourceRef: "S2", page: 7 }),
          claim("C4", "There is no independent evidence of a cost advantage yet.", "analytical_inference"),
        ],
      },
      management: {
        body: "The board holds shares in the company [C5].",
        claims: [claim("C5", "Directors held 6.2% of shares at 30 June 2026.", "company_reported", { sourceRef: "S1", excerpt: "Directors' interests 6.2%", page: 22, period: "FY2026" })],
      },
      financials: {
        body: "Cash at year end was A$18.4m [C6].",
        claims: [claim("C6", "Cash and equivalents were A$18.4m at 30 June 2026.", "company_reported", { sourceRef: "S1", excerpt: "Cash and cash equivalents 18,412", page: 31, period: "FY2026" })],
      },
      industry: {
        body: "Graphite demand depends on battery production [C7].",
        claims: [claim("C7", "Graphite demand is tied to battery production growth.", "analytical_inference")],
      },
      growth_and_risks: {
        body: "The main catalyst is a feasibility study due in 2027 [C8].",
        claims: [claim("C8", "The company expects to finish a feasibility study in 2027.", "company_guidance", { sourceRef: "S2", page: 12 })],
        whyThisCouldFail: {
          body: "Funding the build will likely need new shares [C9], and prices may stay low [C10].",
          claims: [
            claim("C9", "Building the project will likely need equity funding that dilutes holders.", "analytical_inference"),
            claim("C10", "Graphite prices could stay below the project's break-even for years.", "speculation"),
          ],
        },
      },
      assessment: {
        body: "Too early to judge quality [C11].",
        claims: [claim("C11", "There is not yet enough evidence to judge the project's economics.", "analytical_inference")],
        ratings: [
          { dimension: "business_quality", view: "insufficient_evidence", uncertainty: "high", reasoning: "No production yet [C2]." },
          { dimension: "financial_strength", view: "adequate", uncertainty: "medium", reasoning: "Cash covers near-term studies [C6]." },
          { dimension: "competitive_position", view: "insufficient_evidence", uncertainty: "high", reasoning: "Cost claims are unverified [C4]." },
          { dimension: "management_quality", view: "adequate", uncertainty: "medium", reasoning: "Directors own shares [C5]." },
          { dimension: "growth_prospects", view: "insufficient_evidence", uncertainty: "high", reasoning: "Depends on the study [C8]." },
          { dimension: "risk", view: "weak", uncertainty: "medium", reasoning: "Dilution is likely [C9]." },
          { dimension: "valuation", view: "insufficient_evidence", uncertainty: "high", reasoning: "No valuation yet; see the Valuation module [C11]." },
          { dimension: "attractiveness", view: "insufficient_evidence", uncertainty: "high", reasoning: "Wait for the study [C11]." },
        ],
        conclusion: "Insufficient evidence to form a view until the feasibility study is published [C11].",
      },
    },
    analyst: {
      metricsToTrack: [
        { name: "Cash at bank", latest: "42.5", unit: "A$m", period: "Q1 FY2027", worryIf: "falls_below", threshold: "20", why: "Below this a raise is likely before the study.", claimRef: "C6" },
        { name: "Shares on issue", worryIf: "rises", why: "Dilution reduces value per share." },
      ],
      catalysts: [{ date: "2027-03-01", certainty: "expected", description: "Made-up feasibility study release", whatToWatch: "Capital cost against the scoping study.", claimRef: "C8" }],
      ownership: { insiderPercent: "8.5", substantialHolders: [{ holder: "Made-up Holdings", percent: "6.1", asOf: "2026-11-30" }], claimRefs: ["C5"] },
      incentives: { summary: "Made-up: performance rights vest on the share price only, not on value per share.", claimRefs: [] },
      variantPerception: { consensus: "Made-up: the market treats the deposit as certain.", orionView: "Made-up: the study could show higher costs.", whyDifferent: "Made-up: costs in the region have risen.", claimRefs: ["C9"] },
      baseRates: [{ statement: "Made-up: most explorers never reach production." }],
      preMortem: { story: "Made-up: the study came in over budget and the raise was deeply discounted.", earlyWarnings: ["Study delayed", "Cash below A$20m"] },
    },
  };
}
