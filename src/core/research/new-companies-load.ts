import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { scoreDraftsRepository } from "@/core/db/repositories/score-drafts";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { valuationDraftsRepository } from "@/core/db/repositories/valuation-drafts";
import type * as schema from "@/core/db/schema";
import { dateInTimeZone } from "@/core/finance";
import type { DiscoveryEvidence } from "./discovery-evidence";
import { loadFoundEvidence } from "./found-evidence";
import type { IdeaStage } from "./ideas";
import { foundByOrion, isOpenIdea, nextResearchStep, type NextStep } from "./new-companies";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface NewCompany {
  readonly securityId: string;
  readonly security: string;
  readonly name: string;
  readonly stage: IdeaStage | null;
  readonly why: string;
  readonly foundOn: string;
  readonly evidence: DiscoveryEvidence;
  readonly next: NextStep;
}

/**
 * Companies Orion found or ollie noted as ideas that are not decided yet: the
 * discovery candidates in rank order, then the other open ideas, newest first.
 */
export async function loadNewCompanies(db: Database, userId: string, now: Date): Promise<NewCompany[]> {
  const ideas = ideasRepository(db, userId);
  const [signals, pipeline] = await Promise.all([ideas.signals(), ideas.pipeline()]);
  const steps = new Map(pipeline.map((s) => [s.securityId, s]));
  const open = new Map<string, { why: string; foundOn: Date }>();
  const add = (id: string, why: string, foundOn: Date) => {
    if (!open.has(id) && isOpenIdea(steps.get(id)?.stage ?? null)) open.set(id, { why, foundOn });
  };
  for (const s of foundByOrion(signals, now)) add(s.securityId, s.summary, s.createdAt);
  for (const s of pipeline) add(s.securityId, s.reason, s.createdAt);
  const ids = [...open.keys()];
  if (ids.length === 0) return [];

  const bearCases = bearCasesRepository(db, userId);
  const [securities, evidence, valuations, scores, bears] = await Promise.all([
    securityMasterRepository(db).findByIdsWithExchange(ids),
    loadFoundEvidence(db, userId, ids, dateInTimeZone(now, "Australia/Sydney")),
    valuationDraftsRepository(db, userId).pending(),
    scoreDraftsRepository(db, userId).pending(),
    Promise.all(ids.map(async (id) => [id, (await bearCases.list(id)).some((b) => b.status === "draft")] as const)),
  ]);
  const valuationDrafts = new Set(valuations.map((d) => d.securityId));
  const scoreDrafts = new Set(scores.map((d) => `${d.kind}:${d.securityId}`));
  const bearDrafts = new Map(bears);
  return ids.flatMap((id) => {
    const sec = securities.get(id);
    const e = evidence.get(id);
    if (!sec || !e) return [];
    const { why, foundOn } = open.get(id)!;
    const next = nextResearchStep(e, {
      valuation: valuationDrafts.has(id),
      bearCase: bearDrafts.get(id) ?? false,
      qualityScore: scoreDrafts.has(`quality:${id}`),
      opportunityScore: scoreDrafts.has(`opportunity:${id}`),
    });
    return [{ securityId: id, security: `${sec.exchangeCode}:${sec.ticker}`, name: sec.name, stage: steps.get(id)?.stage ?? null, why, foundOn: dateInTimeZone(foundOn, "Australia/Sydney"), evidence: e, next }];
  });
}
