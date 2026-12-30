import { isFollowedExchange, LISTING_EXCHANGES, type ListingExchange, listingNote } from "@/core/marketdata/exchanges";
import { STANDARD_LINES } from "@/core/finance/statement-lines";
import { z } from "zod";
import { MODELS } from "@/core/ai/models";
import { definePrompt } from "@/core/ai/prompts";
import { EVIDENCE_CATEGORIES } from "@/core/sources/evidence";
import { ANALYST_FIELDS_INSTRUCTIONS } from "./analyst-fields";
import { EVIDENCE_RULES_INSTRUCTIONS } from "./evidence-rules";
import { findPlaybook, playbookInstructions, type PlaybookId } from "./playbooks";
import {
  ASSESSMENT_DIMENSIONS,
  RESEARCH_FILE_FORMAT,
  RESEARCH_FILE_VERSION,
  RESEARCH_SECTIONS,
  ResearchFileSchema,
  type ResearchFile,
} from "./report-file";

/**
 * The research template (issue #40). The same instructions serve a Claude
 * subscription session today (D-018: ollie pastes them in, then imports the
 * file) and an API run later (the prompt definition below).
 */

/** 2: format 2 evidence rules (issue #247). 3: structured analyst fields (issue #248). */
export const RESEARCH_TEMPLATE_VERSION = 4;

export interface ResearchRequest {
  exchange: ListingExchange;
  code: string;
  name: string;
  /** Today's date in Sydney, which becomes the file's asOf. */
  asOf: string;
  /** Company-type playbook (issue #237); "general" when not given. */
  playbook?: PlaybookId;
}

/** What changes for a company on an exchange Orion does not follow (D-166). */
const elsewhere = (exchange: ListingExchange): string =>
  isFollowedExchange(exchange) ? "" : `\n\n${listingNote(exchange)} If the shares trade in another currency than ${LISTING_EXCHANGES[exchange]}, add it to \`security\`, such as \`"currency": "USD"\`.`;

const categoryLines = EVIDENCE_CATEGORIES.map(
  (c) => `${c.number}. \`${c.id}\`: ${c.label}.${c.needsSource ? " Must cite a source." : " No source needed; say what it rests on."}`,
).join("\n");

const sectionLines = RESEARCH_SECTIONS.map((s) => `${s.number}. \`${s.id}\`: ${s.title}`).join("\n");
const dimensionLines = ASSESSMENT_DIMENSIONS.map((d) => `\`${d.id}\``).join(", ");

