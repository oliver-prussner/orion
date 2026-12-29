import { businessProfit } from "../business-profit";
import { freeCashFlow } from "../cash-flow";
import { daysBetween, type PlainDate } from "../dates";
import { toDecimal, type Decimal } from "../decimal";
import { cagr, computeRatios, returnOnCapitalForScore, type ReportedPeriod } from "../ratios";
import { looksLikeSplit } from "../share-split";
import type { InputEvidence, SubFactorInput } from "./types";

/**
 * Metric inputs for the standard quality template (QUALITY_STANDARD_V1) from a
 * company's annual statements. Pure. Each input's evidence date is when the latest
 * period it uses became known, so a past score only sees what was known then.
 * A metric that cannot be computed is left out (missing) with the reason.
 */

export interface MetricSource {
  /** When a period's figures became known (publication or import date). */
  readonly knownAt: (periodEnd: PlainDate) => PlainDate;
  /** Evidence category: 2 for company-reported figures checked against the report, 7 otherwise. */
  readonly category: number;
  /** Human-readable source, e.g. "Annual reports, entered by hand". */
  readonly source: string;
}

export interface MetricInputs {
  readonly inputs: Readonly<Record<string, SubFactorInput>>;
  /** Why a metric was left out, by sub-factor key. */
  readonly gaps: Readonly<Record<string, string>>;
}

const mean = (xs: readonly Decimal[]) => xs.reduce((s, x) => s.plus(x), toDecimal(0)).dividedBy(xs.length);
const sampleSd = (xs: readonly Decimal[]) => {
  const m = mean(xs);
  return xs.reduce((s, x) => s.plus(x.minus(m).pow(2)), toDecimal(0)).dividedBy(xs.length - 1).sqrt();
};

/** Interest cover given to a profitable company with no borrowings and no interest: the top anchor of every template that scores it, since there is nothing to cover (D-075). */
export const NO_INTEREST_COVER = "12";

const ROIC_NOTE = "capital counted as at least a tenth of sales, and each year's return as no more than 50%";

/** Net debt to EBITDA given to a company that owes more than its cash and earns nothing to pay it with: past the bottom anchor of every template that scores it (D-105). */
export const DEBT_WITHOUT_EARNINGS = "12";

/** The accounts state both kinds of borrowings as zero, no interest was paid, and the business makes an operating profit. */
function nothingToCover(p: ReportedPeriod): boolean {
  const { current_debt, long_term_debt, finance_leases, interest_expense, operating_income } = p.lines;
  return Boolean((!finance_leases || finance_leases.isZero()) && current_debt?.isZero() && long_term_debt?.isZero() && (!interest_expense || interest_expense.isZero()) && operating_income?.greaterThan(0));
}

