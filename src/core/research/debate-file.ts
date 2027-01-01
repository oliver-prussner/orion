import { LISTING_EXCHANGE_CODES } from "@/core/marketdata/exchanges";
import { z } from "zod";
import { EVIDENCE_CATEGORIES } from "@/core/sources/evidence";
import { citedClaimRefs, MAX_RESEARCH_FILE_BYTES, ResearchClaimSchema, ResearchSourceSchema } from "./report-file";

/**
 * Bull, bear and judge rounds on a published bear case (issue #235, PRODUCT_SPEC
 * §17). Learned from TradingAgents and FinRobot (both Apache-2.0; method only,
 * no code copied): for each bear argument a bull rebuttal, one bear reply, then
 * a judge's outcome. Same evidence rules as research and bear case files.
 */

export const DEBATE_FILE_FORMAT = "orion-debate";
export const DEBATE_FILE_VERSION = 1;

export const DEBATE_OUTCOMES = ["answered", "partly_answered", "unanswered"] as const;
export type DebateOutcome = (typeof DEBATE_OUTCOMES)[number];
export const OUTCOME_LABELS: Record<DebateOutcome, string> = {
  answered: "Answered",
  partly_answered: "Partly answered",
  unanswered: "Unanswered",
};

const FACTUAL = new Set<string>(EVIDENCE_CATEGORIES.filter((c) => c.needsSource).map((c) => c.id));
const isoDate = z.iso.date({ message: "Use a date like 2026-12-16." });
const text = (max: number) => z.string().trim().min(1, "Must not be empty.").max(max);

const SideSchema = z.strictObject({
  /** Markdown, citing this side's claims with markers such as [C3]. */
  body: text(6000),
  claims: z.array(ResearchClaimSchema).max(12),
});

export const DebateRoundSchema = z.strictObject({
  /** The bear case argument this round answers, numbered from 1 as on the bear case page. */
  argument: z.int().positive(),
  bullRebuttal: SideSchema,
  bearReply: SideSchema,
  outcome: z.enum(DEBATE_OUTCOMES),
  /** Why the judge reached the outcome. */
  judgeReasoning: text(3000),
  /** For a point not fully answered: a test that would show the thesis is broken. */
  suggestedKillCriterion: text(1000).optional(),
});

const BaseSchema = z.strictObject({
  format: z.literal(DEBATE_FILE_FORMAT),
  formatVersion: z.literal(DEBATE_FILE_VERSION),
  security: z.strictObject({
    exchange: z.enum(LISTING_EXCHANGE_CODES),
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9.\-]{1,10}$/, "Use the ticker, e.g. WA1 or MSFT."),
    name: text(200),
  }),
  /** The bear case version the rounds answer. */
  bearCaseVersion: z.int().positive(),
  asOf: isoDate,
  producedBy: z.strictObject({ tool: text(80), model: text(80) }),
  sources: z.array(ResearchSourceSchema),
  rounds: z.array(DebateRoundSchema).min(1, "Add one round per argument in the case against.").max(12),
  /** The judge's overall view in a few sentences. */
  judgeSummary: text(3000),
});

export type DebateFile = z.infer<typeof BaseSchema>;
export type DebateRound = z.infer<typeof DebateRoundSchema>;
export type DebateSide = "bull" | "bear";

export const DebateFileSchema = BaseSchema.superRefine((file, ctx) => {
  const issue = (message: string, path: (string | number)[]) => ctx.addIssue({ code: "custom", message, path });
  const sourceRefs = new Set<string>();
  file.sources.forEach((s, i) => {
    if (sourceRefs.has(s.ref)) issue(`Source ${s.ref} is listed twice.`, ["sources", i, "ref"]);
    sourceRefs.add(s.ref);
    if (s.retrievedOn > file.asOf) issue(`Source ${s.ref} was retrieved after the debate date (${file.asOf}).`, ["sources", i, "retrievedOn"]);
  });
  const arguments_ = new Set<number>();
  const claimRefs = new Set<string>();
  file.rounds.forEach((r, ri) => {
    if (arguments_.has(r.argument)) issue(`Argument ${r.argument} has two rounds.`, ["rounds", ri, "argument"]);
    arguments_.add(r.argument);
    for (const side of ["bullRebuttal", "bearReply"] as const) {
      const part = r[side];
      part.claims.forEach((c, ci) => {
        const at = ["rounds", ri, side, "claims", ci];
        if (claimRefs.has(c.ref)) issue(`Claim ${c.ref} is used twice; each claim needs its own ref.`, [...at, "ref"]);
        claimRefs.add(c.ref);
        if (FACTUAL.has(c.category) && !c.sourceRef) issue(`Claim ${c.ref} is ${c.category} and must cite a source.`, [...at, "sourceRef"]);
        if (c.sourceRef && !sourceRefs.has(c.sourceRef)) issue(`Claim ${c.ref} cites ${c.sourceRef}, which is not in the source list.`, [...at, "sourceRef"]);
      });
      const own = new Set(part.claims.map((c) => c.ref));
      const cited = new Set(citedClaimRefs(part.body));
      const label = side === "bullRebuttal" ? "bull rebuttal" : "bear reply";
      for (const ref of cited) if (!own.has(ref)) issue(`Round ${r.argument} ${label} cites [${ref}], which is not one of its claims.`, ["rounds", ri, side, "body"]);
      const uncited = part.claims.filter((c) => !cited.has(c.ref)).map((c) => c.ref);
      if (uncited.length) issue(`Round ${r.argument} ${label}: claims ${uncited.join(", ")} are never cited in its text.`, ["rounds", ri, side]);
    }
  });
});

