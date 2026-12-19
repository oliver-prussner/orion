import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { corporateActionsRepository, type StoredCorporateAction } from "@/core/db/repositories/corporate-actions";
import { journalRepository, type DecisionRow } from "@/core/db/repositories/journal";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { pricesRepository, type StoredClose } from "@/core/db/repositories/prices";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import type * as schema from "@/core/db/schema";
import {
  addDays,
  compareDates,
  realisedValuePerShare,
  scoreDecision,
  summariseDecisions,
  type DecisionScore,
  type PlainDate,
} from "@/core/finance";
import { RESOLUTION_PRICE_WINDOW_DAYS } from "@/core/predictions";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * Every decision against the benchmark over the same days (issue #196): the
 * security's total return (splits, stored dividends) from the decision date to
 * the latest close, against the account benchmark's. Worked out on each view
 * from stored prices, so nothing is stored.
 */

export type DecisionScoreRow = {
  readonly decision: DecisionRow;
  readonly security: string;
} & ({ readonly status: "scored"; readonly from: PlainDate; readonly to: PlainDate; readonly score: DecisionScore } | { readonly status: "waiting"; readonly reason: string });

export interface DecisionScores {
  readonly benchmark: string | null;
  readonly rows: readonly DecisionScoreRow[];
  readonly summary: ReturnType<typeof summariseDecisions>;
}

function lastOnOrBefore(closes: readonly StoredClose[], date: PlainDate): StoredClose | null {
  let best: StoredClose | null = null;
  for (const c of closes) if (compareDates(c.date, date) <= 0 && (!best || compareDates(c.date, best.date) > 0)) best = c;
  return best;
}

/** Total return from the close on or before `from` (within the window) to the latest close up to `today`. */
function totalReturn(closes: readonly StoredClose[], actions: readonly StoredCorporateAction[], from: PlainDate, today: PlainDate) {
  const start = lastOnOrBefore(closes, from);
  const end = lastOnOrBefore(closes, today);
  if (!start || compareDates(start.date, addDays(from, -RESOLUTION_PRICE_WINDOW_DAYS)) < 0) return { error: `no stored close in the ${RESOLUTION_PRICE_WINDOW_DAYS} days up to ${from}` };
  if (!end || compareDates(end.date, from) <= 0) return { error: "no close after the decision yet" };
  const unique = [...new Map(actions.map((a) => [`${a.type}:${a.exDate}`, a])).values()];
  const v = realisedValuePerShare(
    end.close,
    start.date,
    end.date,
    unique.flatMap((a) => (a.type === "split" ? [{ exDate: a.exDate, from: a.from, to: a.to }] : [])),
    unique.flatMap((a) => (a.type === "dividend" && a.currency === start.currency ? [{ exDate: a.exDate, amount: a.amount }] : [])),
  );
  return { value: v.total.dividedBy(start.close).minus(1), to: end.date };
}

export async function loadDecisionScores(db: Database, userId: string, today: PlainDate): Promise<DecisionScores> {
  const [decisions, accounts] = await Promise.all([journalRepository(db, userId).allDecisions(), portfolioRepository(db, userId).listAccounts()]);
  const benchmarkId = accounts.find((a) => a.benchmarkSecurityId)?.benchmarkSecurityId ?? null;
  const ids = [...new Set([...decisions.map((d) => d.securityId), ...(benchmarkId ? [benchmarkId] : [])])];
  const securities = await securityMasterRepository(db).findByIdsWithExchange(ids);
  const label = (id: string) => {
    const s = securities.get(id);
    return s ? `${s.exchangeCode}:${s.ticker}` : "unknown";
  };
  const earliest = decisions.map((d) => d.decidedOn as PlainDate).sort()[0];
  const [closes, actions] = earliest
    ? await Promise.all([pricesRepository(db).closesBetween(ids, addDays(earliest, -RESOLUTION_PRICE_WINDOW_DAYS), today), corporateActionsRepository(db).listForSecurities(ids)])
    : [[], []];
  const closesOf = (id: string) => closes.filter((c) => c.securityId === id);
  const actionsOf = (id: string) => actions.filter((a) => a.securityId === id);

  const rows: DecisionScoreRow[] = decisions.map((decision) => {
    const security = label(decision.securityId);
    if (!benchmarkId) return { decision, security, status: "waiting", reason: "No benchmark set on an account." };
    const from = decision.decidedOn as PlainDate;
    const s = totalReturn(closesOf(decision.securityId), actionsOf(decision.securityId), from, today);
    if ("error" in s) return { decision, security, status: "waiting", reason: `${security}: ${s.error}.` };
    const b = totalReturn(closesOf(benchmarkId), actionsOf(benchmarkId), from, s.to);
    if ("error" in b) return { decision, security, status: "waiting", reason: `Benchmark ${label(benchmarkId)}: ${b.error}.` };
    return { decision, security, status: "scored", from, to: s.to, score: scoreDecision(decision.action, s.value, b.value) };
  });
  const scored = rows.flatMap((r) => (r.status === "scored" ? [{ action: r.decision.action, helped: r.score.helped, excessReturn: r.score.excessReturn }] : []));
  return { benchmark: benchmarkId ? label(benchmarkId) : null, rows, summary: summariseDecisions(scored) };
}
