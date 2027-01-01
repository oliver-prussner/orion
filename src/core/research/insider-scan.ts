import { z } from "zod";
import { addDays, compareDates, Decimal, toDecimal, type PlainDate } from "@/core/finance";
import type { Form4Summary, SecFiling } from "@/core/marketdata";
import { MAX_IDEA_CARD_ANSWER } from "./idea-card";
import type { Signal } from "./signals";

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
  /** Purchases together worth at least this are kept for list_special_situations, whatever the rule above says (D-165). */
  listedFromUsd: "50000",
  /** New companies a day at most, the most buyers first: each needs about six of the free price calls a year to be marked. */
  newCompaniesPerDay: 1,
  /** A late-report notice this recent counts against the company: shares lagged for the whole year after one (D-059). */
  lateReportDays: 365,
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
  const { buyers, total, onePrice } = buyingTotals(filings, asOf);
  return buyers < INSIDER_SCAN.buyers || total.lt(toDecimal(INSIDER_SCAN.totalUsd)) || onePrice ? null : { buyers, total };
}

/** What directors and officers bought in the `days` up to `asOf`; `onePrice` when several purchases were all at the same price. */
export function buyingTotals(filings: readonly InsiderPurchaseFiling[], asOf: PlainDate): InsiderCluster & { readonly onePrice: boolean } {
  const from = addDays(asOf, -INSIDER_SCAN.days);
  const buys = filings.filter((f) => isInsiderPurchase(f.form4) && compareDates(f.filedOn, from) > 0 && compareDates(f.filedOn, asOf) <= 0);
  const prices = buys.map((b) => b.form4.bought.value.div(b.form4.bought.shares));
  return {
    buyers: new Set(buys.map((b) => b.form4.owner)).size,
    total: buys.reduce((s, b) => s.plus(b.form4.bought.value), new Decimal(0)),
    onePrice: buys.length > 1 && Decimal.max(...prices).minus(Decimal.min(...prices)).lt("0.005"),
  };
}

/** One company in the daily scan's result, for list_special_situations. */
export const InsiderBuyingRowSchema = z.object({ cik: z.string(), buyers: z.number().int(), totalUsd: z.string(), onePrice: z.boolean(), lateReport: z.boolean() });
export type InsiderBuyingRow = z.infer<typeof InsiderBuyingRowSchema>;

/** Most buyers first, then the most money. */
export function byStrength(a: InsiderCluster, b: InsiderCluster): number {
  return b.buyers - a.buyers || b.total.comparedTo(a.total);
}

/** The company's newest notice to SEC that an annual or quarterly report would be late, within the last year; null when there is none. */
export function lateReportNotice(filings: readonly SecFiling[], asOf: PlainDate): SecFiling | null {
  const from = addDays(asOf, -INSIDER_SCAN.lateReportDays);
  const notices = filings.filter((f) => /^NT (10-K|10-Q|20-F)/.test(f.form) && compareDates(f.filingDate, from) > 0 && compareDates(f.filingDate, asOf) <= 0);
  return notices.reduce<SecFiling | null>((newest, f) => (newest === null || compareDates(f.filingDate, newest.filingDate) > 0 ? f : newest), null);
}

/** The insider-buying signal with the late report beside it, so the good news is never shown without the bad. */
export function withLateReport(signal: Signal, notice: SecFiling): Signal {
  const caution = `the company told SEC on ${notice.filingDate} that a financial report would be late (${notice.form})`;
  const evidence = signal.card.evidence;
  return {
    ...signal,
    summary: `${signal.summary}. Caution: ${caution}`,
    card: {
      ...signal.card,
      ...(evidence?.status === "answered" ? { evidence: { ...evidence, text: `Caution: ${caution}, ${notice.url}. ${evidence.text}`.slice(0, MAX_IDEA_CARD_ANSWER) } } : {}),
    },
  };
}
