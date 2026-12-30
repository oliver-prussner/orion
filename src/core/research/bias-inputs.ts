import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { journalRepository } from "@/core/db/repositories/journal";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { pricesRepository } from "@/core/db/repositories/prices";
import { researchRepository } from "@/core/db/repositories/research";
import { investmentPolicyRepository } from "@/core/db/repositories/investment-policy";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { portfolioSnapshot } from "@/core/portfolio";
import type * as schema from "@/core/db/schema";
import { dateInTimeZone, plainDate, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import { biasChecks, type BiasFlag, type BiasInputs } from "./bias-checks";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

const day = (t: Date) => dateInTimeZone(t, "Australia/Sydney");

export interface ConcentrationContext {
  readonly limitPercent: Decimal;
  readonly policyVersion: number;
  readonly asOf: PlainDate;
  /** Share of the portfolio's priced value by security, in percent. */
  readonly weights: ReadonlyMap<string, Decimal>;
}

/**
 * Each security's share of the priced portfolio (all healthy accounts in one
 * base currency, a security in several accounts counted once) and the current
 * policy's largest-position limit. Null without such a limit or holdings.
 */
export async function concentrationContext(db: Database, userId: string, today: PlainDate): Promise<ConcentrationContext | null> {
  const policy = await investmentPolicyRepository(db, userId).current();
  if (!policy?.maxPositionPercent) return null;
  const snapshot = await portfolioSnapshot(db, userId, today);
  const healthy = snapshot.accounts.filter((a) => !a.problem && a.valuation);
  if (healthy.length === 0 || new Set(healthy.map((a) => a.account.baseCurrency)).size > 1) return null;
  const values = new Map<string, Decimal>();
  for (const a of healthy) {
    for (const h of a.valuation!.holdings) {
      if (h.marketValue === null) continue;
      values.set(h.securityId, (values.get(h.securityId) ?? toDecimal(0)).plus(h.marketValue));
    }
  }
  const total = [...values.values()].reduce((s, v) => s.plus(v), toDecimal(0));
  if (!total.greaterThan(0)) return null;
  return {
    limitPercent: policy.maxPositionPercent,
    policyVersion: policy.versionNumber,
    asOf: today,
    weights: new Map([...values].map(([id, v]) => [id, v.dividedBy(total).times(100)])),
  };
}

/**
 * Loads ollie's records for one security and runs the bias checks (issue
 * #197). Shared by the research page and the weekly bias review automation.
 */
export async function biasFlagsFor(
  db: Database,
  userId: string,
  securityId: string,
  today: PlainDate,
  /** Pass when checking many securities, so the portfolio is valued once; worked out here when absent. */
  concentration?: ConcentrationContext | null,
): Promise<BiasFlag[]> {
  const journal = journalRepository(db, userId);
  const [theses, decisions, notes, bearCases, trades, valuations, reports] = await Promise.all([
    journal.thesisHistory(securityId),
    journal.decisions(securityId),
    journal.notes(securityId),
    bearCasesRepository(db, userId).list(securityId),
    portfolioRepository(db, userId).buysOfSecurity(securityId),
    valuationsRepository(db, userId).listVersions(securityId),
    researchRepository(db, userId).listReports(),
  ]);
  const researchVersions = reports.find((r) => r.security.id === securityId)?.versions ?? [];
  const input: Omit<BiasInputs, "closes"> = {
    theses: theses.map((t) => ({ id: t.id, versionNumber: t.versionNumber, createdOn: day(t.createdAt), conviction: t.conviction })),
    buys: [
      ...trades.map((t) => ({ id: t.id, source: "trade" as const, date: plainDate(t.tradeDate), price: t.price === null ? null : toDecimal(t.price) })),
      ...decisions.filter((d) => d.action === "buy").map((d) => ({ id: d.id, source: "decision" as const, date: plainDate(d.decidedOn), price: null })),
    ],
    holds: decisions.filter((d) => d.action === "hold").map((d) => ({ id: d.id, decidedOn: plainDate(d.decidedOn) })),
    sells: decisions.filter((d) => d.action === "sell").map((d) => ({ id: d.id, decidedOn: plainDate(d.decidedOn) })),
    information: [
      ...researchVersions.map((v) => ({ kind: "research" as const, date: day(v.publishedAt ?? v.createdAt), label: `research v${v.versionNumber}` })),
      ...bearCases.map((b) => ({ kind: "bear_case" as const, date: day(b.createdAt), label: `case against ${b.versionNumber}` })),
      ...valuations.map((v) => ({ kind: "valuation" as const, date: day(v.createdAt), label: `valuation v${v.versionNumber}` })),
      ...notes.map((n) => ({ kind: "note" as const, date: day(n.createdAt), label: "note" })),
    ],
  };
  const context = concentration === undefined ? await concentrationContext(db, userId, today) : concentration;
  const weight = context?.weights.get(securityId);
  const withConcentration = { ...input, concentration: context && weight ? { weightPercent: weight, limitPercent: context.limitPercent, policyVersion: context.policyVersion, asOf: context.asOf } : null };
  const dates = [...input.theses.map((t) => t.createdOn), ...input.buys.map((b) => b.date), ...input.holds.map((h) => h.decidedOn)].sort();
  const [closes, policy] = await Promise.all([
    dates.length === 0 ? [] : pricesRepository(db).closesBetween([securityId], dates[0]!, today),
    investmentPolicyRepository(db, userId).current(),
  ]);
  // The investment policy can set its own averaging-down threshold (issue #252); percent in the policy, fraction here.
  const fall = policy?.averagingDownFallPercent;
  return biasChecks({ ...withConcentration, closes: closes.map((c) => ({ date: c.date, close: c.close })) }, fall ? { averagingDownFall: fall.dividedBy(100).toString() } : {});
}
