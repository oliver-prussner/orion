import { toDecimal, type Decimal } from "@/core/finance";
import type { LatestQuarter } from "@/core/research/latest-quarter";
import type { PriceCheck } from "@/core/research/price-check";

export interface FoundFigure {
  readonly label: string;
  readonly value: string;
  /** A second line, for what the figure means. */
  readonly note?: string;
}

// Spaces that never break keep "profit +87%" on one line when a narrow phone wraps the pair.
const signed = (v: Decimal, unit: string) => {
  const p = v.times(100).toDecimalPlaces(0);
  return p.isZero() ? `0${unit}` : `${p.isNegative() ? "−" : "+"}${p.abs().toString()}${unit}`;
};

/**
 * What a company Orion found costs and how its sales are going, as figures to
 * scan instead of sentences to read. The full sentences stay one press away.
 * A figure that is not known is left out, never shown as zero.
 */
export function foundFigures(check: PriceCheck | undefined, latest: LatestQuarter | undefined): FoundFigure[] {
  const out: FoundFigure[] = [];
  if (check && !("missing" in check)) {
    if (check.pe) out.push({ label: `Price to ${check.fiscalPeriod} profit`, value: `${check.pe.toFixed(check.pe.lt(10) ? 1 : 0)} times` });
    else if (check.lossMaking) out.push({ label: `${check.fiscalPeriod} profit`, value: "Made a loss" });
    if (check.cashYield) out.push(check.cashYield.isNegative() ? { label: "Spare cash", value: "Spent more than it made" } : { label: "Spare cash", value: `${check.cashYield.times(100).toFixed(1)}% of price` });
  }
  const four = latest?.lastFour;
  if (four?.revenueChange || four?.operatingChange) {
    const loss = four.operatingChange && four.lines.operating_income?.isNegative();
    const profit = loss ? "now making a loss" : four.operatingChange ? `profit\u00a0${signed(four.operatingChange, "%")}` : null;
    const parts = [four.revenueChange && `sales\u00a0${signed(four.revenueChange, "%")}`, profit].filter(Boolean).join(", ");
    out.push({ label: `Last four quarters`, value: capital(parts), note: `against ${four.year.fiscalPeriod}` });
  }
  const quarter = latest?.quarter;
  if (quarter?.revenueGrowth) {
    const margin = quarter.marginChange && quarter.marginChange.abs().gte(toDecimal("0.005")) ? `, margin\u00a0${signed(quarter.marginChange, "\u00a0pts")}` : "";
    out.push({ label: "Newest quarter", value: `Sales\u00a0${signed(quarter.revenueGrowth, "%")}${margin}`, note: latest!.turned === "down" ? "slowing down" : latest!.turned === "up" ? "speeding up" : "on a year earlier" });
  }
  return out;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
