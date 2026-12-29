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
import { loadProposedScoresOf } from "@/core/research/proposed-scores";

/** Highest opportunity score first; companies without one keep their order, after the rest. */
export function orderByOpportunity<T>(items: readonly T[], score: (item: T) => Decimal | null): T[] {
  return items
    .map((item, i) => ({ item, i, k: score(item) }))
    .sort((a, b) => (a.k && b.k ? b.k.comparedTo(a.k) || a.i - b.i : a.k ? -1 : b.k ? 1 : a.i - b.i))
    .map((x) => x.item);
}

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
  const toScore = drafts.filter((d) => d.kind === "opportunity" && !runs.get(d.securityId)?.opportunity).map((d) => d.securityId);
  const [securities, sectors, proposed] = await Promise.all([
    securityMasterRepository(db).findByIdsWithExchange(ids),
    sectorsRepository(db, userId).forSecurities(ids),
    loadProposedScoresOf(db, userId, ids.filter((id) => toScore.includes(id)), today, { reports, valuationDrafts: valuations, scoreDrafts: drafts }),
  ]);
  const companies = ids.flatMap((id): UnfollowedCompany[] => {
    const s = securities.get(id);
    if (!s) return [];
    const saved = runs.get(id)?.opportunity;
    const draft = proposed.get(id)?.opportunity;
    return [
      {
        id,
        name: s.name,
        code: s.ticker,
        sector: sectors.get(id) ?? null,
        score: saved ? { total: saved.total, draft: false } : draft ? { total: draft.total, draft: true } : null,
        hasReport: reports.some((r) => r.security.id === id),
      },
    ];
  });
  return { companies: orderByOpportunity(companies, (c) => c.score?.total ?? null), followed };
}