export function qualityMetricInputs(periods: readonly ReportedPeriod[], from: MetricSource): MetricInputs {
  const annual = periods.filter((p) => p.periodLength === "annual").sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  const inputs: Record<string, SubFactorInput> = {};
  const gaps: Record<string, string> = {};
  if (annual.length === 0) return { inputs, gaps: { all: "No annual statements stored." } };
  const ratios = computeRatios(annual);
  const ends = annual.map((p) => p.periodEnd);
  const last5 = ends.slice(-5);
  const last3 = ends.slice(-3);
  const latest = ends.at(-1)!;
  const evidence = (end: PlainDate, period: string): InputEvidence => ({ asOf: from.knownAt(end), category: from.category, source: from.source, period });
  const label = (p: PlainDate) => annual.find((a) => a.periodEnd === p)!.fiscalPeriod;
  const put = (key: string, value: Decimal, end: PlainDate, period: string) => {
    inputs[key] = { kind: "metric", value, evidence: evidence(end, period) };
  };

  const roic = annual.slice(-5).flatMap((p) => { const r = returnOnCapitalForScore(annual, p); return r ? [{ end: p.periodEnd, ...r }] : []; });
  if (roic.length >= 3) {
    const span = `${label(roic[0]!.end)} to ${label(roic.at(-1)!.end)}`;
    put("roic_5y", mean(roic.map((r) => r.value)), roic.at(-1)!.end, span);
    put("roic_stability", sampleSd(roic.map((r) => r.value)), roic.at(-1)!.end, span);
    if (roic.some((r) => r.adjusted)) {
      for (const key of ["roic_5y", "roic_stability"]) inputs[key] = { ...inputs[key]!, evidence: { ...inputs[key]!.evidence, source: `${from.source}: ${ROIC_NOTE}` } };
    }
  } else {
    // The newest year without one says what to look for, e.g. a borrowings line; the first year stored never has one, for want of a year before it.
    const why = [...last5].reverse().flatMap((end) => ratios.find((x) => x.metric === "roic" && x.fiscalPeriodEnd === end)?.reason ?? []).find((r) => !r.startsWith("No prior-year"));
    gaps.roic_5y = gaps.roic_stability = `ROIC needs at least 3 annual periods; ${roic.length} available.${why ? ` ${why}` : ""}`;
  }

  const owesWithoutEarnings = (end: PlainDate) => {
    const at = (metric: string) => ratios.find((x) => x.metric === metric && x.fiscalPeriodEnd === end)?.value;
    const [owed, earned] = [at("net_debt"), at("ebitda")];
    return Boolean(owed?.greaterThan(0) && earned && !earned.greaterThan(0));
  };
  for (const [key, metric] of [["net_debt_to_ebitda", "net_debt_to_ebitda"], ["interest_cover", "interest_cover"], ["current_ratio", "current_ratio"]] as const) {
    const r = ratios.find((x) => x.metric === metric && x.fiscalPeriodEnd === latest)!;
    if (r.value !== null) put(key, r.value, latest, label(latest));
    else if (key === "interest_cover" && nothingToCover(annual.at(-1)!)) {
      const e = evidence(latest, label(latest));
      inputs[key] = { kind: "metric", value: toDecimal(NO_INTEREST_COVER), evidence: { ...e, source: `${e.source}: no borrowings and no interest to pay, scored at the top anchor` } };
    }
    else if (key === "net_debt_to_ebitda" && owesWithoutEarnings(latest)) {
      const e = evidence(latest, label(latest));
      inputs[key] = { kind: "metric", value: toDecimal(DEBT_WITHOUT_EARNINGS), evidence: { ...e, source: `${e.source}: net debt with no EBITDA to pay it from, scored at the bottom` } };
    }
    else gaps[key] = r.reason ?? "Not reported.";
  }

  // Against what the business earned (D-097): a gain on an investment brings in no operating cash, so it would read as poor conversion.
  const conversion = annual.filter((p) => last3.includes(p.periodEnd)).flatMap((p) => {
    const cash = freeCashFlow(p.lines);
    const profit = businessProfit(p.lines);
    return cash && profit?.greaterThan(0) ? [{ end: p.periodEnd, value: cash.dividedBy(profit) }] : [];
  });
  if (conversion.length >= 2) put("cash_conversion", mean(conversion.map((r) => r.value)), conversion.at(-1)!.end, `${label(conversion[0]!.end)} to ${label(conversion.at(-1)!.end)}`);
  else gaps.cash_conversion = `Cash conversion needs at least 2 years with a profit from the business; ${conversion.length} available.`;

  // Share counts before a split cannot be compared with those after it, so per-share growth starts with the year of the split (D-130).
  const splitAt = annual.reduce((at, p, i) => (i > 0 && looksLikeSplit(annual[i - 1]!, p) ? i : at), 0);
  const splitNote = splitAt > 0 ? ` The share count went to ${annual[splitAt]!.lines.diluted_shares!.dividedBy(annual[splitAt - 1]!.lines.diluted_shares!).toDecimalPlaces(2).toString()} times its old level in ${annual[splitAt]!.fiscalPeriod} with no money to explain it, which looks like a split, so earlier years are left out.` : "";
  const sinceSplit = (value: (p: ReportedPeriod) => Decimal | null) => (p: ReportedPeriod) => (annual.indexOf(p) < splitAt ? null : value(p));

  const growth = (key: string, maxYears: number, minYears: number, value: (p: ReportedPeriod) => Decimal | null, what: string, { inMoney = true, inShares = false } = {}) => {
    const window = annual.slice(-(maxYears + 1));
    const first = window.find((p) => value(p) !== null);
    const last = window.at(-1)!;
    const end = last && value(last);
    if (!first || first === last || !end) {
      gaps[key] = `${what} needs at least ${minYears} years of figures.${inShares ? splitNote : ""}`;
      return;
    }
    const years = toDecimal(daysBetween(first.periodEnd, last.periodEnd)).dividedBy(365).toDecimalPlaces(0);
    const start = value(first)!;
    if (years.lessThan(minYears)) gaps[key] = `${what} needs at least ${minYears} years of figures; ${years.toString()} available.${inShares ? splitNote : ""}`;
    // A company that changed its reporting currency (say AUD to USD) would show the exchange rate as growth.
    else if (inMoney && first.currency !== last.currency) gaps[key] = `${what} is left out: ${first.fiscalPeriod} is reported in ${first.currency} and ${last.fiscalPeriod} in ${last.currency}, so the change would include the exchange rate.`;
    // From a profit to a loss is the worst growth there is, not an unknown (D-105).
    else if (start.greaterThan(0) && !end.greaterThan(0)) {
      const e = evidence(last.periodEnd, `${first.fiscalPeriod} to ${last.fiscalPeriod}`);
      inputs[key] = { kind: "metric", value: toDecimal(-1), evidence: { ...e, source: `${e.source}: positive in ${first.fiscalPeriod} and not in ${last.fiscalPeriod}, scored at the bottom` } };
    }
    else if (!start.greaterThan(0)) gaps[key] = `${what} is not meaningful when the first year is zero or negative.`;
    else put(key, cagr(start, end, years), last.periodEnd, `${first.fiscalPeriod} to ${last.fiscalPeriod}`);
  };
  const line = (code: keyof ReportedPeriod["lines"]) => (p: ReportedPeriod) => p.lines[code] ?? null;
  const perShare = (f: (p: ReportedPeriod) => Decimal | null) => (p: ReportedPeriod) => {
    const v = f(p);
    const s = p.lines.diluted_shares;
    return v === null || !s || !s.greaterThan(0) ? null : v.dividedBy(s);
  };
  const fcf = (p: ReportedPeriod) => freeCashFlow(p.lines);
  growth("share_growth_3y", 3, 1, sinceSplit(line("diluted_shares")), "Share count growth", { inMoney: false, inShares: true });
  growth("revenue_cagr_5y", 5, 3, line("revenue"), "Revenue growth");
  growth("eps_cagr_5y", 5, 3, sinceSplit(perShare((p) => businessProfit(p.lines))), "EPS growth", { inShares: true });
  growth("fcf_ps_cagr_5y", 5, 3, sinceSplit(perShare(fcf)), "Free cash flow per share growth", { inShares: true });
  return { inputs, gaps };
}
