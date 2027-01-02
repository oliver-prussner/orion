import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { investmentPolicyRepository } from "@/core/db/repositories/investment-policy";
import { fxRatesRepository } from "@/core/db/repositories/fx-rates";
import { corporateActionsRepository, type StoredCorporateAction } from "@/core/db/repositories/corporate-actions";
import { journalRepository, type DecisionRow } from "@/core/db/repositories/journal";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { pricesRepository, type StoredClose } from "@/core/db/repositories/prices";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import type * as schema from "@/core/db/schema";
import {
  addDays,
  compareDates,
  crystallisedTaxShare,
  realisedValuePerShare,
  replayLedger,
  scoreDecision,
  summariseDecisions,
  toDecimal,
  tradeFriction,
  currency,
  type CurrencyCode,
  type Decimal,
  type DecisionScore,
  type FxLookup,
  type RealisedGain,
  type PlainDate,
  dividendsKnown,
} from "@/core/finance";
import { fxLookupFromSeries, marketBenchmarks, PRICE_LOOKBACK_DAYS, toLedgerEvents } from "@/core/portfolio";
import { RESOLUTION_PRICE_WINDOW_DAYS } from "@/core/predictions";
import { fullDate } from "@/lib/ui/dates";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * Every decision against the benchmark over the same days (issue #196): the
 * security's total return (splits, stored dividends) from the decision date to
 * the latest close, against the account benchmark's, or the ASX 200 fund's when
 * no account has one (D-208). Both are measured in the benchmark's currency.
 * Worked out on each view from stored prices, so nothing is stored.
 *
 * Net of brokerage (issue #256): a buy or sell is matched to the trades of the
 * same kind in that security in any account within `TRADE_MATCH_DAYS` after
 * the decision; their brokerage, as a share of their value, counts against the
 * decision. Tax is not counted.
 */

/** Days after a decision in which a trade counts as carrying it out. */
export const TRADE_MATCH_DAYS = 14;

/** What carrying out a decision cost, as shares of the value traded. */
export interface DecisionCosts {
  readonly brokerage: Decimal | null;
  /** Capital gains tax a sell crystallised at ollie's own rate; null when no rate is set, not a sell, or nothing matched. */
  readonly tax: Decimal | null;
}

export type DecisionScoreRow = {
  readonly decision: DecisionRow;
  readonly security: string;
} & ({ readonly status: "scored"; readonly from: PlainDate; readonly to: PlainDate; readonly score: DecisionScore; readonly costs: DecisionCosts } | { readonly status: "waiting"; readonly reason: string });

export interface DecisionScores {
  readonly benchmark: string | null;
  /** ollie's marginal tax rate from the investment policy, percent; null = tax not counted. */
  readonly taxRatePercent: Decimal | null;
  /** Accounts whose ledger could not be replayed, so their sales show no tax. */
  readonly taxNotWorkedOut: readonly string[];
  readonly rows: readonly DecisionScoreRow[];
  readonly summary: ReturnType<typeof summariseDecisions>;
}

function lastOnOrBefore(closes: readonly StoredClose[], date: PlainDate): StoredClose | null {
  let best: StoredClose | null = null;
  for (const c of closes) if (compareDates(c.date, date) <= 0 && (!best || compareDates(c.date, best.date) > 0)) best = c;
  return best;
}

/** Total return, in `inCurrency`, from the close on or before `from` (within the window) to the latest close up to `today`. */
function totalReturn(closes: readonly StoredClose[], actions: readonly StoredCorporateAction[], from: PlainDate, today: PlainDate, withDividends: boolean, inCurrency: CurrencyCode, fx: FxLookup) {
  const start = lastOnOrBefore(closes, from);
  const end = lastOnOrBefore(closes, today);
  if (!start || compareDates(start.date, addDays(from, -RESOLUTION_PRICE_WINDOW_DAYS)) < 0) return { error: `no price from the ${RESOLUTION_PRICE_WINDOW_DAYS} days up to ${fullDate(from)}` };
  if (!end || compareDates(end.date, from) <= 0) return { error: "no price after the decision yet" };
  const unique = [...new Map(actions.map((a) => [`${a.type}:${a.exDate}`, a])).values()];
  const v = realisedValuePerShare(
    end.close,
    start.date,
    end.date,
    unique.flatMap((a) => (a.type === "split" ? [{ exDate: a.exDate, from: a.from, to: a.to }] : [])),
    unique.flatMap((a) => (withDividends && a.type === "dividend" && a.currency === start.currency ? [{ exDate: a.exDate, amount: a.amount }] : [])),
  );
  const [rateThen, rateNow] = [fx(start.currency, inCurrency, start.date), fx(end.currency, inCurrency, end.date)];
  if (!rateThen || !rateNow) return { error: `no ${start.currency} to ${inCurrency} exchange rate for ${fullDate(rateThen ? end.date : start.date)}` };
  return { value: v.total.times(rateNow).dividedBy(start.close.times(rateThen)).minus(1), to: end.date };
}

export async function loadDecisionScores(db: Database, userId: string, today: PlainDate): Promise<DecisionScores> {
  const [decisions, accounts] = await Promise.all([journalRepository(db, userId).allDecisions(), portfolioRepository(db, userId).listAccounts()]);
  const benchmarkId = accounts.find((a) => a.benchmarkSecurityId)?.benchmarkSecurityId ?? (await marketBenchmarks(db))[0]?.securityId ?? null;
  const ids = [...new Set([...decisions.map((d) => d.securityId), ...(benchmarkId ? [benchmarkId] : [])])];
  const securities = await securityMasterRepository(db).findByIdsWithExchange(ids);
  const label = (id: string) => {
    const s = securities.get(id);
    return s ? `${s.exchangeCode}:${s.ticker}` : "unknown";
  };
  const earliest = decisions.map((d) => d.decidedOn as PlainDate).sort()[0];
  const [closes, actions, read] = earliest
    ? await Promise.all([pricesRepository(db).closesBetween(ids, addDays(earliest, -RESOLUTION_PRICE_WINDOW_DAYS), today), corporateActionsRepository(db).listForSecurities(ids), corporateActionsRepository(db).readWindows(ids)])
    : [[], [], new Map()];
  const benchmarkCurrency = (benchmarkId && closes.find((c) => c.securityId === benchmarkId)?.currency) || currency("AUD");
  const foreign = [...new Set([...closes.map((c) => c.currency), benchmarkCurrency])].filter((c) => c !== "AUD");
  const fx = fxLookupFromSeries(currency("AUD"), earliest ? await fxRatesRepository(db).ratesBetween(currency("AUD"), foreign, addDays(earliest, -RESOLUTION_PRICE_WINDOW_DAYS), today) : [], PRICE_LOOKBACK_DAYS);
  const closesOf = (id: string) => closes.filter((c) => c.securityId === id);
  const actionsOf = (id: string) => actions.filter((a) => a.securityId === id);

  const portfolio = portfolioRepository(db, userId);
  const rowsOf = await portfolio.listTransactionsByAccount();
  const ledgers = accounts.map((a) => ({ account: a, rows: rowsOf.get(a.id) ?? [] }));
  const trades = ledgers.flatMap((l) => l.rows);
  const taxRatePercent = (await investmentPolicyRepository(db, userId).current())?.marginalTaxRatePercent ?? null;
  // Realised gains by sale, only needed when a tax rate is set.
  const gainsBySale = new Map<string, RealisedGain[]>();
  const taxNotWorkedOut: string[] = [];
  if (taxRatePercent !== null) {
    for (const l of ledgers) {
      if (l.rows.length === 0) continue;
      try {
        for (const g of replayLedger(currency(l.account.baseCurrency), toLedgerEvents(l.rows)).realisedGains) gainsBySale.set(g.saleEventId, [...(gainsBySale.get(g.saleEventId) ?? []), g]);
      } catch {
        // The portfolio page explains a ledger that cannot be replayed; here its sales show no tax, and say so.
        taxNotWorkedOut.push(l.account.name);
      }
    }
  }
  const costsFor = (decision: DecisionRow): DecisionCosts => {
    if (decision.action !== "buy" && decision.action !== "sell") return { brokerage: null, tax: null };
    const from = decision.decidedOn as PlainDate;
    const until = addDays(from, TRADE_MATCH_DAYS);
    const matched = trades.filter(
      (t) =>
        t.type === decision.action &&
        t.securityId === decision.securityId &&
        t.amount !== null &&
        compareDates(t.tradeDate as PlainDate, from) >= 0 &&
        compareDates(t.tradeDate as PlainDate, until) <= 0,
    );
    const brokerage = tradeFriction(matched.map((t) => ({ amount: t.amount!, fees: t.fees })));
    const gains = decision.action === "sell" ? matched.flatMap((t) => gainsBySale.get(t.id) ?? []) : [];
    const tax = taxRatePercent !== null && gains.length > 0 ? crystallisedTaxShare(gains, taxRatePercent).share : null;
    return { brokerage, tax };
  };

  const total = (c: DecisionCosts) => (c.brokerage === null && c.tax === null ? null : (c.brokerage ?? toDecimal(0)).plus(c.tax ?? 0));

  const rows: DecisionScoreRow[] = decisions.map((decision) => {
    const security = label(decision.securityId);
    if (!benchmarkId) return { decision, security, status: "waiting", reason: "Orion has no index fund to compare with" };
    const from = decision.decidedOn as PlainDate;
    // Dividends count on both sides or on neither (D-122).
    const withDividends = [decision.securityId, benchmarkId].every((id) => dividendsKnown(read.get(id), from, today));
    const s = totalReturn(closesOf(decision.securityId), actionsOf(decision.securityId), from, today, withDividends, benchmarkCurrency, fx);
    if ("error" in s) return { decision, security, status: "waiting", reason: `${s.error}` };
    const b = totalReturn(closesOf(benchmarkId), actionsOf(benchmarkId), from, s.to, withDividends, benchmarkCurrency, fx);
    const costs = costsFor(decision);
    if ("error" in b) return { decision, security, status: "waiting", reason: `${b.error} for the benchmark, ${label(benchmarkId)}` };
    return { decision, security, status: "scored", from, to: s.to, score: scoreDecision(decision.action, s.value, b.value, total(costs)), costs };
  });
  const scored = rows.flatMap((r) => (r.status === "scored" ? [{ action: r.decision.action, helped: r.score.helped, helpedNet: r.score.helpedNet, excessReturn: r.score.excessReturn }] : []));
  return { benchmark: benchmarkId ? label(benchmarkId) : null, taxRatePercent, taxNotWorkedOut, rows, summary: summariseDecisions(scored) };
}
