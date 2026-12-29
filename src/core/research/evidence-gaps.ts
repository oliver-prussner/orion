import { daysBetween, toDecimal, type Decimal, type PlainDate, type ScoreKind, type ScoreTemplate } from "@/core/finance";
import type { ScoreRun } from "@/core/db/repositories/score-runs";
import type { ScoreDraft } from "@/core/db/repositories/score-drafts";
import { automaticKeys, type NotFound } from "./score-templates";

/**
 * What a company's score still lacks (D-084): every factor without evidence,
 * how much of the score rests on it, and who can fill it. "Not enough
 * evidence" then says what to do next, on the company page and to Claude
 * through the connector. Pure.
 */

/** Share of a score's points that needs evidence before Orion gives a total (grade C). */
export const ENOUGH_EVIDENCE = toDecimal("0.5");

/**
 * Who fills a gap: ollie saves what Claude proposed; Orion measures it itself;
 * Claude copies a line from the annual report, or looks it up; Claude looked and
 * found no source to cite (D-141); nobody, because the figure needs more years or
 * has no meaning for this company yet.
 */
export type GapFiller = "ollie" | "orion" | "claude_report" | "claude_research" | "not_found" | "nobody";

/** After this many days a factor nobody could find is worth another look: a company reports twice a year. */
export const LOOK_AGAIN_DAYS = 120;

export interface EvidenceGap {
  readonly key: string;
  readonly label: string;
  /** Points of 100 that rest on this factor. */
  readonly points: Decimal;
  readonly filler: GapFiller;
  /** Why it is missing or what fills it, in words. */
  readonly why: string;
  /** What ollie has to accept first, when Claude has already prepared it. */
  readonly waitsOn?: Prepared;
}

/** Work Claude has done that waits for ollie, and that fills a gap once accepted. */
export type Prepared = "score" | "accounts" | "valuation" | "research";

export interface ScoreEvidence {
  readonly kind: ScoreKind;
  /** Share of the points backed by evidence in the saved score; zero when there is none. */
  readonly now: Decimal;
  /** The same once ollie saves what waits and Orion counts what it has since stored. */
  readonly next: Decimal;
  /** Largest first. */
  readonly gaps: readonly EvidenceGap[];
}

export interface ScoreEvidenceInput {
  readonly template: ScoreTemplate;
  readonly run: Pick<ScoreRun, "templateId" | "coverage" | "inputs"> | null;
  readonly draft: Pick<ScoreDraft, "templateId" | "judgements" | "metrics"> | null;
  /** What Orion can measure itself today, and why not the rest, by factor key. `all` gives one reason for every measured factor. */
  readonly measured: { readonly inputs: Readonly<Record<string, unknown>>; readonly gaps: Readonly<Record<string, string>> };
  /** The same if ollie accepted everything waiting for this company; left out when nothing but a score waits. */
  readonly accepted?: ScoreEvidenceInput["measured"];
  /** What else Claude has prepared for this company and ollie has not decided on yet. */
  readonly waiting?: ReadonlySet<Prepared>;
  /** Factors already looked for without a source to cite, and the day it is now. */
  readonly searched?: { readonly factors: Readonly<Record<string, NotFound>>; readonly today: PlainDate };
}

/** Said of a gap that Claude has already prepared the filling for. */
const PREPARED_WHY: Record<Prepared, string> = {
  score: "Claude has proposed this. It counts once you save the proposed score.",
  accounts: "Fuller accounts are waiting for you. Orion works this out once you import them.",
  valuation: "A valuation is waiting for you. Orion works this out once you save it.",
  research: "The research is waiting for you. Orion counts its checked claims once you accept it.",
};

/** Which waiting draft a figure Orion measures comes from. */
const comesFrom = (kind: ScoreKind, key: string): Prepared => (kind === "quality" ? "accounts" : key === "claims_checked" ? "research" : "valuation");

/** A line the stored accounts lack can be in the annual report; too few years or a loss cannot be fixed by reading it. */
const LINE_MISSING = /not reported|No annual statements/;

function measuredFiller(kind: ScoreKind, why: string): GapFiller {
  if (kind === "quality") return LINE_MISSING.test(why) ? "claude_report" : "nobody";
  if (/investment policy|priced holdings/.test(why)) return "ollie";
  if (/days of prices|days with a price|stored closes|stored price|exchange rate/.test(why)) return "orion";
  return "claude_research";
}

export function scoreEvidence({ template, run: anyRun, draft, measured, accepted = measured, waiting, searched }: ScoreEvidenceInput): ScoreEvidence {
  const run = anyRun?.templateId === template.id ? anyRun : null;
  const proposed = new Set(draft?.templateId === template.id ? [...Object.keys(draft.judgements), ...Object.keys(draft.metrics)] : []);
  const automatic = automaticKeys(template.kind);
  // Saving a proposal replaces the judgements of the score before it, so only what it holds counts then.
  const judged = proposed.size > 0 ? proposed : new Set(Object.keys(run?.inputs ?? {}));
  let next = toDecimal(0);
  const gaps: EvidenceGap[] = [];
  for (const pillar of template.pillars) {
    const shares = pillar.subFactors.reduce((s, f) => s + (f.share ?? 1), 0);
    for (const f of pillar.subFactors) {
      const points = toDecimal(pillar.weight).times(f.share ?? 1).dividedBy(shares);
      const has = f.key in measured.inputs;
      const after = f.key in accepted.inputs;
      if (has || after || judged.has(f.key)) next = next.plus(points);
      if (run && f.key in run.inputs) continue;
      const looked = searched?.factors[f.key];
      const gap = (filler: GapFiller, why: string) => {
        const forClaude = filler === "claude_report" || filler === "claude_research";
        const found = forClaude && looked && searched ? { filler: daysBetween(looked.on, searched.today) > LOOK_AGAIN_DAYS ? filler : ("not_found" as const), why: `Looked for on ${looked.on}: ${looked.reason}` } : { filler, why };
        gaps.push({ key: f.key, label: f.label, points, ...found });
      };
      const waits = (on: Prepared) => gaps.push({ key: f.key, label: f.label, points, filler: "ollie", why: PREPARED_WHY[on], waitsOn: on });
      // What is still missing with everything accepted is what is left to do.
      const reason = automatic.has(f.key) ? (accepted.gaps[f.key] ?? accepted.gaps.all) : undefined;
      const from = comesFrom(template.kind, f.key);
      if (proposed.has(f.key)) waits("score");
      else if (has) gap("orion", "Orion has this now and counts it at its next morning run.");
      else if (after && waiting?.has(from)) waits(from);
      else if (reason) gap(measuredFiller(template.kind, reason), reason);
      else gap("claude_research", f.kind === "rubric" ? "A judgement from the company's reports and independent sources." : "A figure from the company's reports or independent sources.");
    }
  }
  return { kind: template.kind, now: run ? toDecimal(run.coverage) : toDecimal(0), next: next.dividedBy(100), gaps: gaps.sort((a, b) => b.points.comparedTo(a.points)) };
}
