import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { corporateActionsRepository } from "@/core/db/repositories/corporate-actions";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { fxRatesRepository } from "@/core/db/repositories/fx-rates";
import { pricesRepository } from "@/core/db/repositories/prices";
import type * as schema from "@/core/db/schema";
import { fxLookupFromRates } from "@/core/portfolio/lookups";
import { COMPANY_REPORT_PROVIDER } from "@/core/statements/file";
import { addDays, countsForeignShares, FOREIGN_SHARE_REASON, mergeStatements, priceMultiples, toDecimal, type Decimal, type PlainDate, type PriceMultiples } from "@/core/finance";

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
/** An exchange rate older than this against the price is not used: it covers weekends and holidays. */
const RATE_MAX_AGE_DAYS = 10;

export async function loadPriceChecks(db: Database, securityIds: readonly string[]): Promise<Map<string, PriceCheck>> {
  const ids = [...new Set(securityIds)];
  if (ids.length === 0) return new Map();
  const prices = pricesRepository(db);
  const statements = financialStatementsRepository(db);
  const fx = fxRatesRepository(db);
  const [closes, actions] = await Promise.all([prices.latestCloses(ids), corporateActionsRepository(db).listForSecurities(ids)]);
  const check = async (id: string): Promise<PriceCheck> => {
    const close = closes.get(id);
    if (!close) return { missing: "Its price arrives overnight." };
    const annual = await statements.listForSecurity(id, { periodLength: "annual" });
    const latest = mergeStatements(annual).at(-1);
    if (!latest) return { missing: "Orion has no accounts for it yet." };
    // Share counts are as reported at the year end, so a split since then would make the company look far too cheap or dear.
    const factor = await prices.adjustmentFactor(id, latest.periodEnd, addDays(latest.periodEnd, YEAR_END_WINDOW_DAYS));
    const split = actions.some((a) => a.securityId === id && a.type === "split" && a.exDate > latest.periodEnd);
    if (split || (factor && (factor.lessThan(SPLIT_LOW) || factor.greaterThan(SPLIT_HIGH)))) return { missing: "Its shares were split since its last annual accounts, so the price can't be compared with them." };
    if (!factor) return { missing: "Orion can't tell yet whether its shares were split since its last annual accounts." };
    if (countsForeignShares(annual, latest.periodEnd)) return { missing: FOREIGN_SHARE_REASON };
    // Only an ASX share whose accounts were copied from its own report is converted. A US-listed share of a foreign
    // company, or an ASX receipt over a US one, can stand for several or part of an ordinary share, which the accounts count.
    const ownReport = annual.some((s) => s.periodEnd === latest.periodEnd && s.provider === COMPANY_REPORT_PROVIDER);
    let rate: Decimal | null = null;
    if (close.currency !== latest.currency) {
      if (close.currency !== "AUD" || !ownReport) return { missing: `Its accounts are in ${latest.currency} and its price in ${close.currency}, and one traded share may not equal one share in the accounts.` };
      const oldest = addDays(close.date, -RATE_MAX_AGE_DAYS);
      rate = fxLookupFromRates((await fx.latestRates("AUD", close.date)).filter((r) => r.date >= oldest))("AUD", latest.currency, close.date);
      if (!rate) return { missing: `Orion has no recent exchange rate from AUD to ${latest.currency}.` };
    }
    const multiples = priceMultiples(close, latest, rate);
    return "missing" in multiples ? multiples : { ...multiples, priceDate: close.date };
  };
  return new Map(await Promise.all(ids.map(async (id) => [id, await check(id)] as const)));
}

/** What a year's profit or spare cash, whichever is less, returned on the price; null when a figure is missing. */
function yearlyReturn(check: PriceCheck | undefined): Decimal | null {
  if (!check || "missing" in check || !check.cashYield) return null;
  const profit = check.pe ? toDecimal(1).dividedBy(check.pe) : check.lossMaking ? toDecimal(0) : null;
  if (profit === null) return null;
  return profit.lessThan(check.cashYield) ? profit : check.cashYield;
}

/**
 * Which company to research first (D-077): those ollie asked for, then what Orion's search found, the ones that earned
 * most for their price first, then the rest in the order given. Every company the search finds already passed the same
 * quality check, and a pick also has to be cheap enough, so research starts where a pick is likeliest. A found company
 * whose newest quarter turned down comes after the other found ones (D-110): the search saw only its last full year. `kept` is the share of last
 * year's profit the last four quarters still made, which last year's return is scaled by (D-114). One year's
 * figures only order the work; they are never a reason to buy.
 */
export function researchOrder<T extends { readonly securityId: string; readonly stage: string | null; readonly foundByOrion: boolean }>(companies: readonly T[], checks: ReadonlyMap<string, PriceCheck>, slowing: ReadonlySet<string> = new Set(), kept: ReadonlyMap<string, Decimal> = new Map()): T[] {
  const group = (c: T) => (c.stage === "triaged" ? 0 : c.foundByOrion ? (slowing.has(c.securityId) ? 2 : 1) : 3);
  const value = (id: string) => {
    const made = yearlyReturn(checks.get(id));
    return made?.gt(0) ? made.times(kept.get(id) ?? 1) : made;
  };
  return companies
    .map((c, i) => ({ c, i, group: group(c), value: value(c.securityId) }))
    .sort((a, b) => a.group - b.group || (a.group === 0 || a.group === 3 ? 0 : a.value && b.value ? b.value.comparedTo(a.value) : Number(b.value !== null) - Number(a.value !== null)) || a.i - b.i)
    .map((x) => x.c);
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
  const times = (pe: Decimal) => pe.toFixed(pe.lessThan(10) ? 1 : 0);
  // Said only when leaving the gains out changes the figure ollie would read.
  const reported = check.reportedPe === undefined ? null : check.reportedPe && check.pe && times(check.reportedPe) === times(check.pe) ? null : check.reportedPe ? `${times(check.reportedPe)} times with gains and losses on investments and on businesses sold counted` : "a loss with gains and losses on investments and on businesses sold counted";
  // A loss without the gains: the figure with them counted needs its own words, and a loss either way needs none.
  const loss = check.reportedPe ? `Made a loss in ${check.fiscalPeriod} before gains on investments and businesses sold (${times(check.reportedPe)} times its profit with them counted)` : `Made a loss in ${check.fiscalPeriod}`;
  const aside = reported ? ` (${reported})` : "";
  const profit = check.pe ? `Priced at ${times(check.pe)} times its ${check.fiscalPeriod} profit${aside}` : check.lossMaking ? loss : `Its ${check.fiscalPeriod} profit is not known`;
  return `${profit}, and ${cash}.`;
}
