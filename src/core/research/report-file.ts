import { type CurrencyCode, SUPPORTED_CURRENCIES } from "@/core/finance";
import { isFollowedExchange, LISTING_EXCHANGE_CODES, LISTING_EXCHANGES } from "@/core/marketdata/exchanges";
import { STANDARD_LINES, type StandardLineCode } from "@/core/finance/statement-lines";
import { z } from "zod";
import { sourceTypeEnum } from "@/core/db/schema/evidence";
import { EVIDENCE_CATEGORIES } from "@/core/sources/evidence";
import { judgementHeavyWarning, olderFormatWarning, strictEvidenceIssues } from "./evidence-rules";
import { analystClaimRefs, AnalystFieldsSchema } from "./analyst-fields";
import { findPlaybook, PLAYBOOK_IDS } from "./playbooks";

/**
 * The Orion research file (issue #40, roadmap B7, D-018).
 *
 * Under D-018 research is written in ollie's Claude subscription sessions, saved
 * as one JSON file in this format and imported into Orion. API runs will later
 * return the same structure, so both paths go through this one schema.
 *
 * The file holds the seven sections of PRODUCT_SPEC §4. Every statement that
 * matters is a claim with exactly one of the eight evidence categories
 * (PRODUCT_SPEC §3). Section text cites claims with markers like [C12]; factual
 * claims cite a source from the file's source list.
 */

export const RESEARCH_FILE_FORMAT = "orion-research";
/**
 * Format 2 (issue #247) adds the stricter evidence rules in evidence-rules.ts.
 * Format 1 files still import, with a warning that those checks were skipped.
 */
export const RESEARCH_FILE_VERSION = 2;
export const SUPPORTED_RESEARCH_FILE_VERSIONS = [1, 2] as const;
/** Imports above this size are refused before parsing (CLAUDE.md §6). */
export const MAX_RESEARCH_FILE_BYTES = 1024 * 1024;

/** The seven sections, in report order (PRODUCT_SPEC §4). */
export const RESEARCH_SECTIONS = [
  { id: "business", number: 1, title: "Business analysis" },
  { id: "competitive_advantages", number: 2, title: "Competitive advantages" },
  { id: "management", number: 3, title: "Management and capital allocation" },
  { id: "financials", number: 4, title: "Financial analysis" },
  { id: "industry", number: 5, title: "Industry and macro" },
  { id: "growth_and_risks", number: 6, title: "Growth and risks" },
  { id: "assessment", number: 7, title: "Overall assessment" },
] as const;
export type ResearchSectionId = (typeof RESEARCH_SECTIONS)[number]["id"];

/** The dimensions the overall assessment must cover (PRODUCT_SPEC §4.7). */
export const ASSESSMENT_DIMENSIONS = [
  { id: "business_quality", label: "Business quality" },
  { id: "financial_strength", label: "Financial strength" },
  { id: "competitive_position", label: "Competitive position" },
  { id: "management_quality", label: "Management quality" },
  { id: "growth_prospects", label: "Growth prospects" },
  { id: "risk", label: "Risk" },
  { id: "valuation", label: "Valuation" },
  { id: "attractiveness", label: "Attractiveness" },
] as const;
export type AssessmentDimension = (typeof ASSESSMENT_DIMENSIONS)[number]["id"];

/** A view may be "insufficient evidence": Orion must not force a positive or negative view. */
export const ASSESSMENT_VIEWS = ["strong", "adequate", "weak", "insufficient_evidence"] as const;
export const UNCERTAINTY_LEVELS = ["low", "medium", "high"] as const;

const CATEGORY_IDS = EVIDENCE_CATEGORIES.map((c) => c.id) as [string, ...string[]];
const FACTUAL = new Set<string>(EVIDENCE_CATEGORIES.filter((c) => c.needsSource).map((c) => c.id));

const isoDate = z.iso.date({ message: "Use a date like 2026-12-16." });
const text = (max: number) => z.string().trim().min(1, "Must not be empty.").max(max);
const sourceRef = z.string().regex(/^S\d{1,4}$/, "Source refs look like S1, S2...");
const claimRef = z.string().regex(/^C\d{1,4}$/, "Claim refs look like C1, C2...");
const MARKER = /\[(C\d{1,4})\]/g;

export const ResearchSourceSchema = z.strictObject({
  ref: sourceRef,
  type: z.enum(sourceTypeEnum.enumValues),
  title: text(300),
  publisher: text(200),
  /** Where ollie can open it. Must be the document itself, not a search page. */
  url: z.url({ protocol: /^https?$/, message: "Give the source's web address (http or https)." }).max(2000),
  /** Required from format 2. */
  publishedOn: isoDate.optional(),
  retrievedOn: isoDate,
  /** The period the source covers as a token, e.g. "FY2026" or "H1 FY2026" (a token from format 2). */
  periodCovered: text(40).optional(),
});

