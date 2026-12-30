import { isFollowedExchange } from "@/core/marketdata/exchanges";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { eventsRepository } from "@/core/db/repositories/events";
import { firstLooksRepository } from "@/core/db/repositories/first-looks";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { researchRepository } from "@/core/db/repositories/research";
import { scoreDraftsRepository } from "@/core/db/repositories/score-drafts";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { statementDraftsRepository } from "@/core/db/repositories/statement-drafts";
import { valuationDraftsRepository } from "@/core/db/repositories/valuation-drafts";
import type * as schema from "@/core/db/schema";
import { addDays, dateInTimeZone } from "@/core/finance";
import type { DiscoveryEvidence } from "./discovery-evidence";
import { afterFirstLook, listingKey, newestLooks, type FirstLook } from "./first-looks";
import { laterCloses } from "./first-looks-load";
import { loadFoundEvidence } from "./found-evidence";
import type { IdeaStage } from "./ideas";
import { foundByOrion, isOpenIdea, nextResearchStep, type NextStep } from "./new-companies";
import { newsSince } from "./staleness";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface NewCompany {
  readonly securityId: string;
  readonly security: string;
  readonly name: string;
  readonly stage: IdeaStage | null;
  /** Orion's own search found it, rather than a signal or ollie's note. */
  readonly foundByOrion: boolean;
  readonly why: string;
  readonly foundOn: string;
  readonly evidence: DiscoveryEvidence;
  readonly next: NextStep;
  /** Claude's newest rough value of it, if it was looked at. */
  readonly firstLook: FirstLook | null;
  /** The newest draft of each kind waiting for ollie, by id. */
  readonly draftIds: CaseDrafts;
}

export interface CaseDrafts {
  /** Accounts copied from its annual reports, oldest first. */
  readonly statements: readonly string[];
  readonly research: string | null;
  readonly valuation: string | null;
  readonly bearCase: string | null;
  readonly qualityScore: string | null;
  readonly opportunityScore: string | null;
}

/**
 * Companies Orion found or ollie noted as ideas that are not decided yet: the
 * discovery candidates in rank order, then the other open ideas, newest first.
 * Those ollie asked to have researched next come before both.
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
  const discovered = new Set(foundByOrion(signals, now).map((s) => s.securityId));
  const asked = (id: string) => (steps.get(id)?.stage === "triaged" ? 0 : 1);
  const ids = [...open.keys()].sort((a, b) => asked(a) - asked(b));
  if (ids.length === 0) return [];

  const today = dateInTimeZone(now, "Australia/Sydney");
  const [securities, evidence, research, valuations, scores, runs, bears, statements, looks] = await Promise.all([
    securityMasterRepository(db).findByIdsWithExchange(ids),
    loadFoundEvidence(db, userId, ids, today),
    researchRepository(db, userId).statusBySecurity(ids, today),
    valuationDraftsRepository(db, userId).pending(),
    scoreDraftsRepository(db, userId).pending(),
    scoreRunsRepository(db, userId).latestBySecurity(ids),
    bearCasesRepository(db, userId).latestDraftsOf(ids),
    statementDraftsRepository(db, userId).pending(),
    firstLooksRepository(db, userId).all().then(newestLooks),
  ]);
  const closes = await laterCloses(db, [...securities.values()].flatMap((s) => looks.get(`${s.exchangeCode}:${s.ticker}`) ?? []));
  // Pending drafts come newest first.
  const drafted = new Map([...valuations].reverse().filter((d) => evidence.get(d.securityId)?.valuation === false).map((d) => [d.securityId, dateInTimeZone(d.createdAt, "Australia/Sydney")]));
  const firstDrafted = [...drafted.values()].reduce((a, b) => (a < b ? a : b), today);
  const events = await eventsRepository(db, userId).between(addDays(firstDrafted, 1), today, [...drafted.keys()]);
  const newsOf = (id: string) => {
    const on = drafted.get(id);
    return on ? newsSince(on, events.filter((e) => e.securities.some((s) => s.id === id))) : null;
  };
  const valuationOf = (id: string) => valuations.find((d) => d.securityId === id)?.id ?? null;
  const scoreOf = (id: string, kind: "quality" | "opportunity") => scores.find((d) => d.securityId === id && d.kind === kind)?.id ?? null;
  return ids.flatMap((id) => {
    const sec = securities.get(id);
    const e = evidence.get(id);
    if (!sec || !e) return [];
    const { why, foundOn } = open.get(id)!;
    const status = research.get(id);
    const draftIds: CaseDrafts = {
      statements: statements.filter((d) => d.exchange === sec.exchangeCode && d.code === sec.ticker).map((d) => d.id).reverse(),
      research: status?.status === "draft" ? status.versionId : null,
      valuation: valuationOf(id),
      bearCase: bears.get(id)?.id ?? null,
      qualityScore: scoreOf(id, "quality"),
      opportunityScore: scoreOf(id, "opportunity"),
    };
    const stage = steps.get(id)?.stage ?? null;
    const look = looks.get(`${sec.exchangeCode}:${sec.ticker}`);
    const step = nextResearchStep(isFollowedExchange(sec.exchangeCode) ? e : { ...e, hasPrice: true }, { // No price will ever come for the others.
      valuation: draftIds.valuation !== null,
      bearCase: draftIds.bearCase !== null,
      qualityScore: draftIds.qualityScore !== null,
      opportunityScore: draftIds.opportunityScore !== null,
      newsSince: newsOf(id),
    }, { quality: Boolean(runs.get(id)?.quality), opportunity: Boolean(runs.get(id)?.opportunity) });
    return [{ securityId: id, security: `${sec.exchangeCode}:${sec.ticker}`, name: sec.name, stage, foundByOrion: discovered.has(id), why, foundOn: dateInTimeZone(foundOn, "Australia/Sydney"), evidence: e, next: afterFirstLook(step, look, stage, today, look && closes.get(listingKey(look))), firstLook: look ?? null, draftIds }];
  });
}
