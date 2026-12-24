import { addDays, compareDates, Decimal, toDecimal, type PlainDate } from "@/core/finance";
import type { Form4Summary } from "@/core/marketdata";

/**
 * Which US companies' insiders are buying together, across the whole market
 * (D-057): the companies nobody follows yet. Stricter than the rule for
 * followed companies (signals.ts), because a handful of insiders buy somewhere
 * every day and only the unusual ones are worth ollie's time. Measured over 21
 * to 23 December 2026 ("Provider evaluation" workflow, part `insider-scan`): 26
 * to 36 listed companies a day had an insider buying, and 2 to 5 met this rule.
 */
export const INSIDER_SCAN = {
  /** Different directors or officers buying on market within `days`. */
  buyers: 3,
  days: 30,
  /** Together, in US dollars. */
  totalUsd: "200000",
  /** New companies a day at most, the most buyers first: each needs about six of the free price calls a year to be marked. */
  newCompaniesPerDay: 1,
} as const;

export interface InsiderPurchaseFiling {
  readonly accessionNumber: string;
  readonly filedOn: PlainDate;
  readonly form4: Form4Summary;
}

/** A director or officer paid money for shares on market. */
export function isInsiderPurchase(f: Form4Summary): boolean {
  return (f.roles.includes("director") || f.roles.includes("officer")) && f.bought.value.gt(0) && f.bought.shares.gt(0);
}

export interface InsiderCluster {
  readonly buyers: number;
  readonly total: Decimal;
}

/**
 * The cluster of insider purchases in the `days` up to `asOf`, or null when the
 * rule isn't met. Purchases that were all made at one price are left out: that
 * is what a share offering to insiders looks like, not buying on the market.
 */
export function insiderCluster(filings: readonly InsiderPurchaseFiling[], asOf: PlainDate): InsiderCluster | null {
  const from = addDays(asOf, -INSIDER_SCAN.days);
  const buys = filings.filter((f) => isInsiderPurchase(f.form4) && compareDates(f.filedOn, from) > 0 && compareDates(f.filedOn, asOf) <= 0);
  const buyers = new Set(buys.map((b) => b.form4.owner)).size;
  const total = buys.reduce((s, b) => s.plus(b.form4.bought.value), new Decimal(0));
  if (buyers < INSIDER_SCAN.buyers || total.lt(toDecimal(INSIDER_SCAN.totalUsd))) return null;
  const prices = buys.map((b) => b.form4.bought.value.div(b.form4.bought.shares));
  if (Decimal.max(...prices).minus(Decimal.min(...prices)).lt("0.005")) return null;
  return { buyers, total };
}

/** Most buyers first, then the most money. */
export function byStrength(a: InsiderCluster, b: InsiderCluster): number {
  return b.buyers - a.buyers || b.total.comparedTo(a.total);
}
