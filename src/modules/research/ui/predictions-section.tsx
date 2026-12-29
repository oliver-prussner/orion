import { exactPriceText, toDecimal } from "@/core/finance";
import { Topic } from "@/lib/ui/kit";
import { companyHref } from "@/lib/company-links";
import Link from "next/link";
import type { Db } from "@/core/db/client";
import { predictionsRepository } from "@/core/db/repositories/predictions";
import { correctedPredictions } from "@/core/predictions/load-track-record";
import { fullDate } from "./reading";
import { predictionMeasure, predictionResult, predictionSays } from "../services/predictions";

/** The predictions ledger for one security (issue #196). */
export async function PredictionsSection({ db, userId, securityId }: { db: Db; userId: string; securityId: string }) {
  const predictions = await predictionsRepository(db, userId).list(securityId);
  return (
    <Topic id="predictions" title="Predictions" answer={predictions.length === 0 ? "None yet" : `${predictions.length} made, ${predictions.filter((p) => p.resolution).length} scored so far`}>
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
        <PredictionList label="Predictions" predictions={predictions} corrected={correctedPredictions(predictions)} />
      )}
    </Topic>
  );
}

type Prediction = Awaited<ReturnType<ReturnType<typeof predictionsRepository>["list"]>>[number];

/** Each prediction with what it said and how it turned out. */
export function PredictionList({ label, predictions, corrected }: { label: string; predictions: readonly Prediction[]; corrected: ReadonlyMap<string, number> }) {
  return (
    <ul aria-label={label} className="divide-y divide-border">
      {predictions.map((p) => {
        const replacedBy = corrected.get(p.valuationVersionId);
        return (
          <li key={p.id} className="flex flex-col gap-0.5 py-3 leading-snug first:pt-0 last:pb-0">
            <span className="font-semibold tabular-nums">{predictionSays(p)}</span>
            <span className="text-sm text-muted">
              {predictionMeasure(p)}. From valuation {p.valuationVersionNumber}, {fullDate(p.madeOn)}, at {exactPriceText(toDecimal(p.prediction.price), p.prediction.currency)}
            </span>
            <span className={`text-sm ${p.resolution && replacedBy === undefined ? "font-medium" : "text-muted"}`}>
              {replacedBy === undefined ? predictionResult(p) : `Not counted: corrected by valuation ${replacedBy}`}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** The same across companies: one part each, named once. */
export function PredictionsByCompany({ label, predictions, corrected }: { label: string; predictions: readonly Prediction[]; corrected: ReadonlyMap<string, number> }) {
  const companies = new Map<string, Prediction[]>();
  for (const p of predictions) companies.set(p.securityId, [...(companies.get(p.securityId) ?? []), p]);
  return (
    <ul aria-label={label} className="flex flex-col gap-5">
      {[...companies].map(([id, rows]) => {
        const code = `${rows[0]!.exchangeCode}:${rows[0]!.ticker}`;
        return (
          <li key={id}>
            <Link href={companyHref(id, "predictions")} className="mb-1 inline-flex min-h-11 items-center font-semibold text-accent">
              {code}
            </Link>
            <PredictionList label={`${label}, ${code}`} predictions={rows} corrected={corrected} />
          </li>
        );
      })}
    </ul>
  );
}
