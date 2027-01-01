import type { ListingExchange } from "@/core/marketdata/exchanges";
import { z } from "zod";
import { MODELS } from "@/core/ai/models";
import { definePrompt } from "@/core/ai/prompts";
import { EVIDENCE_CATEGORIES } from "@/core/sources/evidence";
import { SEVERITY_LABELS, VERDICT_LABELS, type BearCaseSeverity, type BearCaseVerdict } from "./bear-case-file";
import { DEBATE_FILE_FORMAT, DEBATE_FILE_VERSION, DebateFileSchema, type DebateFile } from "./debate-file";

/**
 * The debate template (issue #235). The rounds run in a new Claude chat that is
 * given the published bear case and nothing of ollie's research or thesis: the
 * bull side has to find its own evidence, so a point counts as answered only
 * when the public record answers it.
 */
export const DEBATE_TEMPLATE_VERSION = 1;

export interface DebateRequest {
  exchange: ListingExchange;
  code: string;
  name: string;
  /** The debate date (today). */
  asOf: string;
  bearCase: {
    versionNumber: number;
    asOf: string;
    summary: string;
    verdict: BearCaseVerdict;
    whyTheMarketMightBeRight: string;
    arguments: readonly {
      title: string;
      severity: BearCaseSeverity;
      body: string;
      whatWouldProveItWrong: string;
      claims: readonly { ref: string; text: string; category: string }[];
    }[];
  };
}

const categoryLines = EVIDENCE_CATEGORIES.map(
  (c) => `${c.number}. \`${c.id}\`: ${c.label}.${c.needsSource ? " Must cite a source." : " No source needed; say what it rests on."}`,
).join("\n");

export const DEBATE_INSTRUCTIONS = `You run a structured debate for Orion, a private investment research tool. An independent sceptic has written a bear case against owning one company's shares. You will play three roles in turn, for each bear argument:

1. **Bull advocate**: rebut the argument as strongly as the evidence allows. Search for and read primary sources (reports, filings, announcements, presentations). Do not repeat the company's marketing; answer the specific point.
2. **Bear advocate**: reply once to the rebuttal. Point out what it leaves open, gets wrong or assumes.
3. **Judge**: decide whether the bear point is \`answered\` (the rebuttal disposes of it on the evidence), \`partly_answered\` (it reduces the risk but leaves something material open) or \`unanswered\` (the risk stands). Explain why in \`judgeReasoning\`. For a point not fully answered, write \`suggestedKillCriterion\`: one concrete, checkable condition that would show an owner the thesis is broken (for example "net cash falls below A$20m without funding in place").

## Rules you must follow

- Never invent figures, sources, quotes or events. An honest "the evidence does not answer this" beats a made-up rebuttal. The judge must not reward confident wording; only evidence counts.
- Every statement that matters is a claim with exactly one evidence category:
${categoryLines}
- Report figures exactly as published, with currency, units and period. Do not calculate ratios or valuations yourself.
- Each side cites its own claims inline with markers such as [C1]. Every claim must be cited in its side's body. Claim refs (C1, C2...) and source refs (S1, S2...) are unique across the file. A side may have no claims (for example a bear reply that only points out a gap).
- Do not use information dated after the debate date.

## Structure

- \`bearCaseVersion\`: the bear case number given below.
- \`rounds\`: exactly one round per bear argument, using the argument's number (1, 2, 3...) in \`argument\`.
- \`judgeSummary\`: a few sentences on what is left standing.

## Output

Return only the JSON, with no text before or after it, in this shape (the JSON Schema follows):

\`\`\`json
{
  "format": "${DEBATE_FILE_FORMAT}",
  "formatVersion": ${DEBATE_FILE_VERSION},
  "security": { "exchange": "ASX", "code": "XYZ", "name": "Company name" },
  "bearCaseVersion": 1,
  "asOf": "YYYY-MM-DD",
  "producedBy": { "tool": "claude.ai", "model": "the model you are" },
  "sources": [{ "ref": "S1", "type": "annual_report", "title": "...", "publisher": "...", "url": "https://...", "publishedOn": "YYYY-MM-DD", "retrievedOn": "YYYY-MM-DD" }],
  "rounds": [{
    "argument": 1,
    "bullRebuttal": { "body": "... [C1] ...", "claims": [{ "ref": "C1", "text": "...", "category": "company_reported", "sourceRef": "S1", "excerpt": "...", "page": 12, "period": "FY2026" }] },
    "bearReply": { "body": "...", "claims": [] },
    "outcome": "partly_answered",
    "judgeReasoning": "...",
    "suggestedKillCriterion": "..."
  }],
  "judgeSummary": "..."
}
\`\`\``;

export function debateJsonSchema(): string {
  return JSON.stringify(z.toJSONSchema(DebateFileSchema, { io: "input", unrepresentable: "any" }), null, 2);
}

/** The bear case as the debate sees it: arguments numbered from 1, with their claims. */
export function bearCaseForDebate(bearCase: DebateRequest["bearCase"]): string {
  const args = bearCase.arguments
    .map((a, i) => {
      const claims = a.claims.map((c) => `- [${c.ref}] (${c.category}) ${c.text}`).join("\n");
      return `### Argument ${i + 1}: ${a.title} (${SEVERITY_LABELS[a.severity]})

${a.body}

What would prove it wrong: ${a.whatWouldProveItWrong}

Claims:
${claims}`;
    })
    .join("\n\n");
  return `Bear case ${bearCase.versionNumber}, as of ${bearCase.asOf}. Verdict: ${VERDICT_LABELS[bearCase.verdict]}.

Summary: ${bearCase.summary}

${args}

### Why the market might be right

${bearCase.whyTheMarketMightBeRight}`;
}

/** The text ollie pastes into a NEW Claude chat to run the rounds on one bear case. */
export function debateSessionPrompt(request: DebateRequest): string {
  return `${DEBATE_INSTRUCTIONS}

## JSON Schema

\`\`\`json
${debateJsonSchema()}
\`\`\`

## The bear case

${bearCaseForDebate(request.bearCase)}

## Your task

Run one round for each of the ${request.bearCase.arguments.length} bear argument${request.bearCase.arguments.length === 1 ? "" : "s"} above on ${request.name} (${request.exchange}: ${request.code.toUpperCase()}). The debate date is ${request.asOf}. Search for and read the evidence before writing each side. Return the JSON file only.`;
}

export const debatePrompt = definePrompt<DebateRequest, DebateFile>({
  id: "research.debate",
  version: DEBATE_TEMPLATE_VERSION,
  model: MODELS.opus.id,
  maxOutputTokens: 16_000,
  system: DEBATE_INSTRUCTIONS,
  render: (request) => `${bearCaseForDebate(request.bearCase)}\n\nRun the rounds on ${request.name} (${request.exchange}: ${request.code.toUpperCase()}) as of ${request.asOf}. Return the JSON file only.`,
  outputSchema: DebateFileSchema,
});
