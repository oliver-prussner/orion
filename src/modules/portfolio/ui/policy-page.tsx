import { connection } from "next/server";
import { Suspense } from "react";
import { investmentPolicyRepository, SUGGESTED_POLICY, type PolicyVersion } from "@/core/db/repositories/investment-policy";
import { getDb } from "@/core/db/server";
import { dateInTimeZone, type Decimal, type LimitRoute, type PlainDate, type PolicyRuleLevel, type PolicyRuleResult } from "@/core/finance";
import { loadPortfolioRules, routeText, RULE_LABELS } from "@/core/portfolio";
import { shortDate } from "@/lib/ui/dates";
import { PageTitle, Section, SmallPrint } from "@/lib/ui/kit";
import { grouped, Notice } from "./exposure-table";
import { Approval } from "@/lib/ui/approval";
import { acceptSuggestedRulesAction } from "./actions";
import { TargetBar } from "./target-bar";
import { PolicyForm, type PolicyFormValues } from "./policy-form";
import { requireUserDb } from "@/core/auth/require-user-db";
import { LoadingScreen } from "@/lib/ui/loading-screen";

/** Investment policy (Stage C decision quality, issue #189): ollie's goals and limits, checked against today's holdings. */
export function PolicyPage() {
  return (
    <section className="page">
      <PageTitle title="Your rules" back={{ href: "/portfolio", label: "Portfolio" }}>
        Limits you set once, so every decision is checked against them.
      </PageTitle>
      <Suspense fallback={<LoadingScreen parts={["heading", "bars", 3]} />}>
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
    marginalTaxRatePercent: text(p?.marginalTaxRatePercent ?? null),
    otherRules: p?.otherRules ?? "",
  };
}

async function PolicyContent() {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user } = ctx;
  const repo = investmentPolicyRepository(db, user.id);
  const [saved, history] = await Promise.all([repo.current(), repo.history()]);
  const policy = saved ?? SUGGESTED_POLICY;
  const today = dateInTimeZone(new Date(), "Australia/Sydney");

  return (
    <div className="mt-6 grid grid-cols-1 items-start gap-7 lg:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-7">
        <Section title="How you stand today">
          <PolicyCheck policy={policy} userId={user.id} />
        </Section>
        {history.length > 0 && (
          <Section title="History">
            <ol className="card divide-y divide-border px-4">
              {history.map((v) => (
                <li key={v.id} className="py-3 text-[0.9375rem]">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="font-semibold">Version {v.versionNumber}</span>
                    <span className="text-[0.84375rem] text-muted">{shortDate(dateInTimeZone(v.createdAt, "Australia/Sydney"), today)}</span>
                  </span>
                  <span className="mt-0.5 block text-[0.84375rem] text-muted">{v.changeSummary}</span>
                </li>
              ))}
            </ol>
          </Section>
        )}
      </div>
      <Section title={saved ? "Change your rules" : "Orion's suggested rules"}>
        {!saved && (
          <div className="mb-4">
            <Approval
              tag="Waiting for you"
              title="Use Orion's suggested rules?"
              label="Use these"
              doneLabel="Saved"
              doneText="Orion's suggested rules are now yours"
              action={acceptSuggestedRulesAction}
            >
              <p className="text-muted">
                A start for a long-term investor who takes somewhat more risk. Your decisions are already checked against these. Accept it here, or change any number below and save.
              </p>
            </Approval>
          </div>
        )}
        <PolicyForm current={formValues(policy)} suggested={!saved} />
      </Section>
    </div>
  );
}

