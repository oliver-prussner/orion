import { loadPromisesKept, PROMISES_KEPT } from "./promise-metric";
import type { PortfolioDatabase } from "@/core/portfolio";
import { financialStatementsRepository, type StoredFinancialStatement } from "@/core/db/repositories/financial-statements";
import { scoreDraftsRepository, type ScoreDraft } from "@/core/db/repositories/score-drafts";
import { scoreRunsRepository, type ScoreRun } from "@/core/db/repositories/score-runs";
import { researchRepository } from "@/core/db/repositories/research";
import { valuationDraftsRepository } from "@/core/db/repositories/valuation-drafts";
import { OPPORTUNITY_CURRENT, type PlainDate } from "@/core/finance";
import { scoreEvidence, type Prepared, type ScoreEvidence } from "./evidence-gaps";
import { loadOpportunityFacts } from "./opportunity-facts";
import { proposedOpportunity } from "./proposed-scores";
import { statementsWithDrafts } from "./proposed-statements";
import { scoreTemplate } from "./score-templates";
import { statementMetricInputs } from "./statement-metrics";

export interface CompanyEvidence {
  readonly securityId: string;
  /** Null for a kind with neither a score nor a proposal. */
  readonly quality: ScoreEvidence | null;
  readonly opportunity: ScoreEvidence | null;
  /** The saved scores and waiting proposals this rests on. */
  readonly runs: { readonly quality: ScoreRun | null; readonly opportunity: ScoreRun | null };
  readonly drafts: { readonly quality: ScoreDraft | null; readonly opportunity: ScoreDraft | null };
}

/** What Claude has prepared for a company that ollie has not decided on yet, besides score proposals. */
async function preparedFor(db: PortfolioDatabase, userId: string, securityId: string, today: PlainDate): Promise<{ waiting: Set<Prepared>; statements: StoredFinancialStatement[] }> {
  const [accounts, valuations, research] = await Promise.all([
    statementsWithDrafts(db, userId, securityId),
    valuationDraftsRepository(db, userId).pending(securityId),
    researchRepository(db, userId).statusBySecurity([securityId], today),
  ]);
  const out = new Set<Prepared>();
  if (accounts.waiting) out.add("accounts");
  if (valuations.length > 0) out.add("valuation");
  if (research.get(securityId)?.status === "draft") out.add("research");
  return { waiting: out, statements: accounts.statements };
}

/** What one company's scores still lack today, and who can fill it (D-084). */
export async function loadCompanyEvidence(db: PortfolioDatabase, userId: string, securityId: string, today: PlainDate): Promise<CompanyEvidence> {
  const repo = scoreRunsRepository(db, userId);
  const [[quality = null], [opportunity = null], pending, { waiting, statements }, looked] = await Promise.all([repo.history(securityId, "quality", 1), repo.history(securityId, "opportunity", 1), scoreDraftsRepository(db, userId).pending(securityId), preparedFor(db, userId, securityId, today), scoreDraftsRepository(db, userId).searched(securityId)]);
  const draftOf = (kind: "quality" | "opportunity") => pending.find((d) => d.kind === kind) ?? null;
  const drafts = { quality: draftOf("quality"), opportunity: draftOf("opportunity") };
  // A waiting proposal decides the template, since saving it makes that the current score.
  const template = scoreTemplate("quality", drafts.quality?.templateId ?? quality?.templateId ?? "");
  const promises = (await loadPromisesKept(db, userId, [securityId], today)).get(securityId);
  const withPromises = (m: ReturnType<typeof statementMetricInputs>) => (promises ? { ...m, inputs: { ...m.inputs, [PROMISES_KEPT]: promises } } : m);
  return {
    securityId,
    quality: template && scoreEvidence({ template, run: quality, draft: drafts.quality, waiting, searched: { factors: looked.quality, today }, measured: withPromises(statementMetricInputs(await financialStatementsRepository(db).listForSecurity(securityId, { periodLength: "annual" }), today)), ...(waiting.has("accounts") ? { accepted: withPromises(statementMetricInputs(statements, today)) } : {}) }),
    opportunity:
      opportunity || drafts.opportunity
        ? scoreEvidence({ template: OPPORTUNITY_CURRENT, run: opportunity, draft: drafts.opportunity, waiting, searched: { factors: looked.opportunity, today }, measured: (await loadOpportunityFacts(db, userId, securityId, today)).facts, ...(waiting.size > 0 ? { accepted: (await proposedOpportunity(db, userId, { securityId, statements, quality: null }, today)).facts } : {}) })
        : null,
    runs: { quality, opportunity },
    drafts,
  };
}

/** The same for every company with a score or a proposal, those furthest from a quality score first. */
export async function loadEvidenceGaps(db: PortfolioDatabase, userId: string, today: PlainDate): Promise<CompanyEvidence[]> {
  const [scored, pending] = await Promise.all([scoreRunsRepository(db, userId).latestAll(), scoreDraftsRepository(db, userId).pending()]);
  const ids = [...new Set([...scored.keys(), ...pending.map((d) => d.securityId)])];
  const all: CompanyEvidence[] = [];
  for (const id of ids) all.push(await loadCompanyEvidence(db, userId, id, today));
  const reached = (c: CompanyEvidence) => c.quality?.next.toNumber() ?? 0;
  return all.sort((a, b) => reached(a) - reached(b) || a.securityId.localeCompare(b.securityId));
}
