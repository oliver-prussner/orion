import type { BearCaseFile } from "../bear-case-file";

/**
 * A made-up bear case for tests and the end-to-end flow. The company, figures
 * and sources are invented; nothing here describes a real security.
 */
export function exampleBearCaseFile(): BearCaseFile {
  return {
    format: "orion-bear-case",
    formatVersion: 1,
    security: { exchange: "ASX", code: "EGX", name: "Example Graphite Ltd (made-up)" },
    asOf: "2026-12-17",
    producedBy: { tool: "claude.ai", model: "Claude Opus 5.5" },
    summary: "A made-up bear case: the project needs more money than the company has, and the graphite price may not support it.",
    sources: [
      {
        ref: "S1",
        type: "annual_report",
        title: "Example Graphite Ltd Annual Report 2026",
        publisher: "Example Graphite Ltd",
        url: "https://example.com/egx/annual-report-2026.pdf",
        publishedOn: "2026-09-30",
        retrievedOn: "2026-12-16",
        periodCovered: "FY2026",
      },
    ],
    arguments: [
      {
        title: "Funding gap means heavy dilution",
        body: "The company reported cash of A$12.0m [C1] against a build cost it has not yet funded, so new shares are likely [C2].",
        severity: "thesis_breaking",
        whatWouldProveItWrong: "A binding debt or offtake prepayment covering most of the build cost.",
        claims: [
          { ref: "C1", text: "Cash at 30 June 2026 was A$12.0m.", category: "company_reported", sourceRef: "S1", excerpt: "cash and cash equivalents of $12.0 million", page: 18, period: "FY2026" },
          { ref: "C2", text: "Without other funding, the build would need a large share issue.", category: "analytical_inference" },
        ],
      },
      {
        title: "Price assumptions look generous",
        body: "The study's price deck may be above where the market settles [C3].",
        severity: "major",
        whatWouldProveItWrong: "Contract prices at or above the study's deck for several years.",
        claims: [{ ref: "C3", text: "Graphite prices could stay below the study's assumption.", category: "speculation" }],
      },
    ],
    whyTheMarketMightBeRight: "The share price may already reflect a likely capital raising at a discount.",
    verdict: "moderate",
  };
}
