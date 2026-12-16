import type { AccountRow, TransactionRow } from "@/core/db/repositories/portfolio";
import type { NewAlert } from "@/core/db/repositories/automations";
import type { StoredClose } from "@/core/db/repositories/prices";
import {
  addDays,
  compareDates,
  currency,
  Decimal,
  dailyValues,
  formatPercent,
  holdingsFromParcels,
  lastTwoTradingDates,
  replayLedger,
  summarisePortfolioDay,
  type CurrencyCode,
  type Materiality,
  type PlainDate,
  type PortfolioDaySummary,
} from "@/core/finance";
import { toLedgerEvents } from "@/core/portfolio/ledger-events";

/**
 * Daily portfolio summary automation (C3, issue #93). Deterministic: value at
 * the latest close, the change since the close before it (excluding money put
 * in that day) and the biggest movers, from stored transactions, prices and
 * exchange rates. No AI text.
 */

export interface PortfolioSummaryDeps {
  account(accountId: string): Promise<Pick<AccountRow, "id" | "name" | "baseCurrency"> | null>;
  transactions(accountId: string): Promise<TransactionRow[]>;
  closesBetween(securityIds: readonly string[], from: PlainDate, to: PlainDate): Promise<StoredClose[]>;
  /** Rates "1 base = rate quote", oldest first. */
  ratesBetween(base: CurrencyCode, quotes: readonly CurrencyCode[], from: PlainDate, to: PlainDate): Promise<{ quote: CurrencyCode; date: PlainDate; rate: string }[]>;
  securityTickers(ids: readonly string[]): Promise<Map<string, string>>;
}

export interface SummaryOutcome {
  status: "summarised" | "no_holdings" | "insufficient_data";
  summary: string;
  figures: Record<string, string>;
  alert: Omit<NewAlert, "dedupeKey"> | null;
}

/** A day's move of 2% or more is notable, 5% or more material (sizes of the whole portfolio). */
export const SUMMARY_NOTABLE = new Decimal("0.02");
export const SUMMARY_MATERIAL = new Decimal("0.05");

function summaryMateriality(fraction: Decimal | null): Materiality {
  if (!fraction) return "info";
  if (fraction.abs().gte(SUMMARY_MATERIAL)) return "material";
  if (fraction.abs().gte(SUMMARY_NOTABLE)) return "notable";
  return "info";
}

/** 1234567.891 → "1,234,567.89" (half-up to cents). */
export function formatAmount(value: Decimal): string {
  const fixed = value.toFixed(2);
  const negative = fixed.startsWith("-") && fixed !== "-0.00";
  const [whole, cents] = fixed.replace("-", "").split(".");
  return `${negative ? "-" : ""}${whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${cents}`;
}

function signed(value: Decimal, ccy: string): string {
  return `${value.isNegative() ? "-" : "+"}${ccy} ${formatAmount(value.abs())}`;
}

function describe(s: PortfolioDaySummary, tickers: Map<string, string>): string {
  const ccy = s.baseCurrency;
  const direction = s.change.isNegative() ? "down" : "up";
  const pct = s.changeFraction ? ` (${formatPercent(s.changeFraction.abs())})` : "";
  const movers = s.movers
    .filter((m) => !m.valueChange.isZero())
    .map((m) => `${tickers.get(m.securityId) ?? "?"} ${m.priceChange.isNegative() ? "" : "+"}${formatPercent(m.priceChange)} (${signed(m.valueChange, ccy)})`);
  return (
    `Holdings worth ${ccy} ${formatAmount(s.value)} at the ${s.date} close, ${direction} ${ccy} ${formatAmount(s.change.abs())}${pct} since ${s.previousDate}, not counting money added or taken out. ` +
    `Unrealised gain ${signed(s.unrealisedGain, ccy)} on a cost base of ${ccy} ${formatAmount(s.costBase)}.` +
    (movers.length > 0 ? ` Biggest moves: ${movers.join(", ")}.` : "")
  );
}