/** Scale words a reported figure can be in (issue #239). */
export const FIGURE_UNITS = { units: "1", thousands: "1000", millions: "1000000", billions: "1000000000" } as const;

/**
 * A company-reported figure in a claim, machine-readable, so Orion can audit it
 * against stored statements (issue #239). Optional; give it with `period`.
 */
export const ResearchFigureSchema = z.strictObject({
  line: z.enum(STANDARD_LINES.map((l) => l.code) as [StandardLineCode, ...StandardLineCode[]], { message: "Use one of Orion's standard statement lines." }),
  value: z.string().regex(/^-?\d+(\.\d+)?$/, "Write the figure as digits, e.g. 412.3 or -12."),
  unit: z.enum(Object.keys(FIGURE_UNITS) as [keyof typeof FIGURE_UNITS, ...(keyof typeof FIGURE_UNITS)[]]),
  currency: z.string().regex(/^[A-Z]{3}$/, "Use a three-letter currency code such as AUD."),
});
export type ResearchFigure = z.infer<typeof ResearchFigureSchema>;

export const ResearchClaimSchema = z.strictObject({
  ref: claimRef,
  text: text(2000),
  category: z.enum(CATEGORY_IDS as [ResearchCategory, ...ResearchCategory[]]),
  /** Required for categories 1-5 (facts, reported figures, guidance, consensus, external opinion). */
  sourceRef: sourceRef.optional(),
  /** Words quoted from the source that support the claim. Required for categories 1 and 2 from format 2. */
  excerpt: text(1500).optional(),
  page: z.int().positive().optional(),
  /** Financial period the claim is about, e.g. "FY2026" or "Q3 FY2026" (a token from format 2). */
  period: text(40).optional(),
  /** The reported figure in a company_reported claim, for the statement audit (issue #239). */
  figure: ResearchFigureSchema.optional(),
});
type ResearchCategory = (typeof EVIDENCE_CATEGORIES)[number]["id"];

const SectionSchema = z.strictObject({
  /** Markdown. Cite claims inline with markers such as [C3]. */
  body: text(40_000),
  claims: z.array(ResearchClaimSchema).min(1, "Each section needs at least one claim."),
});

const AssessmentItemSchema = z.strictObject({
  dimension: z.enum(ASSESSMENT_DIMENSIONS.map((d) => d.id) as [AssessmentDimension, ...AssessmentDimension[]]),
  view: z.enum(ASSESSMENT_VIEWS),
  uncertainty: z.enum(UNCERTAINTY_LEVELS),
  /** Why, citing claims with markers. */
  reasoning: text(4000),
});

const sections = {
  business: SectionSchema,
  competitive_advantages: SectionSchema,
  management: SectionSchema,
  financials: SectionSchema,
  industry: SectionSchema,
  growth_and_risks: SectionSchema.extend({
    /** The case against the thesis: how an investor could lose money here. Required. */
    whyThisCouldFail: SectionSchema,
  }),
  assessment: SectionSchema.extend({
    ratings: z.array(AssessmentItemSchema),
    /** One-paragraph conclusion; "insufficient evidence" is an allowed answer. */
    conclusion: text(4000),
  }),
} satisfies Record<ResearchSectionId, z.ZodType>;

const BaseSchema = z.strictObject({
  format: z.literal(RESEARCH_FILE_FORMAT),
  formatVersion: z.union(SUPPORTED_RESEARCH_FILE_VERSIONS.map((v) => z.literal(v))),
  security: z.strictObject({
    exchange: z.enum(LISTING_EXCHANGE_CODES),
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9.\-]{1,10}$/, "Use the ticker, e.g. WA1 or MSFT."),
    name: text(200),
    /** The currency the shares trade in, when it is not the usual one of an exchange Orion does not follow (D-166). */
    currency: z.enum(SUPPORTED_CURRENCIES as [CurrencyCode, ...CurrencyCode[]]).optional(),
  }).refine((s) => !s.currency || !isFollowedExchange(s.exchange) || s.currency === LISTING_EXCHANGES[s.exchange], {
    path: ["currency"],
    message: "Leave currency out for ASX, NASDAQ and NYSE: their shares trade in the exchange's own currency.",
  }),
  /** Date the research reflects; information after this date is not considered. */
  asOf: isoDate,
  producedBy: z.strictObject({
    /** e.g. "claude.ai" or "Claude Code". */
    tool: text(80),
    /** e.g. "Claude Opus 5.5". */
    model: text(80),
  }),
  /** The company-type playbook the research followed (issue #237); absent in files made before playbooks. */
  playbook: z.strictObject({ id: z.enum(PLAYBOOK_IDS), version: z.number().int().positive() }).optional(),
  /** Two or three sentences for lists and the dashboard. */
  summary: text(1500),
  sources: z.array(ResearchSourceSchema).min(1, "List at least one source."),
  sections: z.strictObject(sections),
  /** Structured analyst fields (issue #248): metrics to track, catalysts, ownership, incentives, variant perception, base rates, pre-mortem. */
  analyst: AnalystFieldsSchema.optional(),
});