export const RESEARCH_INSTRUCTIONS = `You are writing an equity research report for Orion, a private investment research tool. Your output is one JSON file that Orion imports and checks automatically. Accuracy and honest uncertainty matter far more than length or a confident conclusion.

## Rules you must follow

- Never invent figures, sources, quotes, estimates or guidance. If you cannot find or verify something, say so in the text and leave it out of the claims.
- If you have Orion's tools, read web pages and US filings with \`read_web_page\` and long PDF reports with \`read_report_pages\`: your own web reader has an hourly limit that every research session shares. \`search_us_filings\` finds every US filing that names a company, product or risk, such as a customer's or rival's own report.
- Use primary sources first: annual, half-year and quarterly reports, financial statements, regulatory filings (ASX announcements, SEC filings), company announcements, investor presentations, earnings calls. Reputable secondary sources only supplement these.
- Every statement that matters to an investment decision is a claim with exactly one evidence category:
${categoryLines}
- Keep categories honest: management saying they have a moat is \`company_guidance\` or \`company_reported\`, never \`verified_fact\`. Your own reasoning is \`analytical_inference\`. Anything you are guessing is \`speculation\`.
- Report financial figures exactly as the company reported them, with currency, units and period (e.g. "Revenue A$412.3m in FY2026"). Do not calculate ratios, growth rates, margins or valuations yourself: Orion's finance library computes those from stored statements. You may describe a trend in words when the reported figures show it.
- When a \`company_reported\` claim states a figure from the income statement, balance sheet or cash flow statement, also give it as \`figure\` with its \`period\`, so Orion can check it against stored statements: \`{ "line": "revenue", "value": "412.3", "unit": "millions", "currency": "AUD" }\`. Lines: ${STANDARD_LINES.map((l) => l.code).join(", ")}. Units: units, thousands, millions, billions. Use the value as reported, with the company's sign (expenses positive, losses negative).
- Give every source a working URL to the document itself, the date it was published and the date you retrieved it.
${EVIDENCE_RULES_INSTRUCTIONS}
- Keep each figure in its original currency and accounting basis. If you adjust or normalise anything, say what and why.
- Do not use information dated after the research date.
- You may conclude "insufficient evidence". Do not force a positive or negative view.

## Structure

The report has seven sections, in this order:
${sectionLines}

Each section has a Markdown \`body\` and a list of \`claims\`. Cite claims inline in the body with markers such as [C1]. Every claim must be cited somewhere, and every marker must match a claim. Claim refs (C1, C2...) and source refs (S1, S2...) are unique across the whole file.

Section 6 (\`growth_and_risks\`) also has \`whyThisCouldFail\`: a body and claims that argue against owning the stock and describe the paths to a permanent loss of capital. Make it as strong as the bull case.

Section 7 (\`assessment\`) also has \`ratings\`, one for each of: ${dimensionLines}. Each rating has a \`view\` (strong, adequate, weak or insufficient_evidence), an \`uncertainty\` (low, medium or high) and \`reasoning\` that cites claims. Then a \`conclusion\` paragraph.

## Evidence Orion's scores need

Orion scores each company's quality from the research (D-041), and a factor without sourced evidence counts as missing. Where the company's reports or a named source allow it, include claims, with the source and the figure, for each of these:

- Industry or market growth a year, with the period it covers.
- The main competitors, and whether the company is gaining or losing market share.
- Pricing power: whether price rises have held without losing volume.
- How much of the company the board and management own, as a share of all shares.
- Governance: board independence, related-party dealings, remuneration tied to results, and any auditor change or qualified audit opinion.
- Guidance and promises: what management said it would deliver in the last two to three years, and how much was delivered on time.
- The largest customer's share of revenue, when it is disclosed.
- For an explorer or developer: resources and reserves (with the reporting code), cash runway in quarters, and permits still needed.

When something is not disclosed, say so in a claim rather than estimating it.

## Analyst fields

${ANALYST_FIELDS_INSTRUCTIONS}

## Output

Return only the JSON, with no text before or after it, in this shape (the JSON Schema follows):

\`\`\`json
{
  "format": "${RESEARCH_FILE_FORMAT}",
  "formatVersion": ${RESEARCH_FILE_VERSION},
  "security": { "exchange": "ASX", "code": "XYZ", "name": "Company name" },
  "asOf": "YYYY-MM-DD",
  "producedBy": { "tool": "claude.ai", "model": "the model you are" },
  "summary": "Two or three sentences.",
  "sources": [{ "ref": "S1", "type": "annual_report", "title": "...", "publisher": "...", "url": "https://...", "publishedOn": "YYYY-MM-DD", "retrievedOn": "YYYY-MM-DD", "periodCovered": "FY2026" }],
  "sections": {
    "business": { "body": "... [C1] ...", "claims": [{ "ref": "C1", "text": "...", "category": "company_reported", "sourceRef": "S1", "excerpt": "...", "page": 12, "period": "FY2026", "figure": { "line": "revenue", "value": "412.3", "unit": "millions", "currency": "AUD" } }] },
    "competitive_advantages": { "body": "...", "claims": [] },
    "management": { "body": "...", "claims": [] },
    "financials": { "body": "...", "claims": [] },
    "industry": { "body": "...", "claims": [] },
    "growth_and_risks": { "body": "...", "claims": [], "whyThisCouldFail": { "body": "...", "claims": [] } },
    "assessment": { "body": "...", "claims": [], "ratings": [{ "dimension": "business_quality", "view": "adequate", "uncertainty": "medium", "reasoning": "... [C4] ..." }], "conclusion": "..." }
  },
  "analyst": {
    "metricsToTrack": [{ "name": "Receipts from customers", "latest": "41.2", "unit": "A$m", "period": "Q1 FY2027", "worryIf": "falls", "why": "...", "claimRef": "C2" }],
    "catalysts": [{ "date": "YYYY-MM-DD", "certainty": "expected", "description": "...", "whatToWatch": "...", "claimRef": "C3" }],
    "ownership": { "insiderPercent": "8.5", "substantialHolders": [{ "holder": "...", "percent": "6.1", "asOf": "YYYY-MM-DD", "claimRef": "C5" }], "notes": "...", "claimRefs": [] },
    "incentives": { "summary": "...", "claimRefs": ["C6"] },
    "variantPerception": { "consensus": "...", "orionView": "...", "whyDifferent": "...", "claimRefs": [] },
    "baseRates": [{ "statement": "...", "claimRef": "C7" }],
    "preMortem": { "story": "...", "earlyWarnings": ["..."] }
  }
}
\`\`\`

Every \`claims\` list needs at least one claim.`;

