import { investmentPolicyRepository } from "@/core/db/repositories/investment-policy";
import { pricesRepository } from "@/core/db/repositories/prices";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { buyingRoom, daysBetween, movesTogetherGroups, portfolioFit, priceText, type BuyingRoom, type Decimal, type FitPosition, type FitResult, type PlainDate } from "@/core/finance";
import { holdingCorrelations } from "./correlations";
import { expectedReturnsNow, type ExpectedReturnNow } from "./expected-returns";
import { portfolioSnapshot, type AccountSnapshot, type PortfolioDatabase } from "./snapshot";
import { countryOfExchange } from "./stress";

/**
 * "What if I buy this?" (issue #190, D-200): what a purchase does to the
 * portfolio and its limits, and the most that fits within them. Shared by the
 * portfolio page and the Claude connector.
 */

type SecurityInfo = { ticker: string; currency: string; exchangeCode: string; type?: string };

/** Priced holdings of the given accounts as portfolio-fit positions; unpriced ones are named separately. */
export function fitPositions(
  accounts: readonly AccountSnapshot[],
  securities: ReadonlyMap<string, SecurityInfo>,
  sectors: ReadonlyMap<string, string>,
  expected: ReadonlyMap<string, Pick<ExpectedReturnNow, "expectedReturn" | "riskTier">> = new Map(),
): { positions: FitPosition[]; unpriced: string[] } {
  const positions: FitPosition[] = [];
  const unpriced = new Set<string>();
  for (const account of accounts) {
    for (const h of account.valuation?.holdings ?? []) {
      const s = securities.get(h.securityId);
      if (!s || h.marketValue === null) {
        unpriced.add(s?.ticker ?? "Unknown");
        continue;
      }
      positions.push({
        securityId: h.securityId,
        label: s.ticker,
        value: h.marketValue,
        sector: sectors.get(h.securityId) ?? null,
        // Risk tier from the latest valuation (#192); unknown without one.
        speculative: expected.has(h.securityId) && expected.get(h.securityId)!.riskTier !== null ? expected.get(h.securityId)!.riskTier === "speculative" : null,
        fund: s.type === "etf",
        country: countryOfExchange(s.exchangeCode),
        currency: s.currency,
        expectedReturn: expected.get(h.securityId)?.expectedReturn ?? null,
      });
    }
  }
  return { positions, unpriced: [...unpriced].sort() };
}

export interface PurchaseCandidate {
  readonly id: string;
  readonly ticker: string;
  readonly exchangeCode: string;
  readonly currency: string;
  readonly type: string;
}

export type PurchaseFit =
  | { readonly status: "mixed-currencies"; readonly currencies: readonly string[] }
  | {
      readonly status: "checked";
      /** Currency of every amount here. */
      readonly currency: string;
      /** True while ollie has not saved limits and Orion's suggested ones are used. */
      readonly suggestedPolicy: boolean;
      readonly room: BuyingRoom;
      /** Whole shares in `room.most` at the last close; null when there is no close in the same currency. */
      readonly units: { readonly count: Decimal; readonly price: Decimal; readonly priceDate: PlainDate } | null;
      /** False when too few closes are stored to tell whether it moves with what is held. */
      readonly togetherKnown: boolean;
      /** The effect of the amount asked about; null when none was given. */
      readonly fit: FitResult | null;
      /** Holdings left out for want of a price. */
      readonly unpriced: readonly string[];
      /** Accounts left out until their ledger problem is fixed. */
      readonly skipped: readonly string[];
    };

/** A close older than this does not stand for today's price. */
const PRICE_DAYS = 14;

