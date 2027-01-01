import { LISTING_EXCHANGE_CODES } from "@/core/marketdata/exchanges";
import { z } from "zod";
import { EVIDENCE_CATEGORIES } from "@/core/sources/evidence";
import { judgementHeavyWarning, olderFormatWarning, strictEvidenceIssues } from "./evidence-rules";
import { citedClaimRefs, MAX_RESEARCH_FILE_BYTES, ResearchClaimSchema, ResearchSourceSchema } from "./report-file";

/**
 * The independent bear case (PRODUCT_SPEC §17, issue #195): a separate file,
 * written in its own Claude session apart from the research that argues for the
 * idea, that makes the strongest honest case against owning the stock. Same
 * evidence rules as research files: every argument cites claims, factual claims
 * cite sources.
 */

export const BEAR_CASE_FILE_FORMAT = "orion-bear-case";
/** Format 2 adds the stricter evidence rules of research format 2 (issue #247). */
export const BEAR_CASE_FILE_VERSION = 2;
export const SUPPORTED_BEAR_CASE_FILE_VERSIONS = [1, 2] as const;

export const BEAR_CASE_SEVERITIES = ["thesis_breaking", "major", "minor"] as const;
export type BearCaseSeverity = (typeof BEAR_CASE_SEVERITIES)[number];
export const SEVERITY_LABELS: Record<BearCaseSeverity, string> = { thesis_breaking: "Could end the case for it", major: "Major", minor: "Minor" };

/** The bear case's own verdict on how strong the case against is. */
export const BEAR_CASE_VERDICTS = ["strong", "moderate", "weak", "insufficient_evidence"] as const;
export type BearCaseVerdict = (typeof BEAR_CASE_VERDICTS)[number];
export const VERDICT_LABELS: Record<BearCaseVerdict, string> = {
  strong: "Strong case against",
  moderate: "Moderate case against",
  weak: "Weak case against",
  insufficient_evidence: "Insufficient evidence",
};

const FACTUAL = new Set<string>(EVIDENCE_CATEGORIES.filter((c) => c.needsSource).map((c) => c.id));
const isoDate = z.iso.date({ message: "Use a date like 2026-12-16." });
const text = (max: number) => z.string().trim().min(1, "Must not be empty.").max(max);

export const BearCaseArgumentSchema = z.strictObject({
  title: text(200),
  /** Markdown, citing claims with markers such as [C3]. */
  body: text(8000),
  severity: z.enum(BEAR_CASE_SEVERITIES),
  /** What evidence would show this argument is wrong. */
  whatWouldProveItWrong: text(2000),
  claims: z.array(ResearchClaimSchema).min(1, "Each argument needs at least one claim."),
});

const BaseSchema = z.strictObject({
  format: z.literal(BEAR_CASE_FILE_FORMAT),
  formatVersion: z.union(SUPPORTED_BEAR_CASE_FILE_VERSIONS.map((v) => z.literal(v))),
  security: z.strictObject({
    exchange: z.enum(LISTING_EXCHANGE_CODES),
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9.\-]{1,10}$/, "Use the ticker, e.g. WA1 or MSFT."),
    name: text(200),
  }),
  asOf: isoDate,
  producedBy: z.strictObject({ tool: text(80), model: text(80) }),
  /** Two or three sentences: the case against, in short. */
  summary: text(1500),
  sources: z.array(ResearchSourceSchema).min(1, "List at least one source."),
  arguments: z.array(BearCaseArgumentSchema).min(1, "Make at least one argument.").max(12),
  /** Why the market's current price may already be right, or too generous. */
  whyTheMarketMightBeRight: text(4000),
  verdict: z.enum(BEAR_CASE_VERDICTS),
});

export type BearCaseFile = z.infer<typeof BaseSchema>;
export type BearCaseArgument = z.infer<typeof BearCaseArgumentSchema>;

