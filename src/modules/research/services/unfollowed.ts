import { ideasRepository } from "@/core/db/repositories/ideas";
import type { ReportListItem } from "@/core/db/repositories/research";
import { scoreDraftsRepository } from "@/core/db/repositories/score-drafts";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { valuationDraftsRepository } from "@/core/db/repositories/valuation-drafts";
import { followedSecurityIds } from "@/core/db/repositories/watchlists";
import type { Decimal, PlainDate } from "@/core/finance";
import type { PortfolioDatabase } from "@/core/portfolio";
import { orderByOpportunity } from "./company-overview";
import { loadProposedScores } from "@/core/research/proposed-scores";

/** A company Claude has worked on that ollie neither owns nor watches. */
export interface UnfollowedCompany {
  readonly id: string;
  readonly name: string;
  readonly code: string;
  readonly sector: string | null;
  /** The opportunity score, saved or as it would be; null total when the evidence is too thin, null when nothing is proposed. */
  readonly score: { readonly total: Decimal | null; readonly draft: boolean } | null;
  readonly hasReport: boolean;
}

/** Best score first. Companies ollie turned down are left out. */
export async function loadUnfollowed(db: PortfolioDatabase, userId: string, today: PlainDate, reading: Promise<readonly ReportListItem[]>): Promise<{ companies: UnfollowedCompany[]; followed: ReadonlySet<string> }> {
  const [reports, followed, valuations, drafts, runs, pipeline] = await Promise.all([
    reading,
    followedSecurityIds(db, userId),
    valuationDraftsRepository(db, userId).pending(),
    scoreDraftsRepository(db, userId).pending(),
    scoreRunsRepository(db, userId).latestAll(),
    ideasRepository(db, userId).pipeline(),
  ]);
  const dropped = new Set(pipeline.filter((s) => s.stage === "dropped").map((s) => s.securityId));
  const ids = [...new Set([...reports.map((r) => r.security.id), ...valuations.map((v) => v.securityId), ...drafts.map((d) => d.securityId), ...runs.keys()])].filter((id) => !followed.has(id) && !dropped.has(id));
  const [securities, sectors] = await Promise.all([securityMasterRepository(db).findByIdsWithExchange(ids), sectorsRepository(db, userId).forSecurities(ids)]);
  const companies = await Promise.all(
    ids.flatMap((id) => {
      const s = securities.get(id);
      return s ? [{ id, s }] : [];
    }).map(async ({ id, s }): Promise<UnfollowedCompany> => {
      const report = reports.find((r) => r.security.id === id);
      const saved = runs.get(id)?.opportunity;
      const proposed = saved || !drafts.some((d) => d.securityId === id && d.kind === "opportunity") ? null : (await loadProposedScores(db, userId, id, today, report ?? { versions: [] })).opportunity;
      return {
        id,
        name: s.name,
        code: s.ticker,
        sector: sectors.get(id) ?? null,
        score: saved ? { total: saved.total, draft: false } : proposed && { total: proposed.total, draft: true },
        hasReport: report !== undefined,
      };
    }),
  );
  return { companies: orderByOpportunity(companies, (c) => c.score?.total ?? null), followed };
}
