import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { investmentPolicyRepository } from "@/core/db/repositories/investment-policy";
import { journalRepository } from "@/core/db/repositories/journal";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { thesisChecksRepository } from "@/core/db/repositories/thesis-checks";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import { dateInTimeZone, toDecimal, type Decimal, type Health, type RankedOpportunity, type StoredVerdict } from "@/core/finance";
import { expectedReturnsNow, fullSaleTaxShares, portfolioSnapshot, RANKING_YEARS } from "@/core/portfolio";
import { currentThesisStates } from "@/core/theses/current";
import { opportunityView, type OpportunityRow, type OpportunityView, type Swap } from "../services/opportunities";
import { companyHref } from "@/lib/company-links";
import { Folded } from "@/lib/ui/folded";
import { Empty, LinkRow, PageTitle, Section } from "@/lib/ui/kit";
import { returnMarks, type ReturnMarks } from "../services/return-scale";
import { TaxRateForm } from "./tax-rate-form";
import { grouped, Notice } from "./exposure-table";
import { verdictWords } from "@/core/research/opportunity-words";
import { requireUserDb } from "@/core/auth/require-user-db";
import { LoadingScreen } from "@/lib/ui/loading-screen";

const TIERS: Record<string, string> = { quality: "Quality", value: "Value", growth: "Growth", speculative: "Speculative" };
const HEALTH: Record<Health, string> = { intact: "Intact", watch: "On watch", broken: "Broken" };
const pct = (v: Decimal) => `${grouped(v.times(100), 1).replace("-", "\u2212")}%`;

/** Opportunity cost (Stage C decision quality, issue #194): holdings and watched securities ranked on expected return. */
export function OpportunitiesPage() {
  return (
    <section className="page">
      <PageTitle title="Best use of new money" back={{ href: "/portfolio", label: "Portfolio" }}>
        What you own and what you watch, best first. If something you own sits below an idea with more to gain and no more to lose, holding it costs you the difference.
      </PageTitle>
      <Suspense fallback={<LoadingScreen parts={["bars", "bars"]} />}>
        <Content />
      </Suspense>
    </section>
  );
}

async function Content() {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user } = ctx;
  const today = dateInTimeZone(new Date(), "Australia/Sydney");

  const [snapshot, items] = await Promise.all([portfolioSnapshot(db, user.id, today), watchlistsRepository(db, user.id).listAllItems()]);
  const held = new Set(snapshot.accounts.flatMap((a) => (a.valuation?.holdings ?? []).map((h) => h.securityId)));
  const watched = items.map((v) => v.security.id);
  const ids = [...new Set([...held, ...watched])];
  if (ids.length === 0) return <div className="mt-6"><Empty>Nothing to rank yet. Add trades or put a company on your watchlist first.</Empty></div>;

  const [securities, expected, theses, policy, scores] = await Promise.all([
    securityMasterRepository(db).findByIds(ids),
    expectedReturnsNow(db, user.id, ids, today),
    currentThesisStates({ journal: journalRepository(db, user.id), checks: thesisChecksRepository(db, user.id) }, ids),
    investmentPolicyRepository(db, user.id).effective(),
    scoreRunsRepository(db, user.id).latestBySecurity(ids),
  ]);
  const rows: OpportunityRow[] = ids.map((id) => ({
    securityId: id,
    label: securities.get(id)?.ticker ?? "Unknown",
    name: securities.get(id)?.name ?? "",
    held: held.has(id),
    isFund: securities.get(id)?.type === "etf",
    expected: expected.get(id) ?? null,
    thesis: theses.has(id) ? theses.get(id)!.state.health : undefined,
    score: opportunityScore(scores.get(id)?.opportunity),
  }));
  const view = opportunityView(rows, policy?.requiredReturnPercent ?? null, fullSaleTaxShares(snapshot, policy.marginalTaxRatePercent));
  return <Tables view={view} required={policy?.requiredReturnPercent ?? null} taxCounted={policy.marginalTaxRatePercent !== null} suggestedPolicy={policy.versionNumber === 0} />;
}

/** The capped score and action of an opportunity score run (the verdict), or the raw total when the run has no verdict. */
function opportunityScore(run: { verdict: StoredVerdict | null; total: Decimal | null; asOf: string } | undefined): OpportunityRow["score"] {
  if (!run) return null;
  if (run.verdict) return { value: run.verdict.score === null ? null : toDecimal(run.verdict.score), action: verdictWords(run.verdict), asOf: run.asOf };
  return { value: run.total, action: run.total === null ? "not enough evidence" : "", asOf: run.asOf };
}

