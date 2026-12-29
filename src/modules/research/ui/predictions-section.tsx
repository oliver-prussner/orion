import { Fold } from "@/lib/ui/kit";
import { companyHref } from "@/lib/company-links";
import Link from "next/link";
import type { Db } from "@/core/db/client";
import { predictionsRepository } from "@/core/db/repositories/predictions";
import { correctedPredictions } from "@/core/predictions/load-track-record";
import { fullDate } from "./reading";
import { predictionMeasure, predictionResult } from "../services/predictions";

/** The predictions ledger for one security (issue #196). */
export async function PredictionsSection({ db, userId, securityId }: { db: Db; userId: string; securityId: string }) {
  const predictions = await predictionsRepository(db, userId).list(securityId);
  return (
    <section aria-labelledby="predictions" className="flex flex-col gap-3">
      <h2 id="predictions" className="text-lg font-semibold">
        Predictions
      </h2>
      <p className="text-sm text-muted">
        Every valuation with a price and scenario probabilities records what it predicts. Orion scores each one on its date from stored prices.{" "}
        <Link href="/research/scorecard" className="underline">
          See the scorecard
        </Link>
        .
      </p>
      {predictions.length === 0 ? (
        <p className="text-sm text-muted">No predictions yet. Save a valuation with a price and probabilities for bear, base and bull.</p>
      ) : (
        <Fold summary={predictions.length === 1 ? "See the prediction" : `See all ${predictions.length} predictions`}>
          <PredictionList label="Predictions" predictions={predictions} corrected={correctedPredictions(predictions)} />
        </Fold>
      )}
    </section>
  );
}

type Prediction = Awaited<ReturnType<ReturnType<typeof predictionsRepository>["list"]>>[number];

/** Each prediction with what it said and how it turned out. `showSecurity` leads with the company, for a list across companies. */
export function PredictionList({ label, predictions, corrected, showSecurity = false }: { label: string; predictions: readonly Prediction[]; corrected: ReadonlyMap<string, number>; showSecurity?: boolean }) {
  return (
    <ul aria-label={label} className="divide-y divide-border">
      {predictions.map((p) => {
        const replacedBy = corrected.get(p.valuationVersionId);
        return (
          <li key={p.id} className="flex flex-col gap-1 py-3 leading-snug first:pt-0">
            <span className="flex flex-wrap items-baseline justify-between gap-x-3">
              {showSecurity ? (
                <Link href={companyHref(p.securityId, "predictions")} className="font-semibold underline">
                  {p.exchangeCode}:{p.ticker}
                </Link>
              ) : (
                <span className="font-semibold">{predictionMeasure(p)}</span>
              )}
              <span className="text-sm text-muted">Made {fullDate(p.madeOn)}</span>
            </span>
            {showSecurity && <span className="text-sm text-muted">{predictionMeasure(p)}</span>}
            <span>{p.statement}</span>
            <span className={p.resolution && replacedBy === undefined ? "font-medium" : "text-muted"}>
              {replacedBy === undefined ? predictionResult(p) : `Not counted: corrected by valuation version ${replacedBy}`}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
