import { loadPromisesKept } from "./promise-metric";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { pricesRepository } from "@/core/db/repositories/prices";
import { researchRepository, type ReportListItem } from "@/core/db/repositories/research";
import { unsavedRun, type ScoreRun } from "@/core/db/repositories/score-runs";
import { scoreDraftsRepository, type ScoreDraft } from "@/core/db/repositories/score-drafts";
import { valuationDraftsRepository, type ValuationDraft } from "@/core/db/repositories/valuation-drafts";
import { ValuationError, type PlainDate, type ScoreResult } from "@/core/finance";
import type { PortfolioDatabase } from "@/core/portfolio";
import { readOpportunities, type OpportunityReading, type ProposedEvidence } from "@/core/research/opportunity-facts";
import { statementsWithDraftsOf } from "@/core/research/proposed-statements";
import { newestDraft } from "@/core/research/waiting";
import { runValuation, type ValuationInputs, type ValuationOutputs } from "@/core/valuation/inputs";
import { buildOpportunityScore } from "@/core/research/opportunity-score";
import { buildQualityScore, QUALITY_TEMPLATES, QualityScoreError } from "@/core/research/quality-score";

/** What a company would score if ollie accepted everything Claude drafted for it. Null where no score is proposed. */
export interface ProposedScores {
  readonly quality: ScoreResult | null;
  readonly opportunity: ScoreResult | null;
  /** The same scores with what is behind them, as saved runs would hold them. */
  readonly runs: { readonly quality: ScoreRun | null; readonly opportunity: ScoreRun | null };
}

const NOTHING: ProposedScores = { quality: null, opportunity: null, runs: { quality: null, opportunity: null } };

/** A draft that no longer fits its template has no score to show; the Scores tab says why. */
function attempt<T>(work: () => T): T | null {
  try {
    return work();
  } catch (error) {
    if (error instanceof QualityScoreError || error instanceof ValuationError || (error instanceof Error && error.name === "ScoringError")) return null;
    throw error;
  }
}

const VALUED_LIMIT = 200;
const valued = new Map<string, ValuationOutputs>();

/**
 * `runValuation`, remembering recent answers. A full valuation takes several
 * milliseconds and lists of new companies ask for the same ones on every
 * screen; the same inputs always give the same answer.
 */
function valueDraft(inputs: ValuationInputs): ValuationOutputs {
  const key = JSON.stringify(inputs);
  const known = valued.get(key);
  if (known) return known;
  const outputs = runValuation(inputs);
  if (valued.size >= VALUED_LIMIT) valued.delete(valued.keys().next().value!);
  valued.set(key, outputs);
  return outputs;
}

function proposedValuation(draft: ValuationDraft, close: { close: { toString(): string }; date: string; currency: string } | undefined, today: PlainDate): ProposedEvidence["valuation"] {
  const inputs = { ...draft.inputs, ...(close && close.currency === draft.inputs.currency ? { price: close.close.toString(), priceDate: close.date } : {}) };
  return { method: "dcf", versionNumber: 1, asOf: today, currency: inputs.currency, inputs, outputs: valueDraft(inputs) };
}

/** One company whose drafts to read, with what is already known about it. */
interface CompanyDrafts {
  readonly securityId: string;
  readonly statements: ProposedEvidence["statements"];
  readonly quality: ScoreResult | null;
}

/** Lists the caller already holds, so they are not read again. */
export interface KnownLists {
  readonly reports?: readonly ReportListItem[];
  readonly valuationDrafts?: readonly ValuationDraft[];
  readonly scoreDrafts?: readonly ScoreDraft[];
}

