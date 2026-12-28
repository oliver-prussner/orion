import { Fold } from "@/lib/ui/kit";
import { companyHref } from "@/lib/company-links";
import Link from "next/link";
import type { Db } from "@/core/db/client";
import { predictionsRepository } from "@/core/db/repositories/predictions";
import { correctedPredictions } from "@/core/predictions/load-track-record";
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
          <PredictionTable predictions={predictions} />
        </Fold>
      )}
    </section>
  );
}

export function PredictionTable({ predictions, showSecurity = false }: { predictions: Awaited<ReturnType<ReturnType<typeof predictionsRepository>["list"]>>; showSecurity?: boolean }) {
  const corrected = correctedPredictions(predictions);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Predictions and how they turned out</caption>
        <thead className="text-muted">
          <tr>
            {showSecurity && <th className="py-1 pr-3 font-normal">Security</th>}
            <th className="py-1 pr-3 font-normal">Made</th>
            <th className="py-1 pr-3 font-normal">Measured on</th>
            <th className="py-1 pr-3 font-normal">Prediction</th>
            <th className="py-1 font-normal">Result</th>
          </tr>
        </thead>
        <tbody>
          {predictions.map((p) => (
            <tr key={p.id} className="border-t border-border align-top">
              {showSecurity && (
                <td className="py-1 pr-3">
                  <Link href={companyHref(p.securityId, "predictions")} className="underline">
                    {p.exchangeCode}:{p.ticker}
                  </Link>
                </td>
              )}
              <td className="py-1 pr-3 whitespace-nowrap">{p.madeOn}</td>
              <td className="py-1 pr-3">{predictionMeasure(p)}</td>
              <td className="py-1 pr-3">{p.statement}</td>
              <td className="py-1">
                {corrected.has(p.valuationVersionId) ? (
                  <span className="text-muted">Not counted: corrected by valuation version {corrected.get(p.valuationVersionId)}</span>
                ) : (
                  predictionResult(p)
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
