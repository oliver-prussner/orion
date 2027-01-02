import Link from "next/link";
import { Fold, PageTitle } from "@/lib/ui/kit";
import { fullDate, PartsBar } from "./reading";
import { connection } from "next/server";
import { Suspense } from "react";
import { journalRepository, type UnexplainedTrade } from "@/core/db/repositories/journal";
import { proofGateRepository } from "@/core/db/repositories/proof-gate";
import { dateInTimeZone } from "@/core/finance";
import { evaluateProofGate, PROOF_GATE, type ProofGateInputs, type ProofMeasure } from "@/core/research/proof-gate";
import { explainTradeHref } from "@/lib/company-links";
import { requireUserDb } from "@/core/auth/require-user-db";
import { LoadingScreen } from "@/lib/ui/loading-screen";

/**
 * Progress towards the proof-of-value gate (D-032, thresholds D-037). Orion
 * spends nothing until it has shown it improves decisions; this page counts
 * the evidence.
 */
export function ProofGatePage() {
  return (
    <section className="page">
      <PageTitle back={{ href: "/research", label: "Companies" }} title="Is Orion worth paying for?">
        Orion runs on free sources until it shows it helps your decisions.
      </PageTitle>
      <Suspense
        fallback={<LoadingScreen parts={["figure", "bars"]} className="mt-5 flex flex-col gap-6" />}
      >
        <ProofGateContent />
      </Suspense>
    </section>
  );
}

async function ProofGateContent() {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <p className="mt-5 text-muted">{ctx.message}</p>;
  const { db, user } = ctx;
  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const [counts, unexplained] = await Promise.all([
    proofGateRepository(db, user.id).counts({ start: PROOF_GATE.start, end: PROOF_GATE.end }),
    journalRepository(db, user.id).tradesWithoutDecision(PROOF_GATE.start),
  ]);
  const gate = evaluateProofGate(counts, today);
  const counted = gate.measures.filter((m) => m.status !== "not_measured");
  const met = counted.filter((m) => m.status === "met").length;
  const total = daysBetween(gate.start, gate.end);

  return (
    <div className="mt-5 flex flex-col gap-6">
      <div className="card flex flex-col gap-3 p-4">
        <p>
          <span className="figure-lg text-[2rem] leading-tight font-semibold">
            {met} of {counted.length}
          </span>{" "}
          <span className="ml-0.5 text-muted">counted measures met</span>
        </p>
        <p className="text-[0.9375rem] text-muted">
          {gate.daysLeft > 0 ? `${gate.daysLeft} days left` : "The proof period has ended"}. It runs from {fullDate(gate.start)} to {fullDate(gate.end)}.
        </p>
        <PartsBar parts={[{ share: total ? (total - gate.daysLeft) / total : 1, tone: "plain" }]} />
        {gate.open && <p className="font-semibold text-positive">The counted measures are met, so a first paid step can be proposed.</p>}
      </div>

      <ol className="card divide-y divide-border px-4" aria-label="Proof measures">
        {gate.measures.map((m) => (
          <Measure key={m.number} measure={m} done={doneShare(m.number, counts)} trades={m.number === 1 ? unexplained : []} />
        ))}
        <li className="py-4">
          <p className="font-semibold">Time spent reviewing</p>
          <p className="mt-1 text-[0.9375rem] text-muted">Your call at the end: does Orion save or justify the time you spend on it? Orion does not measure this.</p>
        </li>
      </ol>

      <Fold summary="How each measure is counted">
        <ul className="flex max-w-prose list-disc flex-col gap-2 pl-5 text-muted">
          <li>Buys and sells come from the decisions you record on a company&apos;s My notes tab. One counts as having reasons when you had written yours before it.</li>
          <li>Companies count once they have accepted research, a valuation and an accepted case against.</li>
          <li>
            Rate alerts on the{" "}
            <Link href="/automations" className="text-foreground underline">
              Alerts
            </Link>{" "}
            screen as &ldquo;Useful&rdquo; or &ldquo;Not useful&rdquo;. Only alerts from news, announcements and reasons that failed count, because price alerts do not show what Orion adds.
          </li>
          <li>When Orion changes or stops a decision, say what it showed you when you record the decision.</li>
          <li>Meeting these only lets the first paid step be proposed. Each paid service still needs your yes.</li>
        </ul>
      </Fold>
    </div>
  );
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** How far along a measure is, for its bar only; the words beside it carry the figures. */
function doneShare(measure: ProofMeasure["number"], c: ProofGateInputs): number {
  switch (measure) {
    case 1:
      return c.tradeDecisions ? c.tradeDecisionsWithThesis / c.tradeDecisions : 0;
    case 2:
      return c.companiesWithResearchAndValuation / PROOF_GATE.companiesWithResearchAndValuation;
    case 3:
      return (c.alertsRatedWorthReading + c.alertsRatedNotUseful) / PROOF_GATE.minimumRatings;
    case 4:
      return c.decisionsChangedByOrion / PROOF_GATE.decisionsChangedByOrion;
  }
}

function Measure({ measure, done, trades }: { measure: ProofMeasure; done: number; trades: readonly UnexplainedTrade[] }) {
  const met = measure.status === "met";
  return (
    <li className="py-4">
      <div className="flex items-start justify-between gap-4">
        <span className="font-semibold">{measure.title}</span>
        <span className={`shrink-0 text-[0.9375rem] font-semibold ${met ? "text-positive" : "text-muted"}`}>{met ? "Met" : measure.status === "not_measured" ? "Not measured" : "Not yet"}</span>
      </div>
      <div className="mt-2.5">
        <PartsBar parts={[{ share: done, tone: met ? "good" : "plain" }]} />
      </div>
      <p className="mt-2 text-[0.9375rem]">{measure.progress}</p>
      <p className="text-[0.84375rem] text-muted">Target: {measure.target}</p>
      {trades.length > 0 && (
        <p className="mt-1.5 text-[0.9375rem]">
          Not counted, because no decision is written down for them:{" "}
          {trades.map((t, i) => (
            <span key={`${t.securityId}-${t.action}-${t.tradeDate}`}>
              {i > 0 && ", "}
              <Link href={explainTradeHref(t.securityId, t.action, t.tradeDate)} className="underline">
                {t.ticker} {t.action === "buy" ? "bought" : "sold"} {fullDate(t.tradeDate)}
              </Link>
            </span>
          ))}
          .
        </p>
      )}
    </li>
  );
}
