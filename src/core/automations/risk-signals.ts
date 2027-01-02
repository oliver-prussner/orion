import type { NewAlert } from "@/core/db/repositories/automations";
import { addDays, compareDates, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import type { NewPick } from "@/core/research/picks";
import { SIGNAL_EFFECTS } from "@/core/research/signal-effects";
import { readableSignal } from "@/core/research/signal-text";
import { directorSellingSignal, SIGNAL_LABELS, type DirectorSale, type SignalKind } from "@/core/research/signals";
import type { EventCategory, EventKind } from "@/core/events/triage";
import { FILING_FLAG_LABELS, TIMING_LABELS, type FlaggedFiling } from "./filing-flags";

/**
 * Risk signals before the price moves (issue #251, review I7): research due
 * for review, research claims resting on sources over a year old, a position over the policy's single-company limit after a price
 * move, a short position rising, and results coming up. Pure: the run
 * loads the inputs. A broken thesis indicator is the `thesis_broken` kind.
 * Insider selling reads the totals the SEC filings job stores from each Form 4.
 */
export type RiskSignal = "review_due" | "claims_aged" | "policy_breach" | "shorts_rising" | "insider_selling" | "results_soon" | "filing_red_flag" | "quiet_release" | "linked_news" | "warning_signal" | "new_pick" | "share_count" | "big_news" | "cash_low";

export const RISK_SIGNAL_LABELS: Record<RiskSignal, string> = {
  review_due: "Research review due",
  claims_aged: "Research evidence aged",
  policy_breach: "Over the policy limit",
  shorts_rising: "Short position rising",
  insider_selling: "Insider selling",
  results_soon: "Results coming up",
  filing_red_flag: "Filing red flag",
  quiet_release: "News released at a quiet time",
  linked_news: "News at a linked company",
  warning_signal: "Warning from Orion's daily scan",
  new_pick: "Became one of Orion's picks",
  share_count: "Share count moved",
  big_news: "Big news",
  cash_low: "Cash running low",
};

export const RESULTS_SOON_DAYS = 7;
/** When only the last day allowed is known, the report can come weeks before it, so it is told of earlier. */
export const RESULTS_DEADLINE_DAYS = 21;
/** A sourced claim whose source is older than this many days counts as aged (a year of results and announcements has passed). */
export const CLAIMS_MAX_AGE_DAYS = 365;
export const SHORTS_LOOKBACK_DAYS = 7;
/** Big news Orion only received this week still counts when it is at most this old; a newly followed company's history does not. */
export const BIG_NEWS_CATCH_UP_DAYS = 14;
/** ASIC's file is four trading days late, more over holidays, so its share counts are looked at for longer. */
export const SHARE_COUNT_LOOKBACK_DAYS = 16;
/** On-market insider sales (not under a 10b5-1 plan) in the lookback that together reach this many US dollars raise a signal. */
export const INSIDER_SELLING_USD = "1000000";

/** Warnings of the daily signal scan that reach ollie as an alert (D-111). The others already have an alert of their own above. */
export const ALERTED_WARNINGS: ReadonlySet<SignalKind> = new Set(["quarter_turned_down", "results_reaction", "wording_changed", "cautious_tone", "trial_stopped", "serious_recall", "mining_lease_ended"]);

export interface RiskSignalInputs {
  today: PlainDate;
  tickers: ReadonlyMap<string, string>;
  /** Published research versions with a review date. */
  reviews: readonly { securityId: string; versionId: string; versionNumber: number; reviewDueOn: PlainDate }[];
  /** Latest published research with sourced claims older than CLAIMS_MAX_AGE_DAYS. */
  agedClaims: readonly { securityId: string; versionId: string; versionNumber: number; sourcedClaims: number; agedClaims: number; oldestSourceOn: PlainDate }[];
  /** Policy single-company limit and position weights, when there is a policy and a priced portfolio. */
  concentration: { limitPercent: Decimal; policyVersion: number; weights: ReadonlyMap<string, Decimal> } | null;
  /** Short position events of the last SHORTS_LOOKBACK_DAYS. */
  shorts: readonly { eventId: string; securityId: string; occurredOn: PlainDate; percent: string; changePoints: string | null; material: boolean; source: string; url: string | null }[];
  /** Share count events of the last SHARE_COUNT_LOOKBACK_DAYS (D-183). */
  shareCounts?: readonly { eventId: string; securityId: string; title: string; occurredOn: PlainDate; up: boolean; split: boolean; material: boolean; source: string; url: string | null }[];
  /** Insider trade events of the last SHORTS_LOOKBACK_DAYS that sold shares (US dollars). */
  insiderSales: readonly { eventId: string; securityId: string; occurredOn: PlainDate; owner: string; soldValue: string; underPlan: boolean; url: string | null }[];
  /** Directors of ASX companies selling on market in the last SIGNAL_THRESHOLDS.directorClusterDays (Appendix 3Y notices Orion has read). */
  directorSales?: readonly (DirectorSale & { eventId: string; securityId: string; url: string | null })[];
  /** Events of the last SHORTS_LOOKBACK_DAYS with a filing red flag or a quiet release time (see flaggedFilings). */
  filings?: readonly FlaggedFiling[];
  /**
   * Material events of the last SHORTS_LOOKBACK_DAYS at companies linked to a
   * followed one (a supplier, customer, competitor or a shared theme), from the
   * user's own relationships. Events that already name the followed company are left out.
   */
  linked?: readonly LinkedEvent[];
  /** Warnings the daily scan recorded in the last SHORTS_LOOKBACK_DAYS for companies the user owns or watches. */
  warnings?: readonly { readonly signalId: string; readonly securityId: string; readonly kind: SignalKind; readonly summary: string }[];
  /** Companies the daily scoring has just turned into one of Orion's picks. The one good-news signal here: like the rest, it is worth knowing before the price moves on. */
  newPicks?: readonly NewPick[];
  /** Material announcements and filings of the last SHORTS_LOOKBACK_DAYS at companies the user owns or watches (D-189). Ones with a red flag have that alert instead. */
  bigNews?: readonly BigNews[];
  /** Quarterly cash reports Orion has read at companies with under LOW_CASH_QUARTERS of cash left (D-191). */
  lowCash?: readonly { readonly eventId: string; readonly securityId: string; readonly title: string; readonly quarterEnded: string; readonly occurredOn: PlainDate; readonly material: boolean; readonly source: string; readonly url: string | null }[];
  /** Reporting dates in the calendar from today: typed in, announced or expected. */
  results: readonly {
    catalystId: string;
    securityId: string;
    eventDate: PlainDate;
    confirmed: boolean;
    source: string;
    /** "quarterly report" when it is one; left out for results. */
    what?: string;
    /** The date is only the last day the rules allow. */
    atDeadline?: boolean;
    /** Worked out by Orion: the date can move, and is told once all the same. */
    expected?: boolean;
    /** What the report tests in the user's own reasons. */
    watch?: readonly string[];
  }[];
}

export interface BigNews {
  readonly eventId: string;
  readonly securityId: string;
  readonly kind: EventKind;
  readonly category: EventCategory;
  readonly title: string;
  readonly occurredOn: PlainDate;
  readonly source: string;
  readonly url: string | null;
}

export interface LinkedEvent {
  readonly eventId: string;
  /** The company the user follows. */
  readonly securityId: string;
  /** The linked company the news is about. */
  readonly relatedLabel: string;
  /** How the followed company is linked, from relatedSecurities: "supplies", "competes with", "linked through Lithium". */
  readonly via: string;
  readonly title: string;
  readonly occurredOn: PlainDate;
  readonly source: string;
  readonly url: string | null;
}

/** "WA1 supplies XYZ" or "WA1 and XYZ are linked through Lithium". */
export function linkPhrase(followed: string, via: string, related: string): string {
  return via.startsWith("linked through ") ? `${followed} and ${related} are ${via}` : `${followed} ${via} ${related}`;
}

const FLAG_ADVICE: Record<FlaggedFiling["flag"] & string, string> = {
  class_action: "A class action claims the company wronged its shareholders, customers or staff; anyone can file one and it takes years. Read what is claimed, how large it could be and whether insurance covers it.",
  insider_sale: "Insiders sell for many reasons (tax, spreading their money). Read how much they sold, how much they keep, and whether they promise not to sell more for a while.",
  auditor_change: "Auditors change for ordinary reasons (rotation, cost), but a resignation or a disagreement can point to problems in the accounts; read why.",
  late_report: "A report that will be late can mean accounting problems or a funding issue; check the reason given and the new date.",
  restatement: "Past financial statements can no longer be relied on; figures in research and valuations may need correcting.",
};

/** What to read for in each kind of big news. */
const NEWS_ADVICE: Partial<Record<EventCategory, string>> = {
  takeover: "An offer can set a price for the shares, and a purchase by the company changes what you own. Read who is buying what, for how much and how it is paid for.",
  capital: "Selling new shares makes each existing one a smaller part of the company; buying them back does the opposite. Read how many, at what price and why.",
  guidance: "Read what the company now expects and how far that is from before, then check your valuation against it.",
  results: "Compare them with what you expected before you look at the share price.",
};

type SignalAlert = Omit<NewAlert, "dedupeKey"> & { signal: RiskSignal; key: string };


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

  for (const c of input.agedClaims) {
    if (c.agedClaims <= 0 || c.sourcedClaims <= 0) continue;
    // Notable once at least a quarter of the sourced claims have aged; one alert per version and level.
    const notable = c.agedClaims * 4 >= c.sourcedClaims;
    out.push({
      signal: "claims_aged",
      key: `claims:${c.versionId}:${notable ? "notable" : "info"}`,
      securityId: c.securityId,
      materiality: notable ? "notable" : "info",
      title: `${t(c.securityId)}: ${c.agedClaims} of ${c.sourcedClaims} research claims rest on sources over a year old`,
      reason: `Research v${c.versionNumber} cites sources from as early as ${c.oldestSourceOn}; ${c.agedClaims} of its ${c.sourcedClaims} sourced claims rest on sources more than ${CLAIMS_MAX_AGE_DAYS} days old on ${input.today}. Check them against the latest reports before relying on the research.`,
      figures: { signal: "claims_aged", versionId: c.versionId, agedClaims: c.agedClaims, sourcedClaims: c.sourcedClaims, oldestSourceOn: c.oldestSourceOn },
      evidence: [{ source: `Research version ${c.versionNumber}` }],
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
        title: `${t(securityId)}: over your ${limitPercent.toFixed()}% single-company limit`,
        reason: `${t(securityId)} is ${weight.toFixed(1)}% of the priced portfolio on ${input.today}, above the ${limitPercent.toFixed()}% limit in policy version ${policyVersion}. Review whether to trim or to change the limit.`,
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

  for (const s of input.shareCounts ?? []) {
    const advice = s.split
      ? "A split or consolidation changes the number of shares, not the value of the company. Check that prices and values a share are on the new basis."
      : s.up
        ? "Each share is now a smaller part of the company. Read why the shares were issued and at what price, and use the new count in any value a share."
        : "Each remaining share is now a larger part of the company. Check what was paid for the cancelled shares, and whether it came from spare cash or from loans.";
    out.push({
      signal: "share_count",
      key: `shares:${s.eventId}`,
      securityId: s.securityId,
      materiality: s.material ? "material" : "notable",
      title: `${t(s.securityId)}: ${s.title.charAt(0).toLowerCase()}${s.title.slice(1)}`.slice(0, 200),
      reason: `${advice} Counted on ${s.occurredOn}. Source: ${s.source}.`,
      figures: { signal: "share_count", eventId: s.eventId },
      evidence: [{ source: s.source, url: s.url }],
    });
  }

  const sellingBySecurity = new Map<string, RiskSignalInputs["insiderSales"][number][]>();
  for (const sale of input.insiderSales) {
    if (sale.underPlan) continue;
    sellingBySecurity.set(sale.securityId, [...(sellingBySecurity.get(sale.securityId) ?? []), sale]);
  }
  for (const [securityId, sales] of sellingBySecurity) {
    const total = sales.reduce((sum, x) => sum.plus(toDecimal(x.soldValue)), toDecimal(0));
    if (total.lessThan(INSIDER_SELLING_USD)) continue;
    const sellers = [...new Set(sales.map((x) => x.owner))];
    const latest = sales.reduce((a, b) => (compareDates(b.occurredOn, a.occurredOn) > 0 ? b : a));
    out.push({
      signal: "insider_selling",
      key: `insider:${securityId}:${[...sales.map((x) => x.eventId)].sort().join(",")}`,
      securityId,
      materiality: sellers.length > 1 ? "material" : "notable",
      title: `${t(securityId)}: insiders sold about US$${total.toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, ",")} on market`,
      reason: `${sellers.join(", ")} sold shares on market in the ${SHORTS_LOOKBACK_DAYS} days to ${input.today}, not under a 10b5-1 plan set up in advance. Insiders sell for many reasons; check whether it fits a known need (tax, diversification) before reading it as a view on the price. Source: SEC Form 4.`,
      figures: { signal: "insider_selling", soldValueUsd: total.toFixed(2), sellers: sellers.length, eventIds: sales.map((x) => x.eventId) },
      evidence: [{ source: "SEC EDGAR Form 4", url: latest.url }],
    });
  }

  for (const l of input.linked ?? []) {
    const link = linkPhrase(t(l.securityId), l.via, l.relatedLabel);
    out.push({
      signal: "linked_news",
      key: `linked:${l.eventId}:${l.securityId}`,
      securityId: l.securityId,
      materiality: "notable",
      title: `${t(l.securityId)}: material news at ${l.relatedLabel}`,
      reason: `${l.relatedLabel}: ${l.title}. Announced ${l.occurredOn}. Your links say ${link}, so this can matter for ${t(l.securityId)} too, before its own news shows it. Check whether it touches your reasons for owning it. Source: ${l.source}.`,
      figures: { signal: "linked_news", eventId: l.eventId, related: l.relatedLabel, via: l.via },
      evidence: [{ source: l.source, url: l.url }],
    });
  }

  // The same rule as the director_selling signal, at most one alert a month per company.
  const directorSales = new Map<string, NonNullable<RiskSignalInputs["directorSales"]>[number][]>();
  for (const sale of input.directorSales ?? []) directorSales.set(sale.securityId, [...(directorSales.get(sale.securityId) ?? []), sale]);
  for (const [securityId, sales] of directorSales) {
    const signal = directorSellingSignal(sales, input.today);
    if (!signal) continue;
    const latest = sales.reduce((a, b) => (compareDates(b.disclosedOn, a.disclosedOn) > 0 ? b : a));
    const sellers = [...new Set(sales.map((x) => x.director))];
    out.push({
      signal: "insider_selling",
      key: `director-selling:${securityId}:${signal.firstAvailableOn.slice(0, 7)}`,
      securityId,
      materiality: sellers.length > 1 ? "material" : "notable",
      title: `${t(securityId)}: ${readableSignal(signal.summary).charAt(0).toLowerCase()}${readableSignal(signal.summary).slice(1)}`,
      reason: `${sellers.join(", ")} sold shares on market. Directors sell for many reasons (tax, spreading their money); check in the notice how many shares they still hold. Source: Appendix 3Y notices.`,
      figures: { signal: "insider_selling", sellers: sellers.length, eventIds: sales.map((x) => x.eventId) },
      evidence: [{ source: "ASX Appendix 3Y notice", url: latest.url }],
    });
  }

  for (const f of input.filings ?? []) {
    for (const securityId of f.securityIds) {
      const source = f.source === "sec-edgar" ? "SEC EDGAR" : "ASX announcement";
      if (f.flag) {
        // The company's own word and the directors' notices tell one story: one alert a month.
        const key = f.flag === "insider_sale" ? `director-selling:${securityId}:${f.occurredOn.slice(0, 7)}` : `filing:${f.eventId}:${securityId}`;
        if (out.some((x) => x.key === key)) continue;
        out.push({
          signal: "filing_red_flag",
          key,
          securityId,
          materiality: "material",
          title: `${t(securityId)}: ${f.arrivedOn ? "report came late" : FILING_FLAG_LABELS[f.flag]}`,
          reason: `${f.title}. Announced ${f.occurredOn}${f.timing ? `, ${TIMING_LABELS[f.timing]}` : ""}. ${f.arrivedOn ? `The report itself was filed on ${f.arrivedOn}. Read why it was late, and what it says about the company's controls.` : FLAG_ADVICE[f.flag]} Source: ${source}.`,
          figures: { signal: "filing_red_flag", flag: f.flag, timing: f.timing, eventId: f.eventId },
          evidence: [{ source, url: f.url }],
        });
      } else if (f.timing) {
        out.push({
          signal: "quiet_release",
          key: `quiet:${f.eventId}:${securityId}`,
          securityId,
          materiality: "notable",
          title: `${t(securityId)}: news released ${TIMING_LABELS[f.timing]}`,
          reason: `${f.title}. Announced ${f.occurredOn}, ${TIMING_LABELS[f.timing]}, when fewest people are watching. Companies sometimes time bad news this way; read it before the next session. Source: ${source}.`,
          figures: { signal: "quiet_release", timing: f.timing, eventId: f.eventId },
          evidence: [{ source, url: f.url }],
        });
      }
    }
  }

  for (const n of input.bigNews ?? []) {
    out.push({
      signal: "big_news",
      key: `news:${n.eventId}:${n.securityId}`,
      securityId: n.securityId,
      materiality: "material",
      title: `${t(n.securityId)}: ${n.title}`.slice(0, 200),
      reason: `Announced ${n.occurredOn}. ${NEWS_ADVICE[n.category] ?? "It is marked as important. Read it to see whether it changes why you follow the company."} Source: ${n.source}.`,
      figures: { signal: "big_news", eventId: n.eventId, kind: n.kind, category: n.category, occurredOn: n.occurredOn },
      evidence: [{ source: n.source, url: n.url }],
    });
  }

  for (const c of input.lowCash ?? []) {
    out.push({
      signal: "cash_low",
      key: `cash:${c.eventId}`,
      securityId: c.securityId,
      materiality: c.material ? "material" : "notable",
      title: `${t(c.securityId)}: ${c.title.charAt(0).toLowerCase()}${c.title.slice(1)}`.slice(0, 200),
      reason: `From its report for the quarter ended ${c.quarterEnded}, released ${c.occurredOn}. A company that runs low usually sells new shares, often below the market price, which leaves each holder with a smaller part. Read what it says about its next funding. Source: ${c.source}.`,
      figures: { signal: "cash_low", eventId: c.eventId },
      evidence: [{ source: c.source, url: c.url }],
    });
  }

  for (const w of input.warnings ?? []) {
    if (!ALERTED_WARNINGS.has(w.kind)) continue;
    const name = SIGNAL_LABELS[w.kind];
    out.push({
      signal: "warning_signal",
      key: `warning:${w.signalId}`,
      securityId: w.securityId,
      materiality: "notable",
      title: `${t(w.securityId)}: ${name.charAt(0).toLowerCase()}${name.slice(1)}`,
      reason: `${w.summary} Why it may not matter: ${SIGNAL_EFFECTS[w.kind].caution}`,
      figures: { signal: "warning_signal", kind: w.kind, signalId: w.signalId },
      evidence: [{ source: "Orion's daily signal scan" }],
    });
  }

  for (const p of input.newPicks ?? []) {
    out.push({
      signal: "new_pick",
      key: `pick:${p.securityId}:${p.since}`,
      securityId: p.securityId,
      materiality: "material",
      title: `${t(p.securityId)}: now one of Orion's picks`,
      reason: `Its opportunity score is ${p.score} out of 100${p.price ? ` at a price of ${p.price}` : ""}, good enough for Orion's picks since ${p.since}. Orion worked this out again from the latest price, valuation and quality score. Read the case against it and check why the price moved before you decide.`,
      figures: { signal: "new_pick", since: p.since, score: p.score },
      evidence: [{ source: "Orion's daily opportunity score" }],
    });
  }

  for (const r of input.results) {
    if (compareDates(r.eventDate, input.today) < 0 || compareDates(r.eventDate, addDays(input.today, r.atDeadline ? RESULTS_DEADLINE_DAYS : RESULTS_SOON_DAYS)) > 0) continue;
    const what = r.what ?? "results";
    const when = r.confirmed ? `on ${r.eventDate}` : r.atDeadline ? `due by ${r.eventDate}` : `expected around ${r.eventDate}`;
    const sentence = `${what.charAt(0).toUpperCase()}${what.slice(1)} ${r.confirmed ? `confirmed for ${r.eventDate}` : when}.`;
    out.push({
      signal: "results_soon",
      key: r.expected ? `results:${r.catalystId}` : `results:${r.catalystId}:${r.eventDate}`,
      securityId: r.securityId,
      materiality: "notable",
      title: `${t(r.securityId)}: ${what} ${when}`,
      reason: `${sentence}${r.atDeadline ? " Most companies report earlier." : ""} Write down what you expect before that day.${r.watch && r.watch.length > 0 ? ` Your reasons to check: ${r.watch.join("; ")}.` : ""} Source: ${r.source.replace(/\.$/, "")}.`.slice(0, 2000),
      figures: { signal: "results_soon", catalystId: r.catalystId, eventDate: r.eventDate },
      evidence: [{ source: r.source }],
    });
  }
  return out;
}
