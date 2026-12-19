import { meanScore, summariseErrors, toDecimal, type Decimal, type DecimalInput, type ProbabilityEvent } from "@/core/finance";

/**
 * Orion's forecast track record (ollie's vision: learn from past forecasts).
 * Pure. Groups resolved predictions by valuation method and sector and says
 * how they did: the bias and size of expected-return errors, and how often the
 * most likely scenario was the one that came closest. Then turns the record
 * into a plain adjustment for a new forecast, shrunk towards zero when the
 * record is short (credibility weighting), so one or two lucky or unlucky
 * forecasts barely move anything.
 */

export type ValuationMethod = "dcf" | "risked_nav";

export const METHOD_LABELS: Record<ValuationMethod, string> = { dcf: "Discounted cash flow", risked_nav: "Explorer (risked NAV)" };

/** One resolved or open prediction, as the track record needs it. */
export interface TrackRecordRow {
  readonly method: ValuationMethod;
  readonly sector: string | null;
  readonly kind: "scenario_probabilities" | "expected_return" | "price_convergence";
  readonly resolved: boolean;
  /** Expected returns: realised minus predicted yearly return. */
  readonly error: Decimal | null;
  /** Scenario predictions scored on reported results: each scenario's probability and whether it came closest. */
  readonly events: readonly ProbabilityEvent[];
  readonly brierScore: Decimal | null;
  /** "fundamentals" for scenario odds scored on reported results; price-based scenario rows are left out (they measure the market). */
  readonly basis: "fundamentals" | "price" | null;
}

export interface TrackRecordGroup {
  /** "all", a method, a sector, or "method · sector". */
  readonly key: string;
  readonly method: ValuationMethod | null;
  readonly sector: string | null;
  /** Resolved expected-return predictions. */
  readonly returns: { readonly count: number; readonly bias: Decimal | null; readonly meanAbsoluteError: Decimal | null };
  /** Resolved scenario predictions scored on reported results. */
  readonly scenarios: { readonly count: number; readonly hits: number; readonly hitRate: Decimal | null; readonly meanBrier: Decimal | null };
}

/** Did the scenario given the highest probability come closest? A tie for highest counts as a hit if any tied one came closest. */
export function mostLikelyHappened(events: readonly ProbabilityEvent[]): boolean | null {
  if (events.length === 0) return null;
  const ps = events.map((e) => toDecimal(e.probability));
  const top = ps.reduce((m, p) => (p.greaterThan(m) ? p : m), ps[0]!);
  return events.some((e, i) => e.happened && ps[i]!.equals(top));
}

function group(key: string, method: ValuationMethod | null, sector: string | null, rows: readonly TrackRecordRow[]): TrackRecordGroup {
  const returns = summariseErrors(rows.filter((r) => r.resolved && r.kind === "expected_return" && r.error).map((r) => r.error!));
  const scenarioRows = rows.filter((r) => r.resolved && r.basis === "fundamentals" && r.events.length > 0);
  const hits = scenarioRows.filter((r) => mostLikelyHappened(r.events)).length;
  return {
    key,
    method,
    sector,
    returns: { count: returns.count, bias: returns.meanError, meanAbsoluteError: returns.meanAbsoluteError },
    scenarios: {
      count: scenarioRows.length,
      hits,
      hitRate: scenarioRows.length === 0 ? null : toDecimal(hits).dividedBy(scenarioRows.length),
      meanBrier: meanScore(scenarioRows.flatMap((r) => (r.brierScore ? [r.brierScore] : []))),
    },
  };
}

const sectorOf = (r: TrackRecordRow) => r.sector ?? "No sector";

/** The record overall, by method, by sector and by method and sector; groups with nothing resolved are left out. */
export function buildTrackRecord(rows: readonly TrackRecordRow[]): TrackRecordGroup[] {
  const out = [group("all", null, null, rows)];
  const methods = [...new Set(rows.map((r) => r.method))].sort();
  const sectors = [...new Set(rows.map(sectorOf))].sort();
  for (const m of methods) out.push(group(m, m, null, rows.filter((r) => r.method === m)));
  for (const s of sectors) out.push(group(s, null, s, rows.filter((r) => sectorOf(r) === s)));
  for (const m of methods) for (const s of sectors) out.push(group(`${m} · ${s}`, m, s, rows.filter((r) => r.method === m && sectorOf(r) === s)));
  return out.filter((g) => g.returns.count > 0 || g.scenarios.count > 0);
}

/** Resolved forecasts a group needs before it is used for an adjustment. */
export const MIN_RESOLVED_FOR_ADJUSTMENT = 3;
/** Credibility constant: a record of n forecasts gets weight n / (n + K). With K = 10, 10 forecasts carry half their bias. */
export const CREDIBILITY_K = 10;

export type ReturnAdjustment =
  | { readonly status: "no_record"; readonly note: string }
  | {
      readonly status: "adjusted";
      /** The group the adjustment comes from: the most specific with enough resolved forecasts. */
      readonly basis: string;
      readonly count: number;
      readonly bias: Decimal;
      readonly credibility: Decimal;
      /** bias × credibility: the change to apply to a predicted yearly return. */
      readonly shift: Decimal;
      readonly note: string;
    };

const pts = (d: Decimal) => `${d.abs().times(100).toFixed(1)} points`;

/**
 * How Orion's own record says a new forecast of yearly return should be read:
 * the most specific of method · sector, method, then all with at least
 * `MIN_RESOLVED_FOR_ADJUSTMENT` resolved expected returns, its bias shrunk by
 * credibility. A deterministic calculation from the ledger, not a new forecast.
 */
export function returnAdjustment(record: readonly TrackRecordGroup[], method: ValuationMethod, sector: string | null): ReturnAdjustment {
  const s = sector ?? "No sector";
  const order = [`${method} · ${s}`, method, "all"];
  const chosen = order.map((k) => record.find((g) => g.key === k)).find((g) => g && g.returns.count >= MIN_RESOLVED_FOR_ADJUSTMENT && g.returns.bias);
  if (!chosen) {
    const resolved = record.find((g) => g.key === "all")?.returns.count ?? 0;
    return {
      status: "no_record",
      note: `Not enough resolved forecasts to learn from yet (${resolved} expected returns resolved; ${MIN_RESOLVED_FOR_ADJUSTMENT} needed).`,
    };
  }
  const n = chosen.returns.count;
  const bias = chosen.returns.bias!;
  const credibility = toDecimal(n).dividedBy(n + CREDIBILITY_K);
  const shift = bias.times(credibility);
  const label = chosen.key === "all" ? "all past forecasts" : chosen.method && chosen.sector ? `past ${METHOD_LABELS[chosen.method]} forecasts in ${chosen.sector}` : `past ${METHOD_LABELS[chosen.method!]} forecasts`;
  const direction = bias.isNegative() ? "overestimated" : bias.isZero() ? "matched" : "underestimated";
  const note = bias.isZero()
    ? `On average, ${label} (${n} resolved) matched the realised return.`
    : `On average, ${label} (${n} resolved) ${direction} the yearly return by ${pts(bias)}. Weighted by how much record there is (${credibility.times(100).toFixed(0)}%), that suggests reading new forecasts ${pts(shift)} ${shift.isNegative() ? "lower" : "higher"}.`;
  return { status: "adjusted", basis: chosen.key, count: n, bias, credibility, shift, note };
}

/** A predicted yearly return read through the track record. */
export function adjustedReturn(predicted: DecimalInput, adjustment: ReturnAdjustment): Decimal {
  const p = toDecimal(predicted);
  return adjustment.status === "adjusted" ? p.plus(adjustment.shift) : p;
}