export async function loadPurchaseFit(db: PortfolioDatabase, userId: string, security: PurchaseCandidate, amount: Decimal | null, today: PlainDate): Promise<PurchaseFit> {
  const snapshot = await portfolioSnapshot(db, userId, today);
  const healthy = snapshot.accounts.filter((a) => !a.problem);
  const currencies = [...new Set(healthy.map((a) => a.account.baseCurrency))].sort();
  if (currencies.length > 1) return { status: "mixed-currencies", currencies };
  const currency = currencies[0] ?? "AUD";
  const held = [...new Set(healthy.flatMap((a) => (a.valuation?.holdings ?? []).map((h) => h.securityId)))];
  const ids = [...new Set([...held, security.id])];
  const [securities, sectors, policy, expected, together, closes] = await Promise.all([
    securityMasterRepository(db).findByIdsWithExchange(ids),
    sectorsRepository(db, userId).forSecurities(ids),
    investmentPolicyRepository(db, userId).effective(),
    expectedReturnsNow(db, userId, ids, today),
    holdingCorrelations(db, ids, today),
    pricesRepository(db).latestCloses([security.id], today),
  ]);
  const { positions, unpriced } = fitPositions(healthy, securities, sectors, expected);
  const valued = expected.get(security.id);
  const candidate = {
    securityId: security.id,
    label: security.ticker,
    sector: sectors.get(security.id) ?? null,
    speculative: valued?.riskTier ? valued.riskTier === "speculative" : null,
    fund: security.type === "etf",
    country: countryOfExchange(security.exchangeCode),
    currency: security.currency,
    expectedReturn: valued?.expectedReturn ?? null,
  };
  const room = buyingRoom(positions, candidate, policy, together.groups);
  // Two holdings can be linked only through the candidate, so today's groups are worked out without it unless it is held.
  const before = held.includes(security.id) ? together.groups : movesTogetherGroups(together.pairs.filter((p) => p.a !== security.id && p.b !== security.id));
  const close = closes.get(security.id);
  const fresh = close && close.currency === currency && daysBetween(close.date, today) <= PRICE_DAYS ? close : null;
  return {
    status: "checked",
    currency,
    suggestedPolicy: policy.versionNumber === 0,
    room,
    units: fresh && room.most && !room.firstPurchase ? { count: room.most.dividedBy(fresh.close).floor(), price: fresh.close, priceDate: fresh.date } : null,
    togetherKnown: candidate.fund || ids.length < 2 || !together.tooShort.includes(security.id),
    fit: amount === null ? null : portfolioFit(positions, { ...candidate, amount }, policy, policy.requiredReturnPercent, { before, after: together.groups }),
    unpriced,
    skipped: snapshot.accounts.filter((a) => a.problem).map((a) => a.account.name),
  };
}

/** An amount in whole dollars, rounded down so that it still fits. */
const upTo = (v: Decimal, currency: string) => priceText(v.floor(), currency, 0);
const percent = (v: Decimal) => `${v.toDecimalPlaces(1).toString()}%`;

/** The answer in one sentence, and what each limit leaves. Arithmetic on ollie's own limits, never an amount to aim for. */
export function roomText(ticker: string, fit: Extract<PurchaseFit, { status: "checked" }>): { headline: string; lines: string[] } {
  const { room, currency } = fit;
  const lines = room.firstPurchase
    ? []
    : room.rules.map((r) => {
        const what = r.rule === "max_position" ? r.label : r.rule === "max_moves_together" ? `${r.label}, which move together` : r.label;
        const now = `${percent(r.nowPercent)} now, limit ${percent(r.limitPercent)}`;
        const gap = r.notCounted.length > 0 ? ` Not counting ${r.notCounted.join(", ")}, with no ${r.rule === "max_sector" ? "sector" : "risk level"} recorded.` : "";
        return `${what}: ${now}. ${r.room.lessThan(1) ? "No room." : `Room for ${upTo(r.room, currency)}.`}${gap}`;
      });
  if (room.unknown.includes("max_sector")) lines.push(`No sector is recorded for ${ticker}, so your sector limit is not counted here.`);
  if (room.unknown.includes("max_speculative")) lines.push(`${ticker} has no valuation that says how risky it is, so your limit on speculative ideas is not counted here.`);
  if (!fit.togetherKnown) lines.push(`Too few prices are stored to tell whether ${ticker} moves with what you own.`);
  const partly = room.unknown.length > 0 || !fit.togetherKnown || room.rules.some((r) => r.notCounted.length > 0);
  if (room.firstPurchase) return { headline: "This would be your first investment, so it is all of your portfolio and over any limit until you add others.", lines };
  if (room.most === null) return { headline: room.unknown.length > 0 ? "Orion can't tell how much fits within your limits." : `None of your limits caps ${ticker}.`, lines };
  if (room.most.lessThan(1)) return { headline: `No room for more ${ticker} within your limits.`, lines };
  return { headline: `You can add up to ${upTo(room.most, currency)} of ${ticker} and stay within ${partly ? "the limits Orion can check" : "your limits"}.`, lines };
}
