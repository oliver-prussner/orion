import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireUserDb } from "@/core/auth/require-user-db";
import { evidenceChecksRepository } from "@/core/db/repositories/evidence-checks";
import { MIN_FOR_RATE, sourceTrackRecord } from "@/core/research/source-track-record";
import { percent } from "../services/predictions";

/** Source track record (spec §18): which publishers and commentators proved right. */
export function SourcesPage() {
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <p className="text-sm">
        <Link href="/research" className="underline">
          Research
        </Link>
      </p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Source track record</h1>
      <p className="mt-2 max-w-3xl text-muted">
        Every publisher your research cites, with how its forward-looking claims (guidance, consensus, opinions, speculation) turned out and how its claims held up when you
        checked them against the source. Record an outcome with &quot;Did it come true?&quot; under a claim in a research version. Rates appear from {MIN_FOR_RATE} settled
        claims; a partly true claim counts as half.
      </p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <SourcesContent />
      </Suspense>
    </section>
  );
}

async function SourcesContent() {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <p className="mt-8 text-sm text-muted">{ctx.message}</p>;
  const records = sourceTrackRecord(await evidenceChecksRepository(ctx.db, ctx.user.id).trackRecordRows());
  if (records.length === 0) return <p className="mt-8 text-sm text-muted">No sourced claims yet. Import research with sources to start a track record.</p>;
  return (
    <table className="mt-8 w-full text-left text-sm" aria-label="Publishers">
      <thead className="text-muted">
        <tr>
          <th className="py-1 pr-3 font-normal">Publisher</th>
          <th className="py-1 pr-3 font-normal">Claims</th>
          <th className="py-1 pr-3 font-normal">Forecasts: right / partly / wrong (open)</th>
          <th className="py-1 pr-3 font-normal">Hit rate</th>
          <th className="py-1 pr-3 font-normal">Checked / outdated / conflicting</th>
          <th className="py-1 font-normal">Held up</th>
        </tr>
      </thead>
      <tbody>
        {records.map((r) => (
          <tr key={r.publisher} className="border-t border-border">
            <td className="py-1 pr-3">{r.publisher}</td>
            <td className="py-1 pr-3">{r.claims}</td>
            <td className="py-1 pr-3">
              {r.forecasts.right} / {r.forecasts.partly} / {r.forecasts.wrong} ({r.forecasts.open})
            </td>
            <td className="py-1 pr-3">{r.forecasts.hitRate ? percent(r.forecasts.hitRate) : "–"}</td>
            <td className="py-1 pr-3">
              {r.reviews.checked} / {r.reviews.outdated} / {r.reviews.conflicting}
            </td>
            <td className="py-1">{r.reviews.reliability ? percent(r.reviews.reliability) : "–"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