export type DebateFileResult = { ok: true; file: DebateFile; warnings: string[] } | { ok: false; errors: string[] };

function formatPath(path: readonly PropertyKey[]): string {
  return path.map((p) => (typeof p === "number" ? `[${p}]` : `.${String(p)}`)).join("").replace(/^\./, "");
}

export function debateWarnings(file: DebateFile): string[] {
  const warnings: string[] = [];
  const noEvidence = file.rounds.filter((r) => r.bullRebuttal.claims.length === 0).map((r) => r.argument);
  if (noEvidence.length) warnings.push(`The bull rebuttal cites no claims in round${noEvidence.length === 1 ? "" : "s"} ${noEvidence.join(", ")}.`);
  const claims = file.rounds.flatMap((r) => [...r.bullRebuttal.claims, ...r.bearReply.claims]);
  const noExcerpt = claims.filter((c) => FACTUAL.has(c.category) && !c.excerpt).map((c) => c.ref);
  if (noExcerpt.length) warnings.push(`Factual claims without a supporting excerpt: ${noExcerpt.join(", ")}. Check them against the source.`);
  const noKill = file.rounds.filter((r) => r.outcome !== "answered" && !r.suggestedKillCriterion).map((r) => r.argument);
  if (noKill.length) warnings.push(`No suggested kill criterion for open point${noKill.length === 1 ? "" : "s"} ${noKill.join(", ")}.`);
  if (file.rounds.every((r) => r.outcome === "answered")) warnings.push("The judge found every point answered. Check the judge was not too easy on the bull side.");
  return warnings;
}

/**
 * Checks a debate file against the bear case it answers: the same version and
 * exactly one round for each of its arguments.
 */
export function debateMatchProblems(file: DebateFile, bearCase: { versionNumber: number; argumentCount: number }): string[] {
  const problems: string[] = [];
  if (file.bearCaseVersion !== bearCase.versionNumber) problems.push(`This debate answers case against ${file.bearCaseVersion}, not case against ${bearCase.versionNumber}.`);
  const covered = new Set(file.rounds.map((r) => r.argument));
  const missing = Array.from({ length: bearCase.argumentCount }, (_, i) => i + 1).filter((n) => !covered.has(n));
  const extra = [...covered].filter((n) => n > bearCase.argumentCount).sort((a, b) => a - b);
  if (missing.length) problems.push(`No round for argument${missing.length === 1 ? "" : "s"} ${missing.join(", ")}.`);
  if (extra.length) problems.push(`The case against has ${bearCase.argumentCount} argument${bearCase.argumentCount === 1 ? "" : "s"}; there is no argument ${extra.join(", ")}.`);
  return problems;
}

export function parseDebateFile(raw: string): DebateFileResult {
  if (new TextEncoder().encode(raw).byteLength > MAX_RESEARCH_FILE_BYTES) return { ok: false, errors: [`The file is larger than ${MAX_RESEARCH_FILE_BYTES / 1024} KB.`] };
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (error) {
    return { ok: false, errors: [`The file is not valid JSON: ${(error as Error).message}`] };
  }
  const format = typeof json === "object" && json !== null ? (json as { format?: unknown }).format : undefined;
  if (format === "orion-bear-case") return { ok: false, errors: ["This is a bear case, not a debate. Import it in the bear case section of the company page."] };
  if (format === "orion-research") return { ok: false, errors: ["This is a research file, not a debate. Import it on the Research page."] };
  const result = DebateFileSchema.safeParse(json);
  if (!result.success) return { ok: false, errors: result.error.issues.map((i) => (i.path.length ? `${formatPath(i.path)}: ${i.message}` : i.message)) };
  return { ok: true, file: result.data, warnings: debateWarnings(result.data) };
}

/** Counts per outcome, for summaries. */
export function outcomeCounts(rounds: readonly { outcome: DebateOutcome }[]): Record<DebateOutcome, number> {
  const counts: Record<DebateOutcome, number> = { answered: 0, partly_answered: 0, unanswered: 0 };
  for (const r of rounds) counts[r.outcome] += 1;
  return counts;
}
