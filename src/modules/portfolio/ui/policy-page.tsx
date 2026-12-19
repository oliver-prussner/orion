import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { signedInUser } from "@/core/auth/server";
import { investmentPolicyRepository, SUGGESTED_POLICY, type PolicyVersion } from "@/core/db/repositories/investment-policy";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { databaseConfigured, getDb } from "@/core/db/server";
import { dateInTimeZone, type Decimal, type PolicyRuleResult } from "@/core/finance";
import { portfolioSnapshot } from "@/core/portfolio";
import { portfolioPolicyCheck, RULE_LABELS } from "../services/policy";
import { grouped, Notice } from "./exposure-table";
import { PolicyForm, type PolicyFormValues } from "./policy-form";

/** Investment policy (Stage C decision quality, issue #189): ollie's goals and limits, checked against today's holdings. */
export function PolicyPage() {
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <p className="text-sm">
        <Link href="/portfolio" className="underline">
          Portfolio
        </Link>
      </p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Investment policy</h1>
      <p className="mt-2 text-muted">
        Your goals and limits, written down once so every decision can be checked against them. Each change is kept as a new version.
      </p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <PolicyContent />
      </Suspense>
    </section>
  );
}

const text = (v: Decimal | number | null) => (v === null ? "" : v.toString());

function formValues(p: PolicyVersion | null): PolicyFormValues {
  return {
    goals: p?.goals ?? "",
    horizonYears: text(p?.horizonYears ?? null),
    maxPositionPercent: text(p?.maxPositionPercent ?? null),
    maxSectorPercent: text(p?.maxSectorPercent ?? null),
    maxSpeculativePercent: text(p?.maxSpeculativePercent ?? null),
    requiredReturnPercent: text(p?.requiredReturnPercent ?? null),
    bearCaseMaxAgeDays: p?.bearCaseMaxAgeDays?.toString() ?? "",
    averagingDownFallPercent: text(p?.averagingDownFallPercent ?? null),
    otherRules: p?.otherRules ?? "",
  };
}

async function PolicyContent() {
  await connection();
  if (!databaseConfigured()) return <Notice>The database is not connected in this environment, so there is nothing to show yet.</Notice>;
  const user = await signedInUser();
  if (!user) return <Notice>Please sign in again.</Notice>;
  const db = getDb();
  const repo = investmentPolicyRepository(db, user.id);
  const [saved, history] = await Promise.all([repo.current(), repo.history()]);
  const policy = saved ?? SUGGESTED_POLICY;

  return (
    <div className="mt-8 flex flex-col gap-10">
      <div>
        <h2 className="mb-2 text-xl font-semibold">Check against today&apos;s holdings</h2>
        <PolicyCheck policy={policy} userId={user.id} />
      </div>
      <div>
        <h2 className="mb-2 text-xl font-semibold">{saved ? `Policy version ${saved.versionNumber}` : "Orion's suggested policy"}</h2>
        {!saved && (
          <p className="mb-3 text-sm">
            You asked Orion to choose, so this is a starting point for a long-term investor who will take somewhat more risk and wants to spread across more sectors. Orion already
            checks your holdings and purchases against it. Save it as it is, or change any number first.
          </p>
        )}
        <PolicyForm current={formValues(policy)} />
      </div>
      {history.length > 0 && (
        <div>
          <h2 className="mb-2 text-xl font-semibold">History</h2>
          <ol className="flex flex-col gap-2 text-sm">
            {history.map((v) => (
              <li key={v.id}>
                <span className="font-medium">Version {v.versionNumber}</span>{" "}
                <span className="text-muted">{v.createdAt.toISOString().slice(0, 10)}</span>: {v.changeSummary}
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

async function PolicyCheck({ policy, userId }: { policy: PolicyVersion; userId: string }) {
  const db = getDb();
  const snapshot = await portfolioSnapshot(db, userId, dateInTimeZone(new Date(), "Australia/Sydney"));
  const healthy = snapshot.accounts.filter((a) => !a.problem);
  const bases = [...new Set(healthy.map((a) => a.account.baseCurrency))];
  if (healthy.length === 0) return <Notice>No accounts with working holdings yet.</Notice>;
  if (bases.length > 1) return <Notice>Your accounts use different base currencies, which this check does not combine yet.</Notice>;
  const ids = [...new Set(healthy.flatMap((a) => (a.valuation?.holdings ?? []).map((h) => h.securityId)))];
  const [securities, sectors] = await Promise.all([securityMasterRepository(db).findByIds(ids), sectorsRepository(db, userId).forSecurities(ids)]);
  const { results, unpriced } = portfolioPolicyCheck(policy, healthy, securities, sectors);
  const skipped = snapshot.accounts.filter((a) => a.problem).map((a) => a.account.name);

  return (
    <div className="flex flex-col gap-3">
      {results.length === 0 ? (
        <p className="text-sm text-muted">The policy sets no position, sector or speculative limits, or nothing is priced yet.</p>
      ) : (
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Policy limits against today&apos;s holdings</caption>
          <thead className="text-muted">
            <tr>
              <th className="py-1 pr-3 font-normal">Rule</th>
              <th className="py-1 pr-3 text-right font-normal">Limit</th>
              <th className="py-1 pr-3 text-right font-normal">Now</th>
              <th className="py-1 font-normal">Result</th>
            </tr>
          </thead>
          <tbody>
            {results.map((r) => (
              <tr key={r.rule} className="border-t border-border">
                <td className="py-1 pr-3">{RULE_LABELS[r.rule]}</td>
                <td className="py-1 pr-3 text-right tabular-nums">{grouped(r.limitPercent, 1)}%</td>
                <td className="py-1 pr-3 text-right tabular-nums">{r.actualPercent ? `${grouped(r.actualPercent, 1)}%` : "?"}</td>
                <td className="py-1">{resultText(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {policy.requiredReturnPercent && (
        <p className="text-sm text-muted">
          Required return: {grouped(policy.requiredReturnPercent, 1)}% a year. New ideas are compared with it once their expected returns are recorded.
        </p>
      )}
      {unpriced.length > 0 && <p className="text-sm text-muted">Left out because they have no recent price: {unpriced.join(", ")}.</p>}
      {skipped.length > 0 && <p className="text-sm text-muted">Left out until their ledger problem is fixed: {skipped.join(", ")}.</p>}
    </div>
  );
}

function resultText(r: PolicyRuleResult): string {
  if (r.status === "holds") return "Within the limit";
  if (r.status === "breaks") return `Over the limit: ${r.offenders.join(", ")}`;
  if (r.rule === "max_speculative") return `Unknown: no risk tier recorded for ${r.offenders.join(", ")}`;
  return `Unknown: no sector recorded for ${r.offenders.join(", ")}`;
}
