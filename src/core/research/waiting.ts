import { bearCasesRepository, type BearCaseRow } from "@/core/db/repositories/bear-cases";
import { evidenceChecksRepository, type WaitingClaimCheck } from "@/core/db/repositories/evidence-checks";
import { linkDraftsRepository, type LinkDraft } from "@/core/db/repositories/link-drafts";
import { newsChecksRepository, type NewsCheck } from "@/core/db/repositories/news-checks";
import { researchRepository, type ReportListItem } from "@/core/db/repositories/research";
import { scoreDraftsRepository, type ScoreDraft } from "@/core/db/repositories/score-drafts";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { statementDraftsRepository, type StatementDraftRow } from "@/core/db/repositories/statement-drafts";
import { thesisDraftsRepository, type ThesisDraft } from "@/core/db/repositories/thesis-drafts";
import { valuationDraftsRepository, type ValuationDraft } from "@/core/db/repositories/valuation-drafts";
import { dateInTimeZone } from "@/core/finance";
import type { PortfolioDatabase } from "@/core/portfolio";
import { loadNewCompanies, type NewCompany } from "./new-companies-load";
import { changesSinceAccepted } from "./proposed-change";
import { loadStaleResearch } from "./staleness-load";

/** One company's written work that counts once ollie accepts it. The newest draft of each kind. */
export interface CompanyWork {
  readonly securityId: string;
  /** `changes`: what changed since the version ollie accepted, null for a first report. */
  readonly report: { readonly versionId: string; readonly summary: string; readonly first: boolean; readonly changes: string | null } | null;
  readonly valuation: ValuationDraft | null;
  readonly bearCase: BearCaseRow | null;
}

/** Everything Claude prepared that waits for ollie's yes. */
export interface Waiting {
  /** New companies whose whole case is ready. Their drafts are accepted together, so they are in no other list here. */
  readonly cases: readonly NewCompany[];
  readonly work: readonly CompanyWork[];
  /** Newest first. */
  readonly statements: readonly StatementDraftRow[];
  readonly theses: readonly ThesisDraft[];
  readonly scores: readonly ScoreDraft[];
  readonly links: readonly LinkDraft[];
  readonly claims: readonly WaitingClaimCheck[];
  /** News Claude thinks changes nothing. */
  readonly news: readonly NewsCheck[];
}

/** A note only shows, and can only be agreed to, while its company is on the re-research list. */
async function waitingNews(db: PortfolioDatabase, userId: string, now: Date): Promise<NewsCheck[]> {
  const checks = await newsChecksRepository(db, userId).pending();
  if (checks.length === 0) return [];
  const stale = new Set((await loadStaleResearch(db, userId, dateInTimeZone(now, "Australia/Sydney"))).map((s) => s.securityId));
  return checks.filter((c) => stale.has(c.securityId));
}

/** The report's newest version when it is a draft; a published one after it has overtaken it. */
export function newestDraft(versions: ReportListItem["versions"]): { draft: ReportListItem["versions"][number]; first: boolean } | null {
  const newest = [...versions].sort((a, b) => b.versionNumber - a.versionNumber)[0];
  return newest?.status === "draft" ? { draft: newest, first: !versions.some((v) => v.status === "published") } : null;
}

type Known<T> = T | Promise<T>;

/** Reads every kind of waiting draft in one place, for the Waiting for you screen and the rows on Today and Companies that lead to it. */
export async function loadWaiting(
  db: PortfolioDatabase,
  userId: string,
  now: Date,
  /** Already being read by the caller, to save reading them twice. */
  known: { readonly newCompanies?: Known<readonly NewCompany[]>; readonly reports?: Known<readonly ReportListItem[]> } = {},
): Promise<Waiting> {
  const [newCompanies, reports, valuations, bearCases, statements, theses, scores, links, claims, news] = await Promise.all([
    known.newCompanies ?? loadNewCompanies(db, userId, now),
    known.reports ?? researchRepository(db, userId).listReports(),
    valuationDraftsRepository(db, userId).pending(),
    bearCasesRepository(db, userId).drafts(),
    statementDraftsRepository(db, userId).pending(),
    thesisDraftsRepository(db, userId).pending(),
    scoreDraftsRepository(db, userId).pending(),
    linkDraftsRepository(db, userId).pending(),
    evidenceChecksRepository(db, userId).waitingClaimChecks(),
    waitingNews(db, userId, now),
  ]);
  const cases = newCompanies.filter((c) => c.next.who === "ollie");
  // Until it is accepted as one case, a new company's research, valuation, bear case and scores are not asked for one by one:
  // Claude finishes them first. Accounts are, because the valuation is built on them.
  const inCase = new Set(newCompanies.filter((c) => c.next.step !== "decide").map((c) => c.securityId));
  const caseStatements = new Set(cases.flatMap((c) => c.draftIds.statements));

  const drafts = new Map(reports.flatMap((r) => {
    const found = newestDraft(r.versions);
    return found ? [[r.security.id, { versionId: found.draft.id, summary: found.draft.summary, first: found.first, changes: changesSinceAccepted(r.versions, found.draft.versionNumber) }] as const] : [];
  }));
  const ids = [...new Set([...drafts.keys(), ...valuations.map((v) => v.securityId), ...bearCases.keys()])].filter((id) => !inCase.has(id));
  return {
    cases,
    work: ids.map((id) => ({ securityId: id, report: drafts.get(id) ?? null, valuation: valuations.find((v) => v.securityId === id) ?? null, bearCase: bearCases.get(id) ?? null })),
    statements: statements.filter((s) => !caseStatements.has(s.id)),
    theses,
    scores: scores.filter((s) => !inCase.has(s.securityId)),
    links,
    claims,
    news,
  };
}