/** What the opportunity score would read if ollie accepted everything drafted for these companies. */
async function proposedOpportunities(db: PortfolioDatabase, userId: string, companies: readonly CompanyDrafts[], today: PlainDate, known: KnownLists): Promise<Map<string, OpportunityReading>> {
  if (companies.length === 0) return new Map();
  const ids = companies.map((c) => c.securityId);
  const [valuations, bearDrafts, closes, reports] = await Promise.all([
    known.valuationDrafts ?? valuationDraftsRepository(db, userId).pending(ids.length === 1 ? ids[0] : undefined),
    bearCasesRepository(db, userId).drafts(),
    pricesRepository(db).latestCloses(ids, today),
    known.reports ?? researchRepository(db, userId).listReports(),
  ]);
  return readOpportunities(
    db,
    userId,
    companies.map(({ securityId, statements, quality }) => {
      const draft = newestDraft(reports.find((r) => r.security.id === securityId)?.versions ?? []);
      const valuation = valuations.find((v) => v.securityId === securityId);
      return {
        securityId,
        proposed: {
          // An update to published research needs its own yes, so it does not count here.
          researchVersionId: draft?.first ? draft.draft.id : null,
          valuation: valuation ? attempt(() => proposedValuation(valuation, closes.get(securityId), today)) : null,
          bearCase: bearDrafts.get(securityId) ?? null,
          quality,
          statements,
        },
      };
    }),
    today,
  );
}

/** The same for one company. */
export async function proposedOpportunity(db: PortfolioDatabase, userId: string, company: CompanyDrafts, today: PlainDate): Promise<OpportunityReading> {
  return (await proposedOpportunities(db, userId, [company], today, {})).get(company.securityId)!;
}

/** Reads one company's waiting drafts, copied accounts included, and scores it as accepting them would (`acceptCase`), saving nothing (D-096). */
export async function loadProposedScores(db: PortfolioDatabase, userId: string, securityId: string, today: PlainDate): Promise<ProposedScores> {
  return (await loadProposedScoresOf(db, userId, [securityId], today)).get(securityId) ?? NOTHING;
}

/** The same for several companies, reading every record once for all of them. A company with no score draft is absent. */
export async function loadProposedScoresOf(db: PortfolioDatabase, userId: string, securityIds: readonly string[], today: PlainDate, known: KnownLists = {}): Promise<Map<string, ProposedScores>> {
  const drafts = known.scoreDrafts ?? (await scoreDraftsRepository(db, userId).pending(securityIds.length === 1 ? securityIds[0] : undefined));
  const wanted = securityIds.flatMap((securityId) => {
    const own = drafts.filter((d) => d.securityId === securityId);
    return own.length > 0 ? [{ securityId, qualityDraft: own.find((d) => d.kind === "quality"), opportunityDraft: own.find((d) => d.kind === "opportunity") }] : [];
  });
  const ids = wanted.map((w) => w.securityId);
  const [accounts, promises] = await Promise.all([statementsWithDraftsOf(db, userId, ids), loadPromisesKept(db, userId, ids, today)]);
  const scored = wanted.map(({ securityId, qualityDraft, opportunityDraft }) => {
    const statements = accounts.get(securityId)?.statements ?? [];
    const template = QUALITY_TEMPLATES.find((t) => t.id === qualityDraft?.templateId);
    const quality = qualityDraft && template ? attempt(() => buildQualityScore({ template, statements, judgements: qualityDraft.judgements, metrics: qualityDraft.metrics, promises: promises.get(securityId), today })) : null;
    return { securityId, statements, opportunityDraft, scoredQuality: quality, quality: quality?.result ?? null };
  });
  const readings = await proposedOpportunities(db, userId, scored.filter((s) => s.opportunityDraft), today, known);
  return new Map(
    scored.map(({ securityId, opportunityDraft, scoredQuality, quality }) => {
      const reading = readings.get(securityId);
      const opportunity = opportunityDraft && reading ? attempt(() => buildOpportunityScore({ facts: reading.facts, gates: reading.gates, judgements: opportunityDraft.judgements, metrics: opportunityDraft.metrics, today })) : null;
      return [securityId, { quality, opportunity: opportunity?.result ?? null, runs: { quality: scoredQuality && unsavedRun(securityId, scoredQuality), opportunity: opportunity && unsavedRun(securityId, opportunity) } }];
    }),
  );
}
