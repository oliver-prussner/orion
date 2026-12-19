import type { DebateFile } from "../debate-file";

/**
 * Made-up bull, bear and judge rounds on the example bear case, for tests and
 * the end-to-end flow. The company, figures and sources are invented.
 */
export function exampleDebateFile(): DebateFile {
  return {
    format: "orion-debate",
    formatVersion: 1,
    security: { exchange: "ASX", code: "EGX", name: "Example Graphite Ltd (made-up)" },
    bearCaseVersion: 1,
    asOf: "2026-12-18",
    producedBy: { tool: "claude.ai", model: "Claude Opus 5.5" },
    sources: [
      {
        ref: "S1",
        type: "company_announcement",
        title: "Example Graphite Ltd: conditional debt term sheet",
        publisher: "Example Graphite Ltd",
        url: "https://example.com/egx/debt-term-sheet.pdf",
        publishedOn: "2026-11-02",
        retrievedOn: "2026-12-18",
      },
    ],
    rounds: [
      {
        argument: 1,
        bullRebuttal: {
          body: "The company has a conditional term sheet for project debt [C1], which would cut the equity needed.",
          claims: [
            {
              ref: "C1",
              text: "The company signed a non-binding term sheet for up to US$80m of project debt.",
              category: "company_reported",
              sourceRef: "S1",
              excerpt: "non-binding term sheet for up to US$80 million",
              page: 1,
            },
          ],
        },
        bearReply: { body: "A non-binding term sheet is not funding; conditions and timing are open [C2].", claims: [{ ref: "C2", text: "Non-binding term sheets often change or lapse before financial close.", category: "analytical_inference" }] },
        outcome: "partly_answered",
        judgeReasoning: "Debt would reduce dilution, but nothing is binding yet, so the risk is smaller but still open.",
        suggestedKillCriterion: "No binding debt facility signed by 30 June 2027.",
      },
      {
        argument: 2,
        bullRebuttal: { body: "Long-term demand growth may lift prices [C3].", claims: [{ ref: "C3", text: "Battery demand could tighten graphite supply.", category: "speculation" }] },
        bearReply: { body: "Speculation about demand does not answer a price assumption that sits above the current market.", claims: [] },
        outcome: "unanswered",
        judgeReasoning: "The rebuttal offers only speculation; the price risk stands.",
        suggestedKillCriterion: "Contract prices below the study's deck for two consecutive quarters.",
      },
    ],
    judgeSummary: "The funding point is partly answered by a non-binding debt offer; the price point is unanswered.",
  };
}