/** Everything waiting for one company, accepted with one press. Accounts oldest first, so a later report's figures replace an earlier one's. */
export interface CompanyWaiting extends CompanyWork {
  readonly statements: readonly StatementDraftRow[];
  readonly quality: ScoreDraft | null;
  readonly opportunity: ScoreDraft | null;
}

/**
 * One card a company (D-131): its report, valuation and case against, with the
 * accounts and scores that wait for it too. Scores read the accounts and the
 * valuation, so they are accepted together and in that order. A company where
 * only accounts or only scores wait stays in its own list, which has one press
 * for all of them. `codes` are the names as "ASX:CMM"; `importable` are the
 * accounts that pass Orion's checks.
 */
export function byCompany(w: Pick<Waiting, "work" | "scores" | "statements">, codes: ReadonlyMap<string, string>, importable: ReadonlySet<string>): { companies: CompanyWaiting[]; scores: ScoreDraft[]; statements: StatementDraftRow[] } {
  const work = new Map(w.work.map((c) => [c.securityId, c]));
  const ids = [...new Set([...work.keys(), ...w.scores.map((s) => s.securityId)])];
  const companies = ids.flatMap((securityId): CompanyWaiting[] => {
    const own = w.scores.filter((s) => s.securityId === securityId);
    const statements = w.statements.filter((s) => importable.has(s.id) && `${s.exchange}:${s.code}` === codes.get(securityId)).reverse();
    if (!work.has(securityId) && statements.length === 0) return [];
    const score = (kind: ScoreDraft["kind"]) => own.find((s) => s.kind === kind) ?? null;
    return [{ ...(work.get(securityId) ?? { securityId, report: null, valuation: null, bearCase: null }), statements, quality: score("quality"), opportunity: score("opportunity") }];
  });
  const taken = new Set(companies.flatMap((c) => [...c.statements.map((s) => s.id), c.quality?.id, c.opportunity?.id]));
  return { companies, scores: w.scores.filter((s) => !taken.has(s.id)), statements: w.statements.filter((s) => !taken.has(s.id)) };
}

const count = (n: number, one: string, many = `${one}s`) => (n === 1 ? `1 ${one}` : `${n.toLocaleString("en-AU")} ${many}`);

/** "2 reports", "1 valuation"…: what waits, in the order the screen shows it. Empty when nothing does. */
export function waitingParts(w: Waiting): string[] {
  const of = (key: "report" | "valuation" | "bearCase") => w.work.filter((c) => c[key]).length;
  return (
    [
      [w.cases.length, "new company", "new companies"],
      [w.statements.length, "set of accounts", "sets of accounts"],
      [of("report"), "report"],
      [of("valuation"), "valuation"],
      [of("bearCase"), "case against", "cases against"],
      [w.theses.length, "set of reasons to own", "sets of reasons to own"],
      [w.scores.length, "score"],
      [w.claims.length, "research claim"],
      [w.links.length, "company link"],
      [w.news.length, "news note"],
    ] as const
  ).flatMap(([n, one, many]) => (n > 0 ? [count(n, one, many)] : []));
}

/** "2 new companies, 3 scores and 12 research claims.", or the first three kinds "and more". */
export const sentence = (parts: readonly string[]) => (parts.length > 3 ? `${parts.slice(0, 3).join(", ")} and more.` : `${new Intl.ListFormat("en-GB").format(parts)}.`);

/** Codes for every company named in the lists, such as "ASX:CMM". */
export async function waitingNames(db: PortfolioDatabase, w: Waiting): Promise<Map<string, { code: string; name: string }>> {
  const ids = [...w.work, ...w.theses, ...w.scores, ...w.claims, ...w.links, ...w.news].map((x) => x.securityId);
  const found = await securityMasterRepository(db).findByIdsWithExchange([...new Set(ids)]);
  return new Map([...found].map(([id, s]) => [id, { code: `${s.exchangeCode}:${s.ticker}`, name: s.name }]));
}
