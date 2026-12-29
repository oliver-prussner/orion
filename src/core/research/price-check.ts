import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { corporateActionsRepository } from "@/core/db/repositories/corporate-actions";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { pricesRepository } from "@/core/db/repositories/prices";
import type * as schema from "@/core/db/schema";
import { addDays, mergeStatements, priceMultiples, toDecimal, type PlainDate, type PriceMultiples } from "@/core/finance";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * How dear a company Orion found looks against last year's accounts, so ollie
 * can choose what to research first. It is a fact about the price, not a
 * valuation, and is never part of the discovery ranking (D-048).
 */
export type PriceCheck = (PriceMultiples & { readonly priceDate: PlainDate }) | { readonly missing: string };

/** The first close after the year end is looked for this many days on. */
const YEAR_END_WINDOW_DAYS = 45;
/** Dividends move the adjusted close a few percent a year; a split moves it by a third or more. */
const SPLIT_LOW = toDecimal("0.75");
const SPLIT_HIGH = toDecimal("1.25");

export async function loadPriceChecks(db: Database, securityIds: readonly string[]): Promise<Map<string, PriceCheck>> {
  const ids = [...new Set(securityIds)];
  if (ids.length === 0) return new Map();
  const prices = pricesRepository(db);
  const statements = financialStatementsRepository(db);
  const [closes, actions] = await Promise.all([prices.latestCloses(ids), corporateActionsRepository(db).listForSecurities(ids)]);
  const check = async (id: string): Promise<PriceCheck> => {
    const close = closes.get(id);
    if (!close) return { missing: "Its price arrives overnight." };
    const latest = mergeStatements(await statements.listForSecurity(id, { periodLength: "annual" })).at(-1);
    if (!latest) return { missing: "Orion has no accounts for it yet." };
    // Share counts are as reported at the year end, so a split since then would make the company look far too cheap or dear.
    const factor = await prices.adjustmentFactor(id, latest.periodEnd, addDays(latest.periodEnd, YEAR_END_WINDOW_DAYS));
    const split = actions.some((a) => a.securityId === id && a.type === "split" && a.exDate > latest.periodEnd);
    if (split || (factor && (factor.lessThan(SPLIT_LOW) || factor.greaterThan(SPLIT_HIGH)))) return { missing: "Its shares were split since its last annual accounts, so the price can't be compared with them." };
    if (!factor) return { missing: "Orion can't tell yet whether its shares were split since its last annual accounts." };
    const multiples = priceMultiples(close, latest);
    return "missing" in multiples ? multiples : { ...multiples, priceDate: close.date };
  };
  return new Map(await Promise.all(ids.map(async (id) => [id, await check(id)] as const)));
}

/** One plain sentence: what the price is worth in profit and cash. */
export function priceCheckLine(check: PriceCheck | undefined): string {
  if (!check) return "How dear it is: not known yet.";
  if ("missing" in check) return `How dear it is: not known yet. ${check.missing}`;
  const cash = check.cashYield
    ? check.cashYield.isNegative()
      ? "it spent more cash than it made"
      : `it made ${check.cashYield.times(100).toFixed(1)}% of its price in spare cash`
    : "its spare cash is not known";
  const profit = check.pe ? `Priced at ${check.pe.toFixed(check.pe.lessThan(10) ? 1 : 0)} times its ${check.fiscalPeriod} profit` : check.lossMaking ? `Made a loss in ${check.fiscalPeriod}` : `Its ${check.fiscalPeriod} profit is not known`;
  return `${profit}, and ${cash}.`;
}
