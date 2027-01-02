import { Empty, Fold, PageTitle, Section } from "@/lib/ui/kit";
import { Folded } from "@/lib/ui/folded";
import { PartsBar } from "./reading";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireUserDb } from "@/core/auth/require-user-db";
import { credibilityRepository } from "@/core/db/repositories/credibility";
import { evidenceChecksRepository } from "@/core/db/repositories/evidence-checks";
import { MIN_FOR_RATE, sourceTrackRecord, type PublisherRecord } from "@/core/research/source-track-record";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { percent } from "../services/predictions";

/** Source track record (spec §18): which publishers and commentators proved right. */
export function SourcesPage() {
  return (
    <section className="page">
      <PageTitle back={{ href: "/research", label: "Companies" }} title="Which sources have been right">
        Which publishers proved right. A rate shows once {MIN_FOR_RATE} of their forecasts have settled.
      </PageTitle>
      <Suspense
        fallback={<LoadingScreen parts={["heading", "bars", 6]} className="mt-5 flex flex-col gap-6" />}
      >
        <SourcesContent />
      </Suspense>
    </section>
  );
}

async function SourcesContent() {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <p className="mt-5 text-muted">{ctx.message}</p>;
  const [claims, promises] = await Promise.all([evidenceChecksRepository(ctx.db, ctx.user.id).trackRecordRows(), credibilityRepository(ctx.db, ctx.user.id).settled()]);
  const records = sourceTrackRecord(claims, promises);
  if (records.length === 0)
    return (
      <div className="mt-5">
        <Empty>No sourced claims yet. Import research with sources to start a track record.</Empty>
      </div>
    );
  const rated = records.filter((r) => r.forecasts.hitRate).sort((a, b) => b.forecasts.hitRate!.comparedTo(a.forecasts.hitRate!));
  const unrated = records.filter((r) => !r.forecasts.hitRate);
  const anySettled = records.some((r) => r.forecasts.right + r.forecasts.partly + r.forecasts.wrong > 0);
  return (
    <div className={`mt-5 grid grid-cols-1 items-start gap-7 ${rated.length > 0 ? "lg:grid-cols-2" : ""}`}>
      {rated.length > 0 && (
        <Section title="Rated, best first">
          <Publishers label="Rated publishers" records={rated} />
        </Section>
      )}
      <Section title={rated.length > 0 ? "Not enough settled yet" : "Publishers"}>
        {!anySettled && <p className="mb-1 text-[0.9375rem] text-muted">No forecast has settled yet, so nobody has a rate.</p>}
        <Publishers label="Publishers" records={unrated} />
      </Section>
      <Fold summary="How this is worked out">
        <p className="max-w-prose text-muted">
          A forecast is guidance, consensus, an opinion or speculation. It settles when you answer &ldquo;Did it come true?&rdquo; under the claim in a report. A company is also judged by its own forecasts and promises that Orion has checked. A partly true one counts as half. &ldquo;Held up&rdquo;
          is how many of the claims you checked still matched their source.
        </p>
      </Fold>
    </div>
  );
}

function Publishers({ label, records }: { label: string; records: readonly PublisherRecord[] }) {
  if (records.length === 0) return <p className="text-[0.9375rem] text-muted">Every publisher has a rate.</p>;
  return (
    <Folded
      label={label}
      shown={8}
      items={records.map((r) => {
        const f = r.forecasts;
        const settled = f.right + f.partly + f.wrong;
        const reviewed = r.reviews.checked + r.reviews.outdated + r.reviews.conflicting;
        return (
          <li key={r.publisher} className="py-3 text-[0.9375rem]">
            <div className="flex items-baseline justify-between gap-4">
              <span className="min-w-0 font-semibold">{r.publisher}</span>
              {f.hitRate && (
                <span className="shrink-0">
                  <span className="figure font-semibold tabular-nums">{percent(f.hitRate)}</span> <span className="text-[0.84375rem] text-muted">right</span>
                </span>
              )}
            </div>
            {settled > 0 && (
              <div className="mt-2">
                <PartsBar
                  parts={[
                    { share: f.right / settled, tone: "good" },
                    { share: f.partly / settled, tone: "plain" },
                    { share: f.wrong / settled, tone: "bad" },
                  ]}
                />
              </div>
            )}
            <p className="mt-1 text-[0.84375rem] text-muted">
              {settled > 0 && `${f.right} right, ${f.partly} partly, ${f.wrong} wrong. `}
              {f.open > 0 && `${f.open} forecast${f.open === 1 ? "" : "s"} still open. `}
              {r.claims === 0 ? "No claims cited" : `${r.claims} claim${r.claims === 1 ? "" : "s"} cited`}
              {reviewed > 0 ? `, ${r.reviews.checked} of ${reviewed} checked held up${r.reviews.reliability ? ` (${percent(r.reviews.reliability)})` : ""}` : ""}.
            </p>
          </li>
        );
      })}
    />
  );
}
