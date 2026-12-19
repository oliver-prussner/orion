import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { signedInUser } from "@/core/auth/server";
import { proofGateRepository } from "@/core/db/repositories/proof-gate";
import { databaseConfigured, getDb } from "@/core/db/server";
import { dateInTimeZone } from "@/core/finance";
import { evaluateProofGate, PROOF_GATE, type ProofMeasure } from "@/core/research/proof-gate";

/**
 * Progress towards the proof-of-value gate (D-032, thresholds D-037). Orion
 * spends nothing until it has shown it improves decisions; this page counts
 * the evidence.
 */
export function ProofGatePage() {
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <p className="text-sm">
        <Link href="/research" className="underline">
          Research
        </Link>
      </p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Is Orion worth paying for?</h1>
      <p className="mt-2 max-w-3xl text-muted">
        Orion runs on free sources until it proves it helps your decisions. These are the targets for the proof period, set as editable defaults (decision D-037). Meeting measures 1
        to 4 only allows the first paid step to be proposed; each paid service still needs your approval. The alert measure counts only once Orion raises alerts from news
        and events, not from prices.
      </p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <ProofGateContent />
      </Suspense>
    </section>
  );
}

async function ProofGateContent() {
  await connection();
  if (!databaseConfigured()) return <p className="mt-8 text-sm text-muted">The database is not connected in this environment, so there is nothing to show yet.</p>;
  const user = await signedInUser();
  if (!user) return <p className="mt-8 text-sm text-muted">Please sign in again.</p>;
  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const counts = await proofGateRepository(getDb(), user.id).counts({ start: PROOF_GATE.start, end: PROOF_GATE.end });
  const gate = evaluateProofGate(counts, today);

  return (
    <div className="mt-8 flex flex-col gap-8">
      <p className="text-sm">
        Proof period {gate.start} to {gate.end}
        {gate.daysLeft > 0 ? `, ${gate.daysLeft} days left` : ", ended"}.{" "}
        <strong>
          {gate.open
            ? "The counted measures are met."
            : `${gate.measures.filter((m) => m.status === "met").length} of ${gate.measures.filter((m) => m.status !== "not_measured").length} counted measures met.`}
        </strong>
      </p>
      <ol className="flex flex-col gap-3" aria-label="Proof measures">
        {gate.measures.map((m) => (
          <Measure key={m.number} measure={m} />
        ))}
        <li className="rounded-lg border border-border px-4 py-3">
          <p className="font-medium">5. Time spent reviewing</p>
          <p className="mt-1 text-sm text-muted">Your judgement at the end of the period: does Orion save or justify the time you spend on it? Orion does not measure this.</p>
        </li>
      </ol>
      <div className="text-sm text-muted">
        <p className="font-medium text-foreground">How each measure is counted</p>
        <ul className="mt-1 list-disc pl-5">
          <li>
            Buys and sells come from the decision journal on each security&apos;s research page. A decision counts as having a thesis when it was recorded against one.
          </li>
          <li>Companies count once they have published research, at least one valuation version and a published bear case.</li>
          <li>
            Rate alerts on the{" "}
            <Link href="/automations" className="underline">
              Automations
            </Link>{" "}
            page as &ldquo;Worth reading&rdquo; or &ldquo;Not useful&rdquo;. Only alerts about news, announcements and broken theses count; price alerts do not show
            what Orion adds.
          </li>
          <li>When Orion changes or stops a decision, say what it showed you in the decision form.</li>
        </ul>
      </div>
    </div>
  );
}

function Measure({ measure }: { measure: ProofMeasure }) {
  const met = measure.status === "met";
  const label = met ? "Met" : measure.status === "not_measured" ? "Not measured yet" : "Not yet";
  return (
    <li className="rounded-lg border border-border px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">
          {measure.number}. {measure.title}
        </span>
        <span className={`rounded border px-1.5 text-xs ${met ? "border-green-600 text-green-700 dark:text-green-400" : "border-border text-muted"}`}>{label}</span>
      </div>
      <p className="mt-1 text-sm">{measure.progress}</p>
      <p className="text-xs text-muted">Target: {measure.target}</p>
    </li>
  );
}