export async function summarisePortfolio(deps: PortfolioSummaryDeps, accountId: string, runDate: PlainDate): Promise<SummaryOutcome> {
  const account = await deps.account(accountId);
  if (!account) throw new Error("The account for this summary no longer exists");
  const base = currency(account.baseCurrency);
  const rows = (await deps.transactions(accountId)).filter((t) => compareDates(t.tradeDate as PlainDate, runDate) <= 0);
  const events = toLedgerEvents(rows);
  const held = holdingsFromParcels(replayLedger(base, events).parcels);
  if (held.length === 0) return { status: "no_holdings", summary: `${account.name}: no holdings on ${runDate}.`, figures: {}, alert: null };

  const ids = [...new Set(events.flatMap((e) => ("securityId" in e && e.securityId ? [e.securityId] : [])))];
  const closes = await deps.closesBetween(ids, addDays(runDate, -14), runDate);
  const heldIds = new Set(held.map((h) => h.securityId));
  const days = lastTwoTradingDates(
    closes.filter((c) => heldIds.has(c.securityId)).map((c) => c.date),
    runDate,
  );
  if (!days) return { status: "insufficient_data", summary: `${account.name}: not enough stored prices in the last two weeks to compare two closes.`, figures: {}, alert: null };

  const bySecurity = new Map<string, StoredClose[]>();
  for (const c of closes) bySecurity.set(c.securityId, [...(bySecurity.get(c.securityId) ?? []), c]);
  const priceOn = (securityId: string, date: PlainDate) => {
    const last = (bySecurity.get(securityId) ?? []).filter((c) => compareDates(c.date, date) <= 0).at(-1);
    return last ? { close: last.close, currency: last.currency, date: last.date } : null;
  };
  const foreign = [...new Set(closes.map((c) => c.currency).filter((c) => c !== base))];
  const rates = await deps.ratesBetween(base, foreign, days[0], days[1]);
  const fx = (from: CurrencyCode, to: CurrencyCode, date: PlainDate) => {
    if (to !== base) return null;
    const last = rates.filter((r) => r.quote === from && compareDates(r.date, date) <= 0).at(-1);
    return last ? new Decimal(1).dividedBy(new Decimal(last.rate)) : null;
  };

  const [previous, current] = dailyValues(base, events, days, priceOn, fx);
  if (current!.value === null || previous!.value === null) {
    const missing = [...new Set([...current!.missingPrices, ...previous!.missingPrices])];
    const tickers = await deps.securityTickers(missing);
    return {
      status: "insufficient_data",
      summary: `${account.name}: no price or exchange rate on ${days[1]} or ${days[0]} for ${missing.map((id) => tickers.get(id) ?? "?").join(", ")}, so the total cannot be worked out.`,
      figures: {},
      alert: null,
    };
  }
  const s = summarisePortfolioDay(base, previous!, current!);
  const tickers = await deps.securityTickers(s.movers.map((m) => m.securityId));
  const text = describe(s, tickers);
  const figures = {
    date: s.date,
    previousDate: s.previousDate,
    value: s.value.toString(),
    previousValue: s.previousValue.toString(),
    change: s.change.toString(),
    changeFraction: s.changeFraction?.toString() ?? "",
    costBase: s.costBase.toString(),
    unrealisedGain: s.unrealisedGain.toString(),
  };
  const used = current!.holdings.concat(previous!.holdings).flatMap((h) => (h.price ? [{ securityId: h.securityId, ...h.price }] : []));
  const evidence = [...new Map(used.map((u) => [`${u.securityId}:${u.date}`, u])).values()].map((u) => ({
    ticker: tickers.get(u.securityId) ?? null,
    date: u.date,
    close: u.close.toString(),
    currency: u.currency,
    provider: (bySecurity.get(u.securityId) ?? []).find((c) => c.date === u.date)?.provider ?? "unknown",
  }));
  return {
    status: "summarised",
    summary: `${account.name}: ${text}`,
    figures,
    alert: {
      securityId: null,
      materiality: summaryMateriality(s.changeFraction),
      title: `${account.name} summary for ${s.date}: ${s.change.isNegative() ? "down" : "up"}${s.changeFraction ? ` ${formatPercent(s.changeFraction.abs())}` : ""}`,
      reason: text,
      figures,
      evidence,
    },
  };
}
