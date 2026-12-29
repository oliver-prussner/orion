import type { PortfolioDatabase } from "@/core/portfolio";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { scoreDraftsRepository, type ScoreDraft } from "@/core/db/repositories/score-drafts";
import { scoreRunsRepository, type ScoreRun } from "@/core/db/repositories/score-runs";
import { researchRepository } from "@/core/db/repositories/research";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { statementDraftsRepository } from "@/core/db/repositories/statement-drafts";
import { valuationDraftsRepository } from "@/core/db/repositories/valuation-drafts";
import { OPPORTUNITY_CURRENT, type PlainDate } from "@/core/finance";
import { scoreEvidence, type Prepared, type ScoreEvidence } from "./evidence-gaps";
import { loadOpportunityFacts } from "./opportunity-facts";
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
async function preparedFor(db: PortfolioDatabase, userId: string, securityId: string, today: PlainDate): Promise<Set<Prepared>> {
  const [found, accounts, valuations, research] = await Promise.all([
    securityMasterRepository(db).findByIdsWithExchange([securityId]),
    statementDraftsRepository(db, userId).pending(),
    valuationDraftsRepository(db, userId).pending(securityId),
    researchRepository(db, userId).statusBySecurity([securityId], today),
  ]);
  const security = found.get(securityId);
  const out = new Set<Prepared>();
  if (security && accounts.some((d) => d.exchange === security.exchangeCode && d.code === security.ticker)) out.add("accounts");
  if (valuations.length > 0) out.add("valuation");
  if (research.get(securityId)?.status === "draft") out.add("research");
  return out;
}

/** What one company's scores still lack today, and who can fill it (D-084). */
export async function loadCompanyEvidence(db: PortfolioDatabase, userId: string, securityId: string, today: PlainDate): Promise<CompanyEvidence> {
  const repo = scoreRunsRepository(db, userId);
  const [[quality = null], [opportunity = null], pending, waiting] = await Promise.all([repo.history(securityId, "quality", 1), repo.history(securityId, "opportunity", 1), scoreDraftsRepository(db, userId).pending(securityId), preparedFor(db, userId, securityId, today)]);
  const draftOf = (kind: "quality" | "opportunity") => pending.find((d) => d.kind === kind) ?? null;
  const drafts = { quality: draftOf("quality"), opportunity: draftOf("opportunity") };
  // A waiting proposal decides the template, since saving it makes that the current score.
  const template = scoreTemplate("quality", drafts.quality?.templateId ?? quality?.templateId ?? "");
  return {
    securityId,
    quality: template && scoreEvidence({ template, run: quality, draft: drafts.quality, waiting, measured: statementMetricInputs(await financialStatementsRepository(db).listForSecurity(securityId, { periodLength: "annual" }), today) }),
    opportunity:
      opportunity || drafts.opportunity
        ? scoreEvidence({ template: OPPORTUNITY_CURRENT, run: opportunity, draft: drafts.opportunity, waiting, measured: (await loadOpportunityFacts(db, userId, securityId, today)).facts })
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
