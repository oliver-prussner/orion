import { linkDraftsRepository } from "@/core/db/repositories/link-drafts";
import { relationshipsRepository } from "@/core/db/repositories/relationships";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import {
  currency,
  presetScenarios,
  RATES_FACTOR,
  stressDrivers,
  stressTest,
  worstScenario,
  type CurrencyCode,
  type PlainDate,
  type StressHolding,
  type StressResult,
} from "@/core/finance";
import { holdingCorrelations } from "./correlations";
import { portfolioSnapshot, type AccountSnapshot, type PortfolioDatabase, type PortfolioSnapshot } from "./snapshot";

/**
 * Stress-test inputs shared by the Portfolio module and the weekly briefing
 * (roadmap D2): holdings with their market, currency, sector and the
 * commodities or macro series their research links them to.
 */

/** Exchange code -> ISO country, for the market moves. */
const COUNTRY_BY_EXCHANGE: Record<string, string> = { ASX: "AU", NASDAQ: "US", NYSE: "US" };
export const countryOfExchange = (code: string) => COUNTRY_BY_EXCHANGE[code] ?? code;

const RATE_SERIES = /interest|cash rate|bond|yield/i;

/** The scenario factor for a linked commodity or macro series: "commodity:gold", "interest_rates", "macro:<name>". */
export function factorOf(kind: string, name: string): string | null {
  const n = name.trim().toLowerCase();
  if (n === "") return null;
  if (kind === "commodity") return `commodity:${n}`;
  if (kind === "macro_series") return RATE_SERIES.test(n) ? RATES_FACTOR : `macro:${n}`;
  return null;
}

export type StressSecurity = { ticker: string; name: string; currency: string; type: string; exchangeCode: string };

/** Priced holdings of one account as stress-test inputs; unpriced ones are returned separately. */
export function stressHoldings(
  account: AccountSnapshot,
  securities: ReadonlyMap<string, { currency: string; type: string; exchangeCode: string }>,
  sectors: ReadonlyMap<string, string> = new Map(),
  factors: ReadonlyMap<string, readonly string[]> = new Map(),
): { holdings: StressHolding[]; unpriced: string[] } {
  const holdings: StressHolding[] = [];
  const unpriced: string[] = [];
  for (const h of account.valuation?.holdings ?? []) {
    const s = securities.get(h.securityId);
    if (!s || h.marketValue === null) {
      unpriced.push(h.securityId);
      continue;
    }
    holdings.push({
      securityId: h.securityId,
      country: countryOfExchange(s.exchangeCode),
      currency: currency(s.currency),
      type: s.type,
      value: h.marketValue,
      sector: sectors.get(h.securityId) ?? null,
      factors: factors.get(h.securityId) ?? [],
    });
  }
  return { holdings, unpriced };
}

export interface StressContext {
  readonly snapshot: PortfolioSnapshot;
  readonly securities: ReadonlyMap<string, StressSecurity>;
  readonly sectors: ReadonlyMap<string, string>;
  /** Factors per security. */
  readonly factors: ReadonlyMap<string, readonly string[]>;
  /** Display name per factor, from the linked entity. */
  readonly factorNames: ReadonlyMap<string, string>;
  /** How many of those links rest on a proposal ollie has not accepted yet (D-211). */
  readonly proposedLinks: number;
}

/** Loads holdings, securities, sectors and research links for the stress test on `asOf`. Read only. */
export async function loadStressContext(db: PortfolioDatabase, userId: string, asOf: PlainDate, given?: PortfolioSnapshot): Promise<StressContext> {
  const snapshot = given ?? (await portfolioSnapshot(db, userId, asOf));
  const ids = [...new Set(snapshot.accounts.flatMap((a) => (a.valuation?.holdings ?? []).map((h) => h.securityId)))];
  const [securities, sectors, accepted, proposed] = await Promise.all([
    securityMasterRepository(db).findByIdsWithExchange(ids),
    sectorsRepository(db, userId).forSecurities(ids),
    relationshipsRepository(db, userId).exposuresOf(ids),
    linkDraftsRepository(db, userId).reportedExposures(ids),
  ]);
  const factors = new Map<string, string[]>();
  const factorNames = new Map<string, string>();
  let proposedLinks = 0;
  for (const l of [...accepted, ...proposed]) {
    const f = factorOf(l.kind, l.name);
    if (!f) continue;
    const list = factors.get(l.securityId) ?? [];
    if (!list.includes(f)) {
      list.push(f);
      if (!accepted.includes(l)) proposedLinks += 1;
    }
    factors.set(l.securityId, list);
    if (!factorNames.has(f)) factorNames.set(f, f === RATES_FACTOR ? "Interest rates" : l.name.trim());
  }
  return { snapshot, securities, sectors, factors, factorNames, proposedLinks };
}

/** Preset scenarios that move every holding alike; they say little about where the portfolio is exposed. */
const BROAD = new Set(["market-fall-20", "market-fall-40"]);

export interface PortfolioStressSummary {
  readonly baseCurrency: CurrencyCode;
  /** Every preset's result on the whole portfolio (healthy accounts combined). */
  readonly results: readonly StressResult[];
  /** The targeted preset with the largest fall, with the holdings behind it; null when none lowers the value. */
  readonly worst: {
    readonly id: string;
    readonly name: string;
    readonly changePercent: string;
    readonly change: string;
    readonly assumption: string | null;
    readonly drivers: readonly { readonly code: string; readonly sharePercent: string }[];
  } | null;
  /** Groups of holdings whose prices moved closely together over the last year, as tickers. */
  readonly movesTogether: readonly (readonly string[])[];
}

/**
 * The stress test across the whole portfolio, for the briefing and the Portfolio
 * page. Null without priced holdings or when accounts use different base currencies.
 */
export async function loadPortfolioStress(db: PortfolioDatabase, userId: string, asOf: PlainDate, given?: StressContext): Promise<PortfolioStressSummary | null> {
  const ctx = given ?? (await loadStressContext(db, userId, asOf));
  const healthy = ctx.snapshot.accounts.filter((a) => !a.problem);
  const currencies = [...new Set(healthy.map((a) => a.account.baseCurrency))];
  if (currencies.length !== 1) return null;
  const base = currency(currencies[0]!);
  const combined = new Map<string, StressHolding>();
  for (const account of healthy) {
    for (const h of stressHoldings(account, ctx.securities, ctx.sectors, ctx.factors).holdings) {
      const existing = combined.get(h.securityId);
      combined.set(h.securityId, existing ? { ...existing, value: existing.value.plus(h.value) } : h);
    }
  }
  const holdings = [...combined.values()];
  if (holdings.length === 0) return null;
  const foreign = [...new Set(holdings.map((h) => h.currency).filter((c) => c !== base))].sort();
  const results = presetScenarios(foreign).map((s) => stressTest(base, holdings, s));
  const worst = worstScenario(results.filter((r) => !BROAD.has(r.scenario.id)));
  const code = (id: string) => ctx.securities.get(id)?.ticker ?? "Unknown";
  const correlations = await holdingCorrelations(db, holdings.map((h) => h.securityId), asOf);
  return {
    baseCurrency: base,
    results,
    worst: worst && {
      id: worst.scenario.id,
      name: worst.scenario.name,
      changePercent: worst.changeFraction!.times(100).toFixed(2),
      change: worst.change.toFixed(2),
      assumption: worst.scenario.assumption ?? null,
      drivers: stressDrivers(worst).map((d) => ({ code: code(d.securityId), sharePercent: d.shareOfChange.times(100).toFixed(0) })),
    },
    movesTogether: correlations.groups.map((g) => g.map(code).sort()),
  };
}
