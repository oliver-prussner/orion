import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { signedInUser } from "@/core/auth/server";
import { investmentPolicyRepository } from "@/core/db/repositories/investment-policy";
import { journalRepository } from "@/core/db/repositories/journal";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { thesisChecksRepository } from "@/core/db/repositories/thesis-checks";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import { databaseConfigured, getDb } from "@/core/db/server";
import { dateInTimeZone, toDecimal, type Decimal, type Health } from "@/core/finance";
import { expectedReturnsNow, portfolioSnapshot, RANKING_YEARS } from "@/core/portfolio";
import { currentThesisStates } from "@/core/theses/current";
import { opportunityView, type OpportunityRow, type OpportunityView } from "../services/opportunities";
import { grouped, Notice } from "./exposure-table";

const TIERS: Record<string, string> = { quality: "Quality", value: "Value", growth: "Growth", speculative: "Speculative" };
const HEALTH: Record<Health, string> = { intact: "Intact", watch: "On watch", broken: "Broken" };
const ACTIONS: Record<string, string> = {
  buy_candidate: "Buy candidate",
  wait_for_price: "Wait for price",
  special_situation: "Special situation",
  not_now: "Not now",
  insufficient_evidence: "Not enough evidence",
};
const pct = (v: Decimal) => `${grouped(v.times(100), 1)}%`;

/** Opportunity cost (Stage C decision quality, issue #194): holdings and watched securities ranked on expected return. */
export function OpportunitiesPage() {
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <p className="text-sm">
        <Link href="/portfolio" className="underline">
          Portfolio
        </Link>
      </p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Opportunity cost</h1>
      <p className="mt-2 text-muted">
        Your holdings and watched securities ranked on their opportunity score where one has been run, then on their probability-weighted expected return over{" "}
        {RANKING_YEARS} years at the latest stored price. A holding
        ranked below an idea with more return and no more downside is costing you that difference.
      </p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <Content />
      </Suspense>
    </section>
  );
}

async function Content() {
  await connection();
  if (!databaseConfigured()) return <Notice>The database is not connected in this environment, so there is nothing to show yet.</Notice>;
  const user = await signedInUser();
  if (!user) return <Notice>Please sign in again.</Notice>;
  const db = getDb();
  const today = dateInTimeZone(new Date(), "Australia/Sydney");

  const snapshot = await portfolioSnapshot(db, user.id, today);
  const held = new Set(snapshot.accounts.flatMap((a) => (a.valuation?.holdings ?? []).map((h) => h.securityId)));
  const watchlists = watchlistsRepository(db, user.id);
  const lists = await watchlists.listWatchlists();
  const watched = (await Promise.all(lists.map((l) => watchlists.listItems(l.id)))).flat().map((v) => v.security.id);
  const ids = [...new Set([...held, ...watched])];
  if (ids.length === 0) return <Notice>Nothing to rank yet. Add holdings or watchlist entries first.</Notice>;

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
    expected: expected.get(id) ?? null,
    thesis: theses.has(id) ? theses.get(id)!.state.health : undefined,
    score: opportunityScore(scores.get(id)?.opportunity),
  }));
  const view = opportunityView(rows, policy?.requiredReturnPercent ?? null);
  return <Tables view={view} required={policy?.requiredReturnPercent ?? null} />;
}

/** The capped score and action of an opportunity score run (the verdict), or the raw total when the run has no verdict. */
function opportunityScore(run: { verdict: { score: string | null; action: string } | null; total: Decimal | null; asOf: string } | undefined): OpportunityRow["score"] {
  if (!run) return null;
  if (run.verdict) return { value: run.verdict.score === null ? null : toDecimal(run.verdict.score), action: run.verdict.action, asOf: run.asOf };
  return { value: run.total, action: run.total === null ? "insufficient_evidence" : "", asOf: run.asOf };
}

function Tables({ view, required }: { view: OpportunityView; required: Decimal | null }) {
  const { ranked, unranked } = view.ranking;
  const cell = "py-1 pr-3";
  return (
    <div className="mt-8 flex flex-col gap-8">
      {required === null && (
        <p className="text-sm text-muted">
          Set a required return in your{" "}
          <Link href="/portfolio/policy" className="underline">
            investment policy
          </Link>{" "}
          to see which ideas clear it.
        </p>
      )}
      {ranked.length === 0 ? (
        <Notice>No security has an expected return yet. Expected returns come from valuations with bear, base and bull probabilities.</Notice>
      ) : (
        <table className="w-full text-left text-sm">
          <caption className="mb-2 text-left font-medium">Ranked on opportunity score, then expected return</caption>
          <thead className="text-muted">
            <tr>
              <th className={`${cell} font-normal`}>Rank</th>
              <th className={`${cell} font-normal`}>Security</th>
              <th className={`${cell} text-right font-normal`}>Opportunity score</th>
              <th className={`${cell} text-right font-normal`}>Expected a year</th>
              <th className={`${cell} text-right font-normal`}>Downside</th>
              <th className={`${cell} font-normal`}>Risk tier</th>
              <th className={`${cell} font-normal`}>Thesis</th>
              {required !== null && <th className={`${cell} font-normal`}>Clears {grouped(required, 1)}%?</th>}
              <th className="py-1 font-normal">Better on both counts</th>
            </tr>
          </thead>
          <tbody>
            {ranked.map((r) => {
              const row = view.rows.get(r.securityId)!;
              const e = row.expected!;
              return (
                <tr key={r.securityId}>
                  <td className={cell}>{r.rank}</td>
                  <td className={cell}>
                    <Link href={`/research/security/${r.securityId}`} className="font-medium underline">
                      {r.label}
                    </Link>{" "}
                    {row.name} <span className="text-muted">({r.held ? "held" : "watched"})</span>
                  </td>
                  <td className={`${cell} text-right tabular-nums`} title={row.score ? `Scored ${row.score.asOf}` : undefined}>
                    {row.score?.value ? grouped(row.score.value, 0) : row.score ? "Not enough evidence" : "Not scored"}
                    {row.score?.value && row.score.action ? <span className="block text-xs text-muted">{ACTIONS[row.score.action] ?? row.score.action}</span> : null}
                  </td>
                  <td className={`${cell} text-right tabular-nums`} title={`Valuation version ${e.versionNumber} of ${e.valuedOn}${e.priceDate ? `, measured from the close on ${e.priceDate}` : ""}`}>
                    {pct(r.expectedReturn)}
                  </td>
                  <td className={`${cell} text-right tabular-nums`}>{r.downside === null ? "Not known" : pct(r.downside)}</td>
                  <td className={cell}>{e.riskTier ? TIERS[e.riskTier] : "Not set"}</td>
                  <td className={cell}>{row.thesis === undefined ? "None" : row.thesis === null ? "Written" : HEALTH[row.thesis]}</td>
                  {required !== null && <td className={cell}>{r.meetsRequired ? "Yes" : "No"}</td>}
                  <td className={`py-1 ${r.betterAlternatives.length > 0 ? "text-red-600 dark:text-red-400" : ""}`}>{r.held ? r.betterAlternatives.join(", ") || "None" : ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {unranked.length > 0 && (
        <div>
          <h2 className="mb-2 font-medium">Not ranked</h2>
          <ul className="flex flex-col gap-1 text-sm">
            {unranked.map((u) => (
              <li key={u.securityId}>
                <span className="font-medium">{u.label}</span> ({u.held ? "held" : "watched"}): {u.unrankedReason}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-xs text-muted">
        Expected returns and downsides come from each security&apos;s latest saved valuation and are moved to the latest stored close; they are estimates, not facts.
      </p>
    </div>
  );
}
