import { catalystsRepository, type CatalystEvent } from "@/core/db/repositories/catalysts";
import { corporateActionsRepository } from "@/core/db/repositories/corporate-actions";
import { pricesRepository, type StoredClose } from "@/core/db/repositories/prices";
import { scoreRunsRepository, type ScoreRun } from "@/core/db/repositories/score-runs";
import { valuationsRepository, type LatestIntrinsicValue } from "@/core/db/repositories/valuations";
import { addDays, addYears, isAfter, type CurrencyCode, type Decimal, type PlainDate } from "@/core/finance";
import { priceRisk, type PriceRisk } from "@/core/research/opportunity-ranking";
import type { PortfolioDatabase } from "@/core/portfolio";

/** How many companies the side-by-side view shows. */
export const SIDE_BY_SIDE_MAX = 5;

export interface DividendPoint {
  readonly exDate: PlainDate;
  readonly amount: Decimal;
  readonly currency: CurrencyCode;
  readonly frankingPercent: Decimal | null;
}

export interface CompanyFacts {
  readonly price: { readonly close: Decimal; readonly currency: CurrencyCode; readonly date: PlainDate } | null;
  readonly intrinsic: LatestIntrinsicValue | null;
  readonly quality: ScoreRun | null;
  readonly opportunity: ScoreRun | null;
  readonly risk: PriceRisk | null;
  readonly dividends: readonly DividendPoint[];
  readonly catalysts: readonly CatalystEvent[];
}

export interface SideBySideColumn {
  readonly quality: ScoreRun | null;
  readonly opportunity: ScoreRun | null;
  readonly intrinsic: LatestIntrinsicValue | null;
  /** Base-case value over price, less 1 (0.25 = 25% below value); null when either is missing or currencies differ. */
  readonly valuationGap: Decimal | null;
  readonly valuationNote: string | null;
  readonly risk: PriceRisk | null;
  /** Dividends per share with an ex-date in the last 12 months, in the price currency. */
  readonly trailingDividend: Decimal | null;
  readonly dividendYield: Decimal | null;
  /** Franking of the latest dividend, 0 to 100. */
  readonly latestFranking: Decimal | null;
  /** Up to three upcoming catalysts, soonest first. */
  readonly nextCatalysts: readonly CatalystEvent[];
  readonly price: CompanyFacts["price"];
}

/** One company's column, worked out from its stored facts. Pure. */
export function sideBySideColumn(facts: CompanyFacts, today: PlainDate): SideBySideColumn {
  const { price, intrinsic } = facts;
  let valuationGap: Decimal | null = null;
  let valuationNote: string | null = null;
  if (!intrinsic) valuationNote = "No valuation yet";
  else if (!price) valuationNote = "No price";
  else if (intrinsic.currency !== price.currency) valuationNote = `Valued in ${intrinsic.currency}, priced in ${price.currency}`;
  else if (price.close.isZero()) valuationNote = "No price";
  else valuationGap = intrinsic.valuePerShare.dividedBy(price.close).minus(1);

  const yearAgo = addYears(today, -1);
  const recent = facts.dividends.filter((d) => isAfter(d.exDate, yearAgo) && !isAfter(d.exDate, today));
  const sameCurrency = price ? recent.filter((d) => d.currency === price.currency) : [];
  const trailingDividend = !price ? null : sameCurrency.reduce((s, d) => s.plus(d.amount), price.close.times(0));
  const latest = [...facts.dividends].filter((d) => !isAfter(d.exDate, today)).sort((a, b) => b.exDate.localeCompare(a.exDate))[0];

  return {
    quality: facts.quality,
    opportunity: facts.opportunity,
    intrinsic,
    valuationGap,
    valuationNote,
    risk: facts.risk,
    trailingDividend,
    dividendYield: price && trailingDividend && price.close.isPositive() ? trailingDividend.dividedBy(price.close) : null,
    latestFranking: latest?.frankingPercent ?? null,
    nextCatalysts: facts.catalysts.filter((c) => !isAfter(today, c.eventDate)).slice(0, 3),
    price,
  };
}

/** Stored facts for each company: scores, valuation, price and risk, dividends, catalysts. Read only. */
export async function loadSideBySide(db: PortfolioDatabase, userId: string, securityIds: readonly string[], today: PlainDate): Promise<Map<string, SideBySideColumn>> {
  const ids = [...securityIds];
  const prices = pricesRepository(db);
  const [latest, closes, intrinsic, scores, actions, catalysts] = await Promise.all([
    prices.latestCloses(ids, today),
    prices.closesBetween(ids, addYears(today, -1), today),
    valuationsRepository(db, userId).latestIntrinsicValues(ids),
    scoreRunsRepository(db, userId).latestBySecurity(ids),
    corporateActionsRepository(db).listForSecurities(ids),
    catalystsRepository(db, userId).between(today, addDays(today, 365), ids),
  ]);
  const byId = (list: readonly StoredClose[], id: string) => list.filter((c) => c.securityId === id);
  return new Map(
    ids.map((id) => {
      const close = latest.get(id);
      const own = byId(closes, id).filter((c) => c.currency === close?.currency);
      const facts: CompanyFacts = {
        price: close ? { close: close.close, currency: close.currency, date: close.date } : null,
        intrinsic: intrinsic.get(id) ?? null,
        quality: scores.get(id)?.quality ?? null,
        opportunity: scores.get(id)?.opportunity ?? null,
        risk: priceRisk(own.map((c) => ({ date: c.date, close: c.close }))),
        dividends: actions.flatMap((a) =>
          a.securityId === id && a.type === "dividend" ? [{ exDate: a.exDate, amount: a.amount, currency: a.currency, frankingPercent: a.frankingPercent }] : [],
        ),
        catalysts: catalysts.filter((c) => c.securityId === id).sort((a, b) => a.eventDate.localeCompare(b.eventDate)),
      };
      return [id, sideBySideColumn(facts, today)];
    }),
  );
}
