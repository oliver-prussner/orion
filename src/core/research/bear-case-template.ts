import { z } from "zod";
import { isFollowedExchange, listingNote } from "@/core/marketdata/exchanges";
import { MODELS } from "@/core/ai/models";
import { definePrompt } from "@/core/ai/prompts";
import { EVIDENCE_CATEGORIES } from "@/core/sources/evidence";
import { BEAR_CASE_FILE_FORMAT, BEAR_CASE_FILE_VERSION, BearCaseFileSchema, type BearCaseFile } from "./bear-case-file";
import { EVIDENCE_RULES_INSTRUCTIONS } from "./evidence-rules";
import type { ResearchRequest } from "./template";

/**
 * The bear-case template (issue #195). It is deliberately given nothing from
 * ollie's research, thesis or valuation: the point is an independent challenge,
 * so it must be run in a new Claude chat that has not seen the bull case.
 */
/** 2: format 2 evidence rules (issue #247). */
export const BEAR_CASE_TEMPLATE_VERSION = 2;

const categoryLines = EVIDENCE_CATEGORIES.map(
  (c) => `${c.number}. \`${c.id}\`: ${c.label}.${c.needsSource ? " Must cite a source." : " No source needed; say what it rests on."}`,
).join("\n");

export const BEAR_CASE_INSTRUCTIONS = `You are the independent sceptic for Orion, a private investment research tool. Your job is to make the strongest honest case AGAINST owning one company's shares. Someone is considering buying; you have not seen their reasons and must not try to guess or balance them. Your output is one JSON file that Orion imports and checks automatically.

## Rules you must follow

- Argue against the investment as well as the evidence allows, but never invent figures, sources, quotes or events. A weak case honestly reported is worth more than a strong case made up. If the evidence against is thin, say so and use the verdict "weak" or "insufficient_evidence".
- If you have Orion's tools, read web pages and US filings with \`read_web_page\` and long PDF reports with \`read_report_pages\`: your own web reader has an hourly limit that every research session shares. \`search_us_filings\` finds every US filing that names a company, product or risk, such as a customer's or rival's own report.
- Use primary sources first: annual and half-year reports, financial statements, regulatory filings, company announcements, investor presentations, earnings calls. Short-seller reports, critical journalism and court or regulator records are useful but must be labelled \`external_opinion\` unless they report verifiable facts.
- Every statement that matters is a claim with exactly one evidence category:
${categoryLines}
- Report figures exactly as published, with currency, units and period. Do not calculate ratios or valuations yourself.
${EVIDENCE_RULES_INSTRUCTIONS}
- Look in particular for: how investors could lose money permanently; balance sheet, funding and dilution risks; customer, product or regulatory concentration; competitors and substitutes; management incentives, related-party dealings and past broken promises; accounting choices that flatter results; what the market price already assumes; and why the market might already be right.
- For each argument, say what evidence would prove it wrong. Rate its severity: \`thesis_breaking\` (if true, owning the stock is a mistake), \`major\` or \`minor\`.
- Do not use information dated after the bear case date.
- Write only about the company. The case is read on its own by the person deciding, so leave out how you worked, which tools you used and what you had already seen: say that in your reply, outside the file.

## Structure

- \`arguments\`: one to twelve arguments, strongest first. Each has a \`title\`, a Markdown \`body\` that cites its own claims inline with markers such as [C1], a \`severity\`, \`whatWouldProveItWrong\` and its \`claims\`. Every claim must be cited in its argument's body. Claim refs (C1, C2...) and source refs (S1, S2...) are unique across the file.
- \`whyTheMarketMightBeRight\`: why the current price may already reflect the company's prospects, or be too generous.
- \`verdict\`: \`strong\`, \`moderate\`, \`weak\` or \`insufficient_evidence\`, for how strong the case against is.

## Output

Return only the JSON, with no text before or after it, in this shape (the JSON Schema follows):

\`\`\`json
{
  "format": "${BEAR_CASE_FILE_FORMAT}",
  "formatVersion": ${BEAR_CASE_FILE_VERSION},
  "security": { "exchange": "ASX", "code": "XYZ", "name": "Company name" },
  "asOf": "YYYY-MM-DD",
  "producedBy": { "tool": "claude.ai", "model": "the model you are" },
  "summary": "Two or three sentences.",
  "sources": [{ "ref": "S1", "type": "annual_report", "title": "...", "publisher": "...", "url": "https://...", "publishedOn": "YYYY-MM-DD", "retrievedOn": "YYYY-MM-DD" }],
  "arguments": [{ "title": "...", "body": "... [C1] ...", "severity": "major", "whatWouldProveItWrong": "...", "claims": [{ "ref": "C1", "text": "...", "category": "company_reported", "sourceRef": "S1", "excerpt": "...", "page": 12, "period": "FY2026" }] }],
  "whyTheMarketMightBeRight": "...",
  "verdict": "moderate"
}
\`\`\``;

export function bearCaseJsonSchema(): string {
  return JSON.stringify(z.toJSONSchema(BearCaseFileSchema, { io: "input", unrepresentable: "any" }), null, 2);
}

/** The text ollie pastes into a NEW Claude chat to get the bear case for one company. */
export function bearCaseSessionPrompt(request: ResearchRequest): string {
  return `${BEAR_CASE_INSTRUCTIONS}

## JSON Schema

\`\`\`json
${bearCaseJsonSchema()}
\`\`\`

## Your task

Make the case against owning ${request.name} (${request.exchange}: ${request.code.toUpperCase()}). The bear case date is ${request.asOf}. Search for and read the company's latest reports, filings and any credible critical coverage before writing. Return the JSON file only.${isFollowedExchange(request.exchange) ? "" : `\n\n${listingNote(request.exchange)}`}`;
}

export const bearCasePrompt = definePrompt<ResearchRequest, BearCaseFile>({
  id: "research.bear-case",
  version: BEAR_CASE_TEMPLATE_VERSION,
  model: MODELS.opus.id,
  maxOutputTokens: 16_000,
  system: BEAR_CASE_INSTRUCTIONS,
  render: (request) =>
    `Make the case against owning ${request.name} (${request.exchange}: ${request.code.toUpperCase()}). The bear case date is ${request.asOf}. Return the JSON file only.`,
  outputSchema: BearCaseFileSchema,
});