/** JSON Schema of the file, generated from the Zod schema so the two never drift apart. */
export function researchJsonSchema(): string {
  return JSON.stringify(z.toJSONSchema(ResearchFileSchema, { io: "input", unrepresentable: "any" }), null, 2);
}

/** ollie's own checklist, a versioned addition to the template (issue #99). */
export interface ResearchChecklist {
  readonly versionNumber: number;
  readonly items: readonly string[];
}

/** The checklist as a section of the instructions, or "" when there is none. */
export function checklistInstructions(checklist: ResearchChecklist | null | undefined): string {
  if (!checklist || checklist.items.length === 0) return "";
  return `

## Checklist from past lessons (checklist version ${checklist.versionNumber})

ollie added these after looking back at earlier research. Address each one in the section it belongs to, with claims and sources like everything else; if one cannot be answered from the evidence, say so.

${checklist.items.map((item) => `- ${item}`).join("\n")}`;
}

/** The text ollie pastes into a Claude session to research one company. */
export function researchSessionPrompt(request: ResearchRequest, checklist?: ResearchChecklist | null): string {
  return `${RESEARCH_INSTRUCTIONS}${checklistInstructions(checklist)}${playbookInstructions(findPlaybook(request.playbook ?? "general")!)}

## JSON Schema

\`\`\`json
${researchJsonSchema()}
\`\`\`

## Your task

Research ${request.name} (${request.exchange}: ${request.code.toUpperCase()}). The research date is ${request.asOf}. Search for and read the company's latest reports and filings before writing. Return the JSON file only.${elsewhere(request.exchange)}`;
}

/** Orion reads this sentence back out of the summary as the note ollie accepts (`proposedChange`, D-125). */
export const SAY_WHAT_CHANGED =
  'End the summary with one to three sentences that start "This version adds", "corrects", "updates" or "replaces": what changed from the version before, and whether the conclusion moved.';

export interface PreviousResearch {
  versionNumber: number;
  asOf: string;
  summary: string;
  conclusion: string | null;
  sections: readonly { title: string; body: string }[];
}

/**
 * Instructions for refreshing published research (issue #106): the same
 * template, plus the previous version to check against. The result is
 * imported as a new draft linked to that version.
 */
export function researchRefreshPrompt(request: ResearchRequest, previous: PreviousResearch, checklist?: ResearchChecklist | null): string {
  const sections = previous.sections.map((s) => `### ${s.title}\n\n${s.body}`).join("\n\n");
  return `${researchSessionPrompt(request, checklist)}

## This is a refresh

Orion already holds version ${previous.versionNumber} of this research, as of ${previous.asOf}. It is below for reference only. Write a complete new file, not a list of edits:

- Look for everything the company and regulators have published since ${previous.asOf}, especially new results, guidance and announcements.
- Check every earlier claim again against its source. Keep what still holds, correct what has changed, and drop what you can no longer support.
- Do not copy earlier claims without checking them, and never treat the earlier version itself as a source.
- ${SAY_WHAT_CHANGED}

### Previous summary

${previous.summary}
${previous.conclusion ? `\n### Previous conclusion\n\n${previous.conclusion}\n` : ""}
${sections}`;
}

/** The same template as a versioned prompt for API runs once D-018 is lifted. */
export const researchReportPrompt = definePrompt<ResearchRequest, ResearchFile>({
  id: "research.company-report",
  version: RESEARCH_TEMPLATE_VERSION,
  model: MODELS.opus.id,
  maxOutputTokens: 32_000,
  system: RESEARCH_INSTRUCTIONS,
  render: (request) =>
    `Research ${request.name} (${request.exchange}: ${request.code.toUpperCase()}). The research date is ${request.asOf}. Return the JSON file only.`,
  outputSchema: ResearchFileSchema,
});
