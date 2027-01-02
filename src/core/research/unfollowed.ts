import { ideasRepository } from "@/core/db/repositories/ideas";
import { shownScore } from "./opportunity-ranking";
import type { ReportListItem } from "@/core/db/repositories/research";
import { scoreDraftsRepository } from "@/core/db/repositories/score-drafts";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { valuationDraftsRepository } from "@/core/db/repositories/valuation-drafts";
import { followedSecurityIds } from "@/core/db/repositories/watchlists";
import type { Decimal, PlainDate } from "@/core/finance";
import { SCORE_CUTOFF } from "@/core/finance/scoring/opportunity";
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
  /** When the newest report, valuation or score proposal was saved. A saved score is worked out again by itself, so it only counts when there is nothing else. */
  readonly researchedAt: Date;
}

/** Newest research first; saved at the same moment, the better score first. Give it `loadUnfollowed`'s order. */
export const newestFirst = (companies: readonly UnfollowedCompany[]): UnfollowedCompany[] => [...companies].sort((a, b) => b.researchedAt.getTime() - a.researchedAt.getTime());

const NEW_FINDS_SHOWN = 3;

/** The best few that cannot be picks yet, because their score is a draft waiting for ollie (D-096). Give it `loadUnfollowed`'s order. */
export function bestNewFinds(companies: readonly UnfollowedCompany[]): NewFind[] {
  return companies.flatMap((c) => (c.score?.draft && c.score.total ? [{ securityId: c.id, name: c.name, code: c.code, sector: c.sector, ...draftScore(c.score.total) }] : [])).slice(0, NEW_FINDS_SHOWN);
}

export interface NewFind {
  readonly securityId: string;
  readonly name: string;
  readonly code: string;
  readonly sector: string | null;
  /** Out of 100, as it would be saved if ollie accepted the drafts. */
  readonly draftScore: string;
  /** The score a pick needs, and whether this one reaches it, so "best find" is never read as "good enough". A pick also needs a verdict to act now. */
  readonly pickNeeds: number;
  readonly reachesCutoff: boolean;
}

/** One decimal when rounding would lift a score onto the cut-off it misses. */
function draftScore(total: Decimal): Pick<NewFind, "draftScore" | "pickNeeds" | "reachesCutoff"> {
  const reachesCutoff = total.gte(SCORE_CUTOFF);
  const whole = total.toFixed(0);
  return { draftScore: !reachesCutoff && Number(whole) >= SCORE_CUTOFF ? total.toFixed(1, 1) : whole, pickNeeds: SCORE_CUTOFF, reachesCutoff };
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
  const savedAt = new Map<string, Date>();
  const note = (id: string, at: Date | undefined) => {
    if (at && at > (savedAt.get(id) ?? new Date(0))) savedAt.set(id, at);
  };
  for (const r of reports) for (const v of r.versions) note(r.security.id, v.createdAt);
  for (const d of [...valuations, ...drafts]) note(d.securityId, d.createdAt);
  for (const id of ids) if (!savedAt.has(id)) for (const run of [runs.get(id)?.opportunity, runs.get(id)?.quality]) note(id, run?.createdAt);
  const companies = ids.flatMap((id): UnfollowedCompany[] => {
    const s = securities.get(id);
    if (!s) return [];
    const saved = runs.get(id)?.opportunity;
    const draft = proposed.get(id)?.runs.opportunity;
    return [
      {
        id,
        name: s.name,
        code: s.ticker,
        sector: sectors.get(id) ?? null,
        score: saved ? { total: shownScore(saved), draft: false } : draft ? { total: shownScore(draft), draft: true } : null,
        hasReport: reports.some((r) => r.security.id === id),
        researchedAt: savedAt.get(id) ?? new Date(0),
      },
    ];
  });
  return { companies: orderByOpportunity(companies, (c) => c.score?.total ?? null), followed };
}
