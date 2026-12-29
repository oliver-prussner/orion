import { quarterTrends, mergeStatements, type Decimal, type QuarterTrend, type StatementInput } from "@/core/finance";

/** Two years, so every quarter shown sits beside the same one a year earlier. */
export const QUARTERS_SHOWN = 8;

export interface QuarterRow {
  readonly id: string;
  /** The month the quarter ended: "Sep 2026". */
  readonly quarter: string;
  readonly salesGrowth: string;
  readonly margin: string;
  readonly marginChange: string;
  readonly sales: string;
  /** A fourth quarter worked out as the year less the other three. */
  readonly derived: boolean;
}

export interface QuartersView {
  readonly currency: string;
  readonly rows: readonly QuarterRow[];
  /** The newest quarter in one line, for the closed heading. */
  readonly answer: string;
  readonly anyDerived: boolean;
}

const NONE = "–";
const signed = (v: Decimal | null, unit: string) => {
  if (!v) return NONE;
  const text = v.times(100).toFixed(0);
  return `${text === "0" || text === "-0" ? "0" : v.gt(0) ? `+${text}` : text.replace("-", "−")}${unit}`;
};
const points = (v: Decimal | null) => signed(v, " pts").replace(/^([+−]1) pts$/, "$1 pt");
const share = (v: Decimal | null) => (v ? `${v.times(100).toFixed(0).replace(/^-0$/, "0").replace("-", "−")}%` : NONE);
/** Millions with separators; one decimal place under 100 million, so a small company's quarters differ. */
const millions = (v: Decimal | undefined) => {
  if (!v) return NONE;
  const m = v.div(1_000_000);
  const [whole, part] = m.toFixed(m.abs().lt(100) ? 1 : 0).split(".");
  return `${whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${part ? `.${part}` : ""}`;
};
const month = (day: string) => new Intl.DateTimeFormat("en-AU", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));

function answer(q: QuarterTrend): string {
  const growth = q.revenueGrowth?.times(100).toFixed(0);
  const sales = growth === undefined ? null : growth === "0" || growth === "-0" ? "Sales flat on a year earlier" : `Sales ${growth.startsWith("-") ? "down" : "up"} ${growth.replace("-", "")}% on a year earlier`;
  const c = q.marginChange?.times(100).toFixed(0);
  const margin = c === undefined ? null : c === "0" || c === "-0" ? "margin steady" : c.startsWith("-") ? "margin thinner" : "margin wider";
  return `${month(q.periodEnd)}: ${[sales, margin].filter(Boolean).join(", ") || "no year-earlier quarter to compare yet"}`;
}

/** The newest quarters, latest first, ready to show; null when none are stored. */
export function quartersView(statements: readonly StatementInput[]): QuartersView | null {
  const trends = quarterTrends(mergeStatements(statements)).filter((q) => q.lines.revenue);
  const latest = trends.at(-1);
  if (!latest) return null;
  const shown = trends.filter((q) => q.currency === latest.currency).slice(-QUARTERS_SHOWN).reverse();
  return {
    currency: latest.currency,
    answer: answer(latest),
    anyDerived: shown.some((q) => q.derived),
    rows: shown.map((q) => ({
      id: q.periodEnd,
      quarter: month(q.periodEnd),
      salesGrowth: signed(q.revenueGrowth, "%"),
      margin: share(q.operatingMargin),
      marginChange: points(q.marginChange),
      sales: millions(q.lines.revenue),
      derived: q.derived,
    })),
  };
}
