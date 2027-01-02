import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { journalRepository, type DecisionRow } from "@/core/db/repositories/journal";
import { researchRepository } from "@/core/db/repositories/research";
import { thesisChecksRepository } from "@/core/db/repositories/thesis-checks";
import { thesisDraftsRepository } from "@/core/db/repositories/thesis-drafts";
import type * as schema from "@/core/db/schema";
import { addDays, addMonths, isAfter, isBefore, plainDate, type Decimal, type PlainDate } from "@/core/finance";
import { accountPerformanceReport, belowRequiredText, expectedReturnsNow, loadPortfolioRules, marketBenchmarks, portfolioSnapshot, routeText, ruleText, tradeResults, type JudgedTrade, type PerformanceReport } from "@/core/portfolio";
import { loadStaleResearch } from "@/core/research/staleness-load";
import { brokenSummary, currentThesisStates } from "@/core/theses/current";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** A reason counts for a trade when it was written from this many days before it... */
export const REASON_DAYS_BEFORE = 30;
/** ...to this many days after it. */
export const REASON_DAYS_AFTER = 14;

export interface ReviewTrade {
  readonly code: string;
  readonly side: "buy" | "sell";
  readonly date: PlainDate;
  /** The recorded decision's reasons, or null when none was recorded around the trade. */
  readonly reason: string | null;
  /** What the shares and the ASX 200 fund have returned since, or why that can't be said (D-195). */
  readonly since: ReturnType<typeof sinceView> | null;
}

/** One judged trade as the review shows it; returns are fractions, `helpedBy` is in the account's currency. */
function sinceView({ result: r }: JudgedTrade) {
  return r.status === "measured"
    ? { to: r.to, shares: text(r.shares)!, index: text(r.index)!, helpedBy: text(r.ahead, 2)!, dividendsIncluded: r.withDividends }
    : { notMeasured: r.why };
}

/** The recorded decision that explains a trade: same company and side, written around the trade; the nearest one. */
export function reasonForTrade(
  trade: { readonly securityId: string; readonly side: "buy" | "sell"; readonly date: PlainDate },
  decisions: readonly Pick<DecisionRow, "securityId" | "action" | "decidedOn" | "reasons">[],
): string | null {
  const from = addDays(trade.date, -REASON_DAYS_BEFORE);
  const to = addDays(trade.date, REASON_DAYS_AFTER);
  const distance = (d: string) => Math.abs(Date.parse(d) - Date.parse(trade.date));
  const near = decisions
    .filter((d) => d.securityId === trade.securityId && d.action === trade.side && !isBefore(plainDate(d.decidedOn), from) && !isAfter(plainDate(d.decidedOn), to))
    .sort((a, b) => distance(a.decidedOn) - distance(b.decidedOn));
  return near[0]?.reasons ?? null;
}

const text = (d: Decimal | null | undefined, places = 4) => (d ? d.toFixed(places) : null);

/**
 * One account's result over the period, in its base currency. Returns are
 * fractions. The comparison uses the money-in-and-out-adjusted return, the
 * same basis as Portfolio's attribution table, against the index's price return.
 */
function performanceView(report: PerformanceReport, codeOf: (id: string) => string) {
  const p = report.performance;
  if (p.status === "no_holdings") return { measured: false as const, why: "Nothing was held in this period." };
  if (p.status === "missing_prices") {
    return { measured: false as const, why: `No stored price on ${p.firstMissingOn} for ${p.securityIds.map(codeOf).join(", ")}, so the period cannot be measured.` };
  }
  const a = report.attribution;
  return {
    measured: true as const,
    from: p.result.from,
    to: p.result.to,
    gain: text(p.result.gain, 2)!,
    timeWeightedReturn: text(p.result.timeWeighted)!,
    leftOut: p.result.excluded.map((e) => ({ security: codeOf(e.securityId), why: e.detail })),
    split: a && { price: text(a.price, 2), currency: text(a.currency, 2), dividends: text(a.dividends, 2), brokerage: text(a.fees, 2), return: text(a.return) },
    splitMissing: report.attributionNote,
    against: (a?.benchmarks ?? []).map((b) => ({ index: b.label, indexReturn: text(b.benchmarkReturn), indexDividendsIncluded: b.withDividends, sameMoneyGain: text(b.sameMoneyGain, 2), difference: text(b.excess), note: b.note })),
    /** Best first. */
    holdings: [...(a?.holdings ?? [])]
      .sort((x, y) => y.gain.comparedTo(x.gain))
      .map((h) => ({ security: codeOf(h.securityId), gain: text(h.gain, 2), partOfReturn: text(h.contribution), ownReturn: text(h.ownReturn) })),
  };
}

/** Trades with no written reason: one line each for up to three, one line for all of them beyond that, so old trades do not bury the rest. */
export function withoutReasons(trades: readonly Omit<ReviewTrade, "since">[]): string[] {
  const days = [...new Map(trades.filter((t) => t.reason === null).map((t) => [`${t.code}|${t.side}|${t.date}`, t])).values()];
  if (days.length <= 3) return days.map((t) => `${t.code}: no reason recorded for the ${t.side} on ${t.date}.`);
  const counts = new Map<string, number>();
  for (const t of days) counts.set(t.code, (counts.get(t.code) ?? 0) + 1);
  const newest = days[0]!;
  return [`No reason recorded for ${days.length} trades: ${[...counts].map(([code, n]) => `${code} ${n}`).join(", ")}. The newest is the ${newest.side} of ${newest.code} on ${newest.date}.`];
}