export type ResearchFile = z.infer<typeof BaseSchema>;
export type ResearchClaim = z.infer<typeof ResearchClaimSchema>;
export type ResearchSource = z.infer<typeof ResearchSourceSchema>;

/** A section body with its claims, as stored (the risks section's "why this could fail" is its own part). */
export interface ResearchPart {
  key: ResearchSectionId | "why_this_could_fail";
  title: string;
  body: string;
  claims: ResearchClaim[];
}

/** Every body of text in the file with the claims it carries, in report order. */
export function researchParts(file: ResearchFile): ResearchPart[] {
  const parts: ResearchPart[] = [];
  for (const section of RESEARCH_SECTIONS) {
    const content = file.sections[section.id];
    parts.push({ key: section.id, title: section.title, body: content.body, claims: content.claims });
    if (section.id === "growth_and_risks") {
      const fail = file.sections.growth_and_risks.whyThisCouldFail;
      parts.push({ key: "why_this_could_fail", title: "Why this could fail", body: fail.body, claims: fail.claims });
    }
  }
  return parts;
}

/** Claim refs cited with [C..] markers in a piece of text. */
export function citedClaimRefs(body: string): string[] {
  return [...body.matchAll(MARKER)].map((m) => m[1]!);
}

/**
 * The full file schema: shape plus the cross-checks a shape cannot express.
 * Used both for imports and, later, as the output schema of API research runs.
 */
export const ResearchFileSchema = BaseSchema.superRefine((file, ctx) => {
  const issue = (message: string, path: (string | number)[]) => ctx.addIssue({ code: "custom", message, path });

  const sourceRefs = new Set<string>();
  file.sources.forEach((s, i) => {
    if (sourceRefs.has(s.ref)) issue(`Source ${s.ref} is listed twice.`, ["sources", i, "ref"]);
    sourceRefs.add(s.ref);
    if (s.retrievedOn > file.asOf) issue(`Source ${s.ref} was retrieved after the research date (${file.asOf}).`, ["sources", i, "retrievedOn"]);
    if (s.publishedOn && s.publishedOn > s.retrievedOn) issue(`Source ${s.ref} is published after it was retrieved.`, ["sources", i, "publishedOn"]);
  });

  const claimRefs = new Set<string>();
  const cited = new Set<string>();
  const located: { claim: ResearchClaim; path: (string | number)[] }[] = [];
  for (const part of researchParts(file)) {
    const path = part.key === "why_this_could_fail" ? ["sections", "growth_and_risks", "whyThisCouldFail"] : ["sections", part.key];
    part.claims.forEach((c, i) => {
      const at = [...path, "claims", i];
      located.push({ claim: c, path: at });
      if (claimRefs.has(c.ref)) issue(`Claim ${c.ref} is used twice; each claim needs its own ref.`, [...at, "ref"]);
      claimRefs.add(c.ref);
      if (FACTUAL.has(c.category) && !c.sourceRef) issue(`Claim ${c.ref} is ${c.category} and must cite a source.`, [...at, "sourceRef"]);
      if (c.sourceRef && !sourceRefs.has(c.sourceRef)) issue(`Claim ${c.ref} cites ${c.sourceRef}, which is not in the source list.`, [...at, "sourceRef"]);
      if ((c.excerpt || c.page) && !c.sourceRef) issue(`Claim ${c.ref} has an excerpt or page but no source.`, [...at, "sourceRef"]);
      if (c.figure && c.category !== "company_reported") issue(`Claim ${c.ref} has a figure, which only company_reported claims may carry.`, [...at, "figure"]);
      if (c.figure && !c.period) issue(`Claim ${c.ref} has a figure but no period.`, [...at, "period"]);
    });
    citedClaimRefs(part.body).forEach((ref) => cited.add(ref));
  }
  file.sections.assessment.ratings.forEach((r) => citedClaimRefs(r.reasoning).forEach((ref) => cited.add(ref)));
  citedClaimRefs(file.sections.assessment.conclusion).forEach((ref) => cited.add(ref));
  if (file.analyst) {
    for (const { ref, path } of analystClaimRefs(file.analyst)) {
      if (!claimRefs.has(ref)) issue(`The analyst fields cite ${ref}, but no claim has that ref.`, ["analyst", ...path]);
    }
  }

  if (file.formatVersion >= 2) for (const i of strictEvidenceIssues(file.sources, located)) issue(i.message, i.path);

  for (const ref of cited) if (!claimRefs.has(ref)) issue(`The text cites [${ref}], but no claim has that ref.`, ["sections"]);
  for (const part of researchParts(file)) {
    const inBody = new Set(citedClaimRefs(part.body));
    const uncited = part.claims.filter((c) => !inBody.has(c.ref) && !cited.has(c.ref)).map((c) => c.ref);
    if (uncited.length) issue(`${part.title}: claims ${uncited.join(", ")} are never cited in the text.`, ["sections", part.key]);
  }

  if (file.playbook) {
    const known = findPlaybook(file.playbook.id)!;
    if (file.playbook.version > known.version) issue(`Playbook ${file.playbook.id} has no version ${file.playbook.version} (latest is ${known.version}).`, ["playbook", "version"]);
  }

  const dims = new Set(file.sections.assessment.ratings.map((r) => r.dimension));
  if (dims.size !== file.sections.assessment.ratings.length) issue("Each assessment dimension may appear only once.", ["sections", "assessment", "ratings"]);
  const missing = ASSESSMENT_DIMENSIONS.filter((d) => !dims.has(d.id)).map((d) => d.label);
  if (missing.length) issue(`The assessment must rate: ${missing.join(", ")}.`, ["sections", "assessment", "ratings"]);
});

