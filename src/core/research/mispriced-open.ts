import type { IdeasRepository } from "@/core/db/repositories/ideas";
import type { SecurityMasterRepository } from "@/core/db/repositories/securities";
import type { UniverseRepository } from "@/core/db/repositories/universe";
import { addDays, plainDate, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import { dayToDate } from "@/core/marketdata";
import { rankMispriced, type MispricedCompany, type MispricedFigures } from "./mispriced";
import { priceCompany } from "./mispriced-search";
import { prescreenFitsIndustry } from "./prescreen";
import type { PriceSeries } from "./signal-backtest";
import type { Signal } from "./signals";
import { latestCompleteYear, universeStoredPeriods, type UniverseFigure } from "./universe";
import { ensureUniverseSecurity, universeListing } from "./universe-listing";

/**
 * The live search for smaller US companies that look cheap for what they are
 * becoming. It ranks with the rule and through the path that were tested on
 * past share returns (scripts/backtest/mispriced.test.ts).
 */

/** The test bought the best 15; a company further down is never opened. */
export const MISPRICED_PICKS = 15;
/** A public float older than this no longer checks the share count. */
const FLOAT_DAYS = 730;
/** Fewer companies than this ranked means a price file or the figures did not load. The test ranked several hundred a year. */
export const MISPRICED_MIN_RANKED = 100;

export interface MispricedSignalInput {
  readonly rank: number;
  readonly ranked: number;
  readonly figures: MispricedFigures;
  /** US dollars a share, and its day. */
  readonly price: Decimal;
  readonly pricedOn: PlainDate;
  readonly period: string;
}

const pct = (d: Decimal) => `${d.times(100).toFixed(1)}%`;
const moved = (d: Decimal) => (d.isNegative() ? `down ${pct(d.abs())}` : `up ${pct(d)}`);

/** Every figure the rule ranks by, in words. All are known for a ranked company. */
export function mispricedLines(f: MispricedFigures): string[] {
  return [
    f.profitYield && `operating profit ${pct(f.profitYield)} of the price of the whole business`,
    f.salesYield && `sales ${f.salesYield.toFixed(2)} times that price`,
    f.growth && `sales ${moved(f.growth)}`,
    f.marginChange && `operating margin ${f.marginChange.isNegative() ? "down" : "up"} ${f.marginChange.abs().times(100).toFixed(1)} points`,
    f.dilution && `share count ${moved(f.dilution)}`,
    f.priceChange && `share price ${moved(f.priceChange)} over a year`,
  ].filter((x): x is string => typeof x === "string");
}

export function mispricedSignal(p: MispricedSignalInput): Signal {
  const what = `Ranked ${p.rank} of ${p.ranked} smaller US companies on being cheap, improving, not issuing shares and rising`;
  const price = `Worth about US$${p.figures.marketValue.dividedBy(1_000_000).toFixed(0)}m at US$${p.price.toFixed(2)} a share on ${p.pricedOn}`;
  const lines = mispricedLines(p.figures).join("; ");
  return {
    kind: "discovery_mispriced",
    direction: "opportunity",
    summary: `${what}. ${price}. ${p.period} figures: ${lines}. One year's figures at a price some weeks old; no valuation or judgement is in it yet.`,
    firstAvailableOn: p.pricedOn,
    card: {
      what_happened: { status: "answered", text: `${what}.`, category: "analytical_inference" },
      evidence: { status: "answered", text: `${price}; ${lines} (SEC figures for ${p.period} and SEC's published closing prices, worked out by Orion).`, category: "analytical_inference" },
      first_available: { status: "answered", text: `${p.pricedOn}: the closing price used, after the ${p.period} accounts were filed.`, category: "company_reported" },
    },
  };
}

export interface OpenMispricedDeps {
  readonly universe: Pick<UniverseRepository, "figures" | "companies">;
  readonly users: () => Promise<string[]>;
  readonly ideasFor: (userId: string) => Pick<IdeasRepository, "recordSignal" | "pipeline">;
  readonly followed: (userId: string) => Promise<Set<string>>;
  readonly securities: Pick<SecurityMasterRepository, "ensure" | "findActive">;
  /** Share prices by ticker as SEC writes it, up to the day; null when there are none. */
  readonly seriesOf: (ticker: string) => PriceSeries | null;
  /** Value of the shares held by the public, by ten-digit CIK, oldest first. */
  readonly floats: ReadonlyMap<string, readonly { readonly end: string; readonly value: Decimal }[]>;
  /** SIC code; null when SEC gives none, and the company is then kept, as in the test. */
  readonly industryOf: (cik: string) => Promise<string | null>;
}

interface Priced extends MispricedCompany {
  readonly price: Decimal;
  readonly pricedOn: PlainDate;
}

/** Totals only: the job's log is public. */
export interface OpenMispricedResult {
  readonly year: number;
  readonly listed: number;
  readonly noPrice: number;
  readonly priced: number;
  readonly wrongIndustry: number;
  readonly ranked: number;
  readonly recorded: number;
  readonly opened: number;
}

/** Opens the best MISPRICED_PICKS that a user does not hold, watch or have as an idea. A company is signalled once per figures year. */
export async function openMispriced(deps: OpenMispricedDeps, on: PlainDate): Promise<OpenMispricedResult> {
  const year = latestCompleteYear(on);
  const [figures, companies] = await Promise.all([deps.universe.figures(universeStoredPeriods(year)), deps.universe.companies()]);
  const byCik = new Map<string, UniverseFigure[]>();
  for (const f of figures) {
    const list = byCik.get(f.cik);
    if (list) list.push(f);
    else byCik.set(f.cik, [f]);
  }
  const listed = companies.filter((c) => universeListing(c) !== null && byCik.has(c.cik));
  const oldestFloat = addDays(on, -FLOAT_DAYS);
  let noPrice = 0;
  const pool: Priced[] = [];
  for (const c of listed) {
    const series = deps.seriesOf(c.ticker!);
    const float = deps.floats.get(c.cik.padStart(10, "0"))?.filter((f) => f.end <= on).at(-1);
    const priced = priceCompany({ cik: c.cik, figures: byCik.get(c.cik)!, series, on, year, publicFloat: float && float.end >= oldestFloat ? float.value : null, price: "last" });
    if (typeof priced === "string") {
      if (priced === "price") noPrice += 1;
      continue;
    }
    pool.push({ cik: c.cik, figures: priced.figures, price: toDecimal(series!.prices[priced.at]!).dividedBy(10_000), pricedOn: plainDate(dayToDate(series!.days[priced.at]!)) });
  }

  // Only companies the rule can rank need their industry; leaving one out changes everyone's place, so it comes before the ranking.
  const fits: Priced[] = [];
  const rankable = rankMispriced("all_round", pool);
  for (const c of rankable) {
    const sic = await deps.industryOf(c.cik);
    if (!sic || prescreenFitsIndustry(sic)) fits.push(c);
  }
  const ranked = rankMispriced("all_round", fits);
  if (ranked.length < MISPRICED_MIN_RANKED) throw new Error(`Only ${ranked.length} companies could be ranked, so a price file or the figures did not load; nothing was opened.`);

  const names = new Map(companies.map((c) => [c.cik, c]));
  let recorded = 0;
  let opened = 0;
  for (const userId of await deps.users()) {
    const ideas = deps.ideasFor(userId);
    const skip = new Set([...(await deps.followed(userId)), ...(await ideas.pipeline()).map((s) => s.securityId)]);
    for (const [i, c] of ranked.slice(0, MISPRICED_PICKS).entries()) {
      const company = names.get(c.cik)!;
      const { exchangeCode, ticker } = universeListing(company)!;
      const existing = (await deps.securities.findActive(exchangeCode, [ticker])).get(ticker);
      if (existing && skip.has(existing.id)) continue;
      const security = existing ?? (await ensureUniverseSecurity(deps.securities, company, userId, "Search for smaller companies: name and listing from SEC's company list"));
      if (!security) continue;
      const signal = mispricedSignal({ rank: i + 1, ranked: ranked.length, figures: c.figures, price: c.price, pricedOn: c.pricedOn, period: `CY${year}` });
      const out = await ideas.recordSignal(security.id, signal, `mispriced:CY${year}`, on);
      if (out.recorded) recorded += 1;
      if (out.openedIdea) opened += 1;
    }
  }
  return { year, listed: listed.length, noPrice, priced: pool.length, wrongIndustry: rankable.length - fits.length, ranked: ranked.length, recorded, opened };
}