/**
 * The periodic portfolio review (issue #116, PRODUCT_SPEC automations): how the
 * portfolio did against the index, the trades made and whether a reason was
 * recorded, ollie's own limits, and the state of each holding's thesis and
 * research. `toDecide` is the plain list of what needs ollie. Read only; every
 * figure is worked out here, so the Claude session that writes the review only
 * restates them.
 */
export async function loadPortfolioReview(db: Database, userId: string, today: PlainDate, months: number) {
  const from = addDays(addMonths(today, -months), 1);
  const snapshot = await portfolioSnapshot(db, userId, today);
  const codeOf = (id: string) => snapshot.securities.get(id)?.ticker ?? id;
  const healthy = snapshot.accounts.filter((a) => !a.problem);
  const heldIds = [...new Set(healthy.flatMap((a) => (a.valuation?.holdings ?? []).map((h) => h.securityId)))];
  const journal = journalRepository(db, userId);
  const extraBenchmarks = await marketBenchmarks(db);

  const [reports, decisions, rules, theses, expected, stale, research, thesisDrafts] = await Promise.all([
    Promise.all(
      healthy.map((a) => accountPerformanceReport(db, userId, a.account.id, today, { from, extraBenchmarks })),
    ),
    journal.allDecisions(),
    loadPortfolioRules(db, userId, today, snapshot),
    currentThesisStates({ journal, checks: thesisChecksRepository(db, userId) }, heldIds),
    expectedReturnsNow(db, userId, heldIds, today),
    loadStaleResearch(db, userId, today),
    researchRepository(db, userId).statusBySecurity(heldIds, today),
    thesisDraftsRepository(db, userId).pending(),
  ]);

  const market = extraBenchmarks[0];
  const judged = market ? await Promise.all(healthy.map((a) => tradeResults(db, a.account, a.events, today, market))) : [];

  const trades: ReviewTrade[] = healthy
    .flatMap((a, i) => a.events.map((e) => ({ e, results: judged[i] ?? [] })))
    .flatMap(({ e, results }) => ((e.type === "buy" || e.type === "sell") && !isBefore(e.date, from) && !isAfter(e.date, today) ? [{ securityId: e.securityId, side: e.type, date: e.date, result: results.find((r) => r.securityId === e.securityId && r.side === e.type && r.date === e.date) }] : []))
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((t) => ({ code: codeOf(t.securityId), side: t.side, date: t.date, reason: reasonForTrade(t, decisions), since: t.result ? sinceView(t.result) : null }));

  const staleById = new Map(stale.map((s) => [s.securityId, s]));
  const drafted = new Set(thesisDrafts.map((d) => d.securityId));
  const holdings = heldIds
    .map((id) => {
      const thesis = theses.get(id);
      const e = expected.get(id);
      const isFund = snapshot.securities.get(id)?.type !== "stock";
      return {
        security: codeOf(id),
        name: snapshot.securities.get(id)?.name ?? null,
        isFund,
        /** "none" for a company nobody has read for ollie yet (D-185); a fund needs none. */
        research: isFund ? null : research.get(id)!.status,
        thesis: thesis ? { health: thesis.state.health, broken: brokenSummary(thesis.state) } : null,
        /** Claude has proposed reasons that wait for ollie's yes. */
        thesisDraftWaiting: drafted.has(id),
        expectedYearlyReturn: text(e?.expectedReturn),
        fallToBearValue: text(e?.downside),
        valuedOn: e?.valuedOn ?? null,
        outOfDate: staleById.get(id)?.reason ?? null,
      };
    })
    .sort((a, b) => a.security.localeCompare(b.security));

  const limits =
    rules.status === "checked"
      ? { checked: true as const, suggestedPolicy: rules.suggested, rules: rules.rules.map((r) => ({ level: r.level, text: ruleText(r) })), waysBack: rules.routes.map((r) => ({ over: r.label, ...routeText(r, rules.currency) })), unpriced: rules.unpriced }
      : { checked: false as const, why: rules.status === "no-accounts" ? "No account can be checked." : `Accounts in ${rules.currencies.join(" and ")} are not added together.` };

  const toDecide = [
    ...snapshot.accounts.filter((a) => a.problem).map((a) => `${a.account.name}: a transaction needs fixing before this account can be reviewed (${a.problem!.message})`),
    ...holdings.flatMap((h) => (h.thesis?.broken ?? []).map((b) => `${h.security}: one of your reasons no longer holds. ${b}`)),
    ...(limits.checked ? limits.rules.filter((r) => r.level === "over").map((r) => r.text) : []),
    ...(rules.status === "checked" ? rules.belowRequired.map((b) => `${b.label}: ${belowRequiredText(b, rules.suggested)}`) : []),
    ...holdings.filter((h) => !h.isFund && !h.thesis).map((h) => `${h.security}: held with no written reasons, so nothing says when to sell.${h.thesisDraftWaiting ? " Claude has drafted some: accept or change them under Waiting for you." : ""}`),
    ...holdings.filter((h) => h.research === "none").map((h) => `${h.security}: Orion has no research on it, so it has no value or score to judge the holding by.`),
    // One order often fills as several trades on a day; one written reason covers them all.
    ...withoutReasons(trades),
    ...holdings.flatMap((h) => (h.outOfDate ? [`${h.security}: ${h.outOfDate}`] : [])),
  ];

  return {
    from,
    to: today,
    months,
    accounts: healthy.map((a, i) => ({ name: a.account.name, currency: a.account.baseCurrency, result: performanceView(reports[i]!, codeOf) })),
    trades,
    limits,
    holdings,
    toDecide,
  };
}