async function PolicyCheck({ policy, userId }: { policy: PolicyVersion; userId: string }) {
  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const checked = await loadPortfolioRules(getDb(), userId, today);
  if (checked.status === "no-accounts") return <Notice>Once your trades are in, this shows how you stand against each rule.</Notice>;
  if (checked.status === "mixed-currencies") return <Notice>Your accounts use different base currencies, which this check does not combine yet.</Notice>;
  const { rules, routes, currency, unpriced, skipped } = checked;

  const over = rules.filter((r) => r.level === "over").length;
  return (
    <div className="card p-4">
      {rules.length === 0 ? (
        <p className="text-[0.9375rem] text-muted">You have set no limit on one company, one sector or speculative ideas, or nothing has a price yet.</p>
      ) : (
        <>
          <p className={`text-xl leading-snug font-semibold ${over > 0 ? "text-negative" : rules.every((r) => r.level === "within") ? "text-positive" : ""}`}>
            {over > 0 ? `Over ${over} of your ${rules.length} limits` : rules.some((r) => r.level === "unknown") ? "Nothing over that Orion can check" : "Inside every limit"}
          </p>
          <ul aria-label="Your rules against what you own" className="mt-4 flex flex-col gap-5">
            {rules.map(({ result: r, level }) => (
              <li key={r.rule}>
                <div className="flex items-baseline justify-between gap-3 text-[0.9375rem]">
                  <span className="font-semibold">{RULE_LABELS[r.rule]}</span>
                  <span>
                    <span className={`figure font-medium ${level === "over" ? "text-negative" : ""}`}>{r.actualPercent ? `${grouped(r.actualPercent, 1)}%` : "Not known"}</span>{" "}
                    <span className="text-[0.84375rem] text-muted">of {grouped(r.limitPercent, 0)}%</span>
                  </span>
                </div>
                <TargetBar share={(r.actualPercent?.toNumber() ?? 0) / 100} target={r.limitPercent.toNumber() / 100} over={level === "over"} />
                <p className="mt-2 text-[0.84375rem] text-muted">{resultText(r, level)}</p>
                <WaysBack routes={routes.filter((x) => x.rule === r.rule)} currency={currency} today={today} />
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="mt-4 flex flex-col gap-1 border-t border-border pt-3 text-sm text-muted empty:hidden">
        {policy.requiredReturnPercent && <p>A new idea must be expected to return at least {grouped(policy.requiredReturnPercent, 1)}% a year.</p>}
        {unpriced.length > 0 && <p>Left out because they have no recent price: {unpriced.join(", ")}.</p>}
        {skipped.length > 0 && <p>Left out until a trade that does not add up is fixed: {skipped.join(", ")}.</p>}
      </div>
    </div>
  );
}

/** What it takes to get back within a broken limit (D-184): arithmetic on ollie's own limits, never a suggestion to trade. */
function WaysBack({ routes, currency, today }: { routes: readonly LimitRoute[]; currency: string; today: PlainDate }) {
  if (routes.length === 0) return null;
  return (
    <SmallPrint summary="What it takes to get back">
      <div className="flex flex-col gap-4">
        {routes.map((route) => {
          const t = routeText(route, currency, (d) => shortDate(d, today));
          return (
            <div key={route.label} className="flex flex-col gap-2">
              {routes.length > 1 && <p className="font-semibold text-foreground">{route.label}</p>}
              {t.after && <p>{t.after}</p>}
              <p className="text-foreground">{t.sell}</p>
              {t.gain && <p>{t.gain}</p>}
              <p>{t.keepCash}</p>
              <p className="text-foreground">{t.add}</p>
            </div>
          );
        })}
        <p>The sums behind your own limit, not a suggestion to trade or tax advice.</p>
      </div>
    </SmallPrint>
  );
}

function resultText(r: PolicyRuleResult, level: PolicyRuleLevel): string {
  if (level === "near") return "Within the limit, but close to it";
  if (r.status === "holds") return "Within the limit";
  if (r.status === "breaks") return `Over because of ${r.offenders.join(", ")}`;
  if (r.rule === "max_speculative") return `No risk level recorded for ${r.offenders.join(", ")}`;
  return `No sector recorded for ${r.offenders.join(", ")}`;
}