function Tables({ view, required, taxCounted, suggestedPolicy }: { view: OpportunityView; required: Decimal | null; taxCounted: boolean; suggestedPolicy: boolean }) {
  const { ranked, unranked } = view.ranking;
  const marks = returnMarks(
    ranked.map((r) => ({ expected: r.expectedReturn.toNumber(), downside: r.downside?.toNumber() ?? null })),
    required?.dividedBy(100).toNumber() ?? null,
  );
  return (
    <div className="mt-6 flex flex-col gap-7">
      {ranked.length === 0 ? (
        <Empty>Nothing can be ranked yet. A company needs a valuation with bad, middle and good cases first.</Empty>
      ) : (
        <div>
          <Key required={required} />
          <ol aria-label="Best first" className="card divide-y divide-border px-4">
            {ranked.map((r, i) => (
              <Ranked key={r.securityId} r={r} row={view.rows.get(r.securityId)!} marks={marks[i]!} swap={view.swaps.get(r.securityId) ?? null} required={required} />
            ))}
          </ol>
          <p className="mt-2 text-sm text-muted">
            Ordered by opportunity score where there is one, then by expected return a year over {RANKING_YEARS} years. These come from your saved valuations, moved to the latest price. They are
            estimates, not facts.
          </p>
          {!taxCounted && ranked.some((r) => r.held && r.betterAlternatives.length > 0) && (
            <div className="card mt-4 p-4">
              <TaxRateForm suggested={suggestedPolicy} why="Selling something to buy a better idea can cost tax, which is not counted here yet. This shows which swaps still pay." />
            </div>
          )}
        </div>
      )}
      {unranked.length > 0 && (
        <Section title="Can't be ranked yet">
          <Folded
            label="Can't be ranked yet"
            shown={4}
            items={unranked.map((u) => (
              <LinkRow key={u.securityId} href={companyHref(u.securityId, "price")} title={u.label} detail={`${u.held ? "You own it" : "You watch it"}. ${u.unrankedReason}`} />
            ))}
          />
        </Section>
      )}
    </div>
  );
}

function Key({ required }: { required: Decimal | null }) {
  return (
    <p className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
      <span className="flex items-center gap-1.5">
        <span aria-hidden className="h-2 w-4 rounded-xs bg-negative" /> Fall in the bad case
      </span>
      <span className="flex items-center gap-1.5">
        <span aria-hidden className="h-2 w-4 rounded-xs bg-foreground" /> Expected a year
      </span>
      {required ? (
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="h-3.5 w-0.5 bg-muted" /> The {grouped(required, 0)}% you require
        </span>
      ) : (
        <Link href="/portfolio/policy" className="underline">
          Set the return you require
        </Link>
      )}
    </p>
  );
}

/** Whether a swap still pays once selling is taxed (D-202). */
function swapText({ taxShare, needs, clear }: Swap): string {
  return `Selling costs about ${pct(taxShare)} in tax, so a swap needs more than ${pct(needs)} a year over ${RANKING_YEARS} years. ${clear.length === 0 ? "None of these reaches that." : `${clear.join(", ")} ${clear.length === 1 ? "does" : "do"}.`}`;
}

function Ranked({ r, row, marks, swap, required }: { r: RankedOpportunity; row: OpportunityRow; marks: ReturnMarks; swap: Swap | null; required: Decimal | null }) {
  const e = row.expected!;
  const score = row.score;
  const facts = [
    r.downside === null ? "Bad case not known" : r.downside.isNegative() ? "Already below its bad case" : `Bad case ${pct(r.downside)} lower`,
    e.riskTier && TIERS[e.riskTier],
    row.thesis === undefined ? "No reasons written" : row.thesis === null ? "Reasons written" : `Reasons ${HEALTH[row.thesis].toLowerCase()}`,
  ].filter(Boolean);
  return (
    <li className="py-3.5">
      <Link href={companyHref(r.securityId)} className="-mx-2 block rounded-lg px-2 py-1 hover:bg-surface/60">
        <span className="flex items-baseline gap-2.5 text-[0.9375rem]">
          <span className="figure w-5 shrink-0 text-muted">{r.rank}</span>
          <span className="min-w-0 flex-1 truncate">
            <span className="font-semibold">{r.label}</span> <span className="text-muted">{row.name}</span>
          </span>
          <span className={`figure font-medium ${required && !r.meetsRequired ? "text-muted" : ""}`}>{pct(r.expectedReturn)}</span>
        </span>
        <span aria-hidden className="relative mt-2 block h-2 rounded-sm bg-surface">
          {marks.fall && <span data-motion="grow-left" className="absolute inset-y-0 rounded-l-sm bg-negative" style={{ left: `${marks.fall.left}%`, width: `${marks.fall.width}%` }} />}
          <span data-motion="grow" className="absolute inset-y-0 rounded-r-sm bg-foreground" style={{ left: `${marks.expected.left}%`, width: `${marks.expected.width}%` }} />
          <span className="absolute -inset-y-1 w-px bg-card" style={{ left: `${marks.zero}%` }} />
          {marks.required !== null && <span className="absolute -inset-y-1 -ml-px w-0.5 bg-muted ring-1 ring-card" style={{ left: `${marks.required}%` }} />}
        </span>
        <span className="mt-2 block text-[0.84375rem] leading-relaxed text-muted">
          <span className="mr-1 rounded-md bg-surface px-1.5 py-0.5 text-xs font-semibold text-foreground">{r.held ? "Own" : "Watch"}</span>{" "}
          {score && (
            <span>
              {score.value ? `Score ${grouped(score.value, 0)}` : "Not enough evidence for a score"}
              {score.value && score.action ? `, ${score.action}` : ""}.{" "}
            </span>
          )}
          <span>{facts.join(". ")}.</span>
        </span>
        {r.held && r.betterAlternatives.length > 0 && <span className="mt-1.5 block text-sm text-negative">More to gain and no more to lose in {r.betterAlternatives.join(", ")}.</span>}
        {swap && <span className="mt-1 block text-sm text-muted">{swapText(swap)}</span>}
      </Link>
    </li>
  );
}