export interface ResearchFileWarning {
  message: string;
}

export type ResearchFileResult =
  | { ok: true; file: ResearchFile; warnings: ResearchFileWarning[] }
  | { ok: false; errors: string[] };

function formatPath(path: readonly PropertyKey[]): string {
  return path.map((p) => (typeof p === "number" ? `[${p}]` : `.${String(p)}`)).join("").replace(/^\./, "");
}

/** Things worth a reviewer's attention that do not make the file invalid. */
export function researchFileWarnings(file: ResearchFile): ResearchFileWarning[] {
  const warnings: ResearchFileWarning[] = [];
  const older = olderFormatWarning(file.formatVersion, RESEARCH_FILE_VERSION);
  if (older) warnings.push({ message: older });
  if (!file.analyst && file.formatVersion >= 2) warnings.push({ message: "No analyst fields (metrics to track, catalysts, ownership, incentives, variant perception, base rates, pre-mortem): they cannot be tracked or turned into alerts." });
  const used = new Set(researchParts(file).flatMap((p) => p.claims.map((c) => c.sourceRef)));
  const unused = file.sources.filter((s) => !used.has(s.ref)).map((s) => s.ref);
  if (unused.length) warnings.push({ message: `Sources ${unused.join(", ")} are listed but no claim cites them.` });
  const noExcerpt = researchParts(file)
    .flatMap((p) => p.claims)
    .filter((c) => FACTUAL.has(c.category) && !c.excerpt)
    .map((c) => c.ref);
  if (noExcerpt.length) warnings.push({ message: `Factual claims without a supporting excerpt: ${noExcerpt.join(", ")}. Check them against the source.` });
  const speculative = researchParts(file).flatMap((p) => p.claims).filter((c) => c.category === "speculation").length;
  if (speculative) warnings.push({ message: `${speculative} claim${speculative === 1 ? " is" : "s are"} speculation.` });
  const judgement = judgementHeavyWarning(researchParts(file).flatMap((p) => p.claims));
  if (judgement) warnings.push({ message: judgement });
  return warnings;
}

/** Parses and checks a research file's text. Errors are plain sentences with their location. */
export function parseResearchFile(raw: string): ResearchFileResult {
  if (new TextEncoder().encode(raw).byteLength > MAX_RESEARCH_FILE_BYTES) {
    return { ok: false, errors: [`The file is larger than ${MAX_RESEARCH_FILE_BYTES / 1024} KB.`] };
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (error) {
    return { ok: false, errors: [`The file is not valid JSON: ${(error as Error).message}`] };
  }
  const result = ResearchFileSchema.safeParse(json);
  if (!result.success) {
    return {
      ok: false,
      errors: result.error.issues.map((i) => (i.path.length ? `${formatPath(i.path)}: ${i.message}` : i.message)),
    };
  }
  return { ok: true, file: result.data, warnings: researchFileWarnings(result.data) };
}