export const BearCaseFileSchema = BaseSchema.superRefine((file, ctx) => {
  const issue = (message: string, path: (string | number)[]) => ctx.addIssue({ code: "custom", message, path });
  const sourceRefs = new Set<string>();
  file.sources.forEach((s, i) => {
    if (sourceRefs.has(s.ref)) issue(`Source ${s.ref} is listed twice.`, ["sources", i, "ref"]);
    sourceRefs.add(s.ref);
    if (s.retrievedOn > file.asOf) issue(`Source ${s.ref} was retrieved after the bear case date (${file.asOf}).`, ["sources", i, "retrievedOn"]);
  });
  const claimRefs = new Set<string>();
  const located: Parameters<typeof strictEvidenceIssues>[1][number][] = [];
  file.arguments.forEach((a, ai) => {
    a.claims.forEach((c, ci) => {
      const at = ["arguments", ai, "claims", ci];
      located.push({ claim: c, path: at });
      if (claimRefs.has(c.ref)) issue(`Claim ${c.ref} is used twice; each claim needs its own ref.`, [...at, "ref"]);
      claimRefs.add(c.ref);
      if (FACTUAL.has(c.category) && !c.sourceRef) issue(`Claim ${c.ref} is ${c.category} and must cite a source.`, [...at, "sourceRef"]);
      if (c.sourceRef && !sourceRefs.has(c.sourceRef)) issue(`Claim ${c.ref} cites ${c.sourceRef}, which is not in the source list.`, [...at, "sourceRef"]);
    });
    const own = new Set(a.claims.map((c) => c.ref));
    const cited = new Set(citedClaimRefs(a.body));
    for (const ref of cited) if (!own.has(ref)) issue(`Argument "${a.title}" cites [${ref}], which is not one of its claims.`, ["arguments", ai, "body"]);
    const uncited = a.claims.filter((c) => !cited.has(c.ref)).map((c) => c.ref);
    if (uncited.length) issue(`Argument "${a.title}": claims ${uncited.join(", ")} are never cited in its text.`, ["arguments", ai]);
  });
  if (file.formatVersion >= 2) for (const i of strictEvidenceIssues(file.sources, located)) issue(i.message, i.path);
});

export type BearCaseFileResult = { ok: true; file: BearCaseFile; warnings: string[] } | { ok: false; errors: string[] };

function formatPath(path: readonly PropertyKey[]): string {
  return path.map((p) => (typeof p === "number" ? `[${p}]` : `.${String(p)}`)).join("").replace(/^\./, "");
}

export function bearCaseWarnings(file: BearCaseFile): string[] {
  const warnings: string[] = [];
  const older = olderFormatWarning(file.formatVersion, BEAR_CASE_FILE_VERSION);
  if (older) warnings.push(older);
  const claims = file.arguments.flatMap((a) => a.claims);
  const noExcerpt = claims.filter((c) => FACTUAL.has(c.category) && !c.excerpt).map((c) => c.ref);
  if (noExcerpt.length) warnings.push(`Factual claims without a supporting excerpt: ${noExcerpt.join(", ")}. Check them against the source.`);
  const speculative = claims.filter((c) => c.category === "speculation").length;
  if (speculative) warnings.push(`${speculative} claim${speculative === 1 ? " is" : "s are"} speculation.`);
  const judgement = judgementHeavyWarning(claims);
  if (judgement) warnings.push(judgement);
  if (!file.arguments.some((a) => a.severity !== "minor")) warnings.push("Every argument is marked minor. Check the bear case really tried to break the thesis.");
  return warnings;
}

export function parseBearCaseFile(raw: string): BearCaseFileResult {
  if (new TextEncoder().encode(raw).byteLength > MAX_RESEARCH_FILE_BYTES) return { ok: false, errors: [`The file is larger than ${MAX_RESEARCH_FILE_BYTES / 1024} KB.`] };
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (error) {
    return { ok: false, errors: [`The file is not valid JSON: ${(error as Error).message}`] };
  }
  if (typeof json === "object" && json !== null && (json as { format?: unknown }).format === "orion-research") {
    return { ok: false, errors: ["This is a research file, not a bear case. Import it on the Research page."] };
  }
  const result = BearCaseFileSchema.safeParse(json);
  if (!result.success) return { ok: false, errors: result.error.issues.map((i) => (i.path.length ? `${formatPath(i.path)}: ${i.message}` : i.message)) };
  return { ok: true, file: result.data, warnings: bearCaseWarnings(result.data) };
}
