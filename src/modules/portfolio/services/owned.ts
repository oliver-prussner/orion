import { currency, toDecimal, type CurrencyCode, type Decimal, type PlainDate } from "@/core/finance";
import type { PortfolioSnapshot } from "@/core/portfolio";

export interface OwnedHolding {
  readonly securityId: string;
  readonly ticker: string;
  readonly name: string;
  readonly units: Decimal;
  /** Null until a price is stored. */
  readonly value: Decimal | null;
  readonly gain: Decimal | null;
  /** Gain as a fraction of what was paid; null without a price or a cost. */
  readonly gainFraction: Decimal | null;
  /** Share of the priced holdings' total value; null without a price. */
  readonly share: Decimal | null;
}

export interface Owned {
  readonly currency: CurrencyCode;
  readonly value: Decimal;
  readonly gain: Decimal;
  readonly gainFraction: Decimal | null;
  /** The newest price date used. */
  readonly priceDate: PlainDate | null;
  /** Largest first, holdings without a price last. */
  readonly holdings: readonly OwnedHolding[];
}

/**
 * What ollie owns across every account, one entry per base currency, with a
 * company held in two accounts counted once. Accounts whose ledger fails are
 * left out; the page says so. Pure.
 */
export function ownedHoldings(snapshot: PortfolioSnapshot): Owned[] {
  const zero = toDecimal(0);
  const groups = new Map<CurrencyCode, Map<string, { units: Decimal; cost: Decimal; value: Decimal | null; date: PlainDate | null }>>();
  for (const a of snapshot.accounts) {
    if (!a.valuation) continue;
    const base = currency(a.account.baseCurrency);
    const group = groups.get(base) ?? new Map();
    groups.set(base, group);
    for (const h of a.valuation.holdings) {
      const before = group.get(h.securityId);
      group.set(h.securityId, {
        units: (before?.units ?? zero).plus(h.quantity),
        cost: (before?.cost ?? zero).plus(h.costBase),
        // The same company has the same price in every account, so it is missing in all or none.
        value: h.marketValue === null ? null : (before?.value ?? zero).plus(h.marketValue),
        date: h.price?.date ?? null,
      });
    }
  }
  return [...groups].flatMap(([c, group]) => {
    const rows = [...group];
    if (rows.length === 0) return [];
    const priced = rows.filter(([, r]) => r.value !== null);
    const value = priced.reduce((sum, [, r]) => sum.plus(r.value!), zero);
    const cost = priced.reduce((sum, [, r]) => sum.plus(r.cost), zero);
    const holdings = rows
      .map(([securityId, r]): OwnedHolding => {
        const security = snapshot.securities.get(securityId);
        const gain = r.value?.minus(r.cost) ?? null;
        return {
          securityId,
          ticker: security?.ticker ?? "Unknown",
          name: security?.name ?? "",
          units: r.units,
          value: r.value,
          gain,
          gainFraction: gain && r.cost.isPositive() ? gain.dividedBy(r.cost) : null,
          share: r.value && value.isPositive() ? r.value.dividedBy(value) : null,
        };
      })
      .sort((a, b) => (a.value && b.value ? b.value.comparedTo(a.value) : a.value ? -1 : b.value ? 1 : 0) || a.ticker.localeCompare(b.ticker));
    const dates = priced.flatMap(([, r]) => (r.date ? [r.date] : [])).sort();
    return [{ currency: c, value, gain: value.minus(cost), gainFraction: cost.isPositive() ? value.minus(cost).dividedBy(cost) : null, priceDate: dates.at(-1) ?? null, holdings }];
  });
}
