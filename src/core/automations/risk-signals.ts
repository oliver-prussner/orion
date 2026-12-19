import type { NewAlert } from "@/core/db/repositories/automations";
import { addDays, compareDates, toDecimal, type Decimal, type PlainDate } from "@/core/finance";

/**
 * Risk signals before the price moves (issue #251, review I7): research due
 * for review, a position over the policy's single-company limit after a price
 * move, a short position rising, and results within seven days. Pure: the run
 * loads the inputs. A broken thesis indicator is the `thesis_broken` kind;
 * insider selling waits for Form 4 transaction details (only filing headers
 * are stored today).
 */
export type RiskSignal = "review_due" | "policy_breach" | "shorts_rising" | "results_soon";

export const RISK_SIGNAL_LABELS: Record<RiskSignal, string> = {
  review_due: "Research review due",
  policy_breach: "Over the policy limit",
  shorts_rising: "Short position rising",
  results_soon: "Results within 7 days",
};

export const RESULTS_SOON_DAYS = 7;
export const SHORTS_LOOKBACK_DAYS = 7;

export interface RiskSignalInputs {
  today: PlainDate;
  tickers: ReadonlyMap<string, string>;
  /** Published research versions with a review date. */
  reviews: readonly { securityId: string; versionId: string; versionNumber: number; reviewDueOn: PlainDate }[];
  /** Policy single-company limit and position weights, when there is a policy and a priced portfolio. */
  concentration: { limitPercent: Decimal; policyVersion: number; weights: ReadonlyMap<string, Decimal> } | null;
  /** Short position events of the last SHORTS_LOOKBACK_DAYS. */
  shorts: readonly { eventId: string; securityId: string; occurredOn: PlainDate; percent: string; changePoints: string | null; material: boolean; source: string; url: string | null }[];
  /** Results dates in the calendar from today. */
  results: readonly { catalystId: string; securityId: string; eventDate: PlainDate; confirmed: boolean; source: string }[];
}

type SignalAlert = Omit<NewAlert, "dedupeKey"> & { signal: RiskSignal; key: string };

const two = (d: Decimal) => d.toFixed(2);

export function riskSignals(input: RiskSignalInputs): SignalAlert[] {
  const t = (id: string) => input.tickers.get(id) ?? "Security";
  const out: SignalAlert[] = [];

  for (const r of input.reviews) {
    if (compareDates(r.reviewDueOn, input.today) > 0) continue;
    out.push({
      signal: "review_due",
      key: `review:${r.versionId}`,
      securityId: r.securityId,
      materiality: "notable",
      title: `${t(r.securityId)}: research review due`,
      reason: `Research v${r.versionNumber} was due for review on ${r.reviewDueOn}. Check its claims and figures against the latest results and announcements.`,
      figures: { signal: "review_due", versionId: r.versionId, reviewDueOn: r.reviewDueOn },
      evidence: [{ source: `Research version ${r.versionNumber}` }],
    });
  }

  if (input.concentration) {
    const { limitPercent, policyVersion, weights } = input.concentration;
    for (const [securityId, weight] of weights) {
      if (!weight.greaterThan(limitPercent)) continue;
      out.push({
        signal: "policy_breach",
        key: `policy:${securityId}:v${policyVersion}`,
        securityId,
        materiality: "notable",
        title: `${t(securityId)}: over your ${two(limitPercent)}% single-company limit`,
        reason: `${t(securityId)} is ${two(weight)}% of the priced portfolio on ${input.today}, above the ${two(limitPercent)}% limit in policy version ${policyVersion}. Review whether to trim or to change the limit.`,
        figures: { signal: "policy_breach", weightPercent: weight.toString(), limitPercent: limitPercent.toString(), policyVersion },
        evidence: [{ source: `Investment policy version ${policyVersion} and the latest stored closes` }],
      });
    }
  }

  for (const s of input.shorts) {
    if (s.changePoints === null || !toDecimal(s.changePoints).greaterThan(0)) continue;
    out.push({
      signal: "shorts_rising",
      key: `shorts:${s.eventId}`,
      securityId: s.securityId,
      materiality: s.material ? "material" : "notable",
      title: `${t(s.securityId)}: short position up to ${s.percent}%`,
      reason: `Reported short positions rose ${s.changePoints} points to ${s.percent}% of shares on ${s.occurredOn}. Source: ${s.source}.`,
      figures: { signal: "shorts_rising", eventId: s.eventId, percent: s.percent, changePoints: s.changePoints },
      evidence: [{ source: s.source, url: s.url }],
    });
  }

  for (const r of input.results) {
    if (compareDates(r.eventDate, input.today) < 0 || compareDates(r.eventDate, addDays(input.today, RESULTS_SOON_DAYS)) > 0) continue;
    out.push({
      signal: "results_soon",
      key: `results:${r.catalystId}:${r.eventDate}`,
      securityId: r.securityId,
      materiality: "notable",
      title: `${t(r.securityId)}: results on ${r.eventDate}`,
      reason: `Results ${r.confirmed ? "confirmed" : "expected"} on ${r.eventDate}. Write down what you expect before they come out. Source: ${r.source}.`,
      figures: { signal: "results_soon", catalystId: r.catalystId, eventDate: r.eventDate },
      evidence: [{ source: r.source }],
    });
  }
  return out;
}
