import { readableTitle, withoutRepeats } from "@/core/events/routine";
import type { OrionEvent } from "@/core/db/repositories/events";
import { z } from "zod";
import type { PricesRepository, StoredClose } from "@/core/db/repositories/prices";
import type { ResearchStatus } from "@/core/db/repositories/research";
import type { LatestIntrinsicValue } from "@/core/db/repositories/valuations";
import type { SectorsRepository } from "@/core/db/repositories/sectors";
import type { SecurityMasterRepository, SecurityRow } from "@/core/db/repositories/securities";
import type { WatchlistItemView, WatchlistsRepository } from "@/core/db/repositories/watchlists";
import { assessPrice, plainDate, priceChange, type Decimal } from "@/core/finance";
import { EXCHANGE_CURRENCY, isValidCode, WATCHLIST_EXCHANGES, type WatchlistEntry } from "../import/watchlist-entry";

/** A problem with what the user typed or uploaded, shown to them as it is. */
export class WatchlistInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WatchlistInputError";
  }
}

const price = (label: string) =>
  z
    .string()
    .trim()
    .regex(/^\d+(\.\d+)?$/, `${label} must be a number like 12.34 (no $ or commas).`)
    .refine((v) => Number(v) > 0, `${label} must be more than zero.`)
    .optional();

export const AddItemInput = z
  .object({
    watchlistId: z.uuid(),
    exchange: z.enum(WATCHLIST_EXCHANGES).default("ASX"),
    code: z.string().trim().toUpperCase(),
    securityName: z.string().trim().max(120, "Use at most 120 characters for the name.").optional(),
    note: z.string().trim().max(500, "Keep the note to 500 characters.").optional(),
    entryPrice: price("Entry price"),
    targetPrice: price("Target price"),
  })
  .refine((v) => isValidCode(v.exchange, v.code), { message: "That is not a valid code for the exchange, e.g. BHP on the ASX or MSFT on NASDAQ.", path: ["code"] });
export type AddItemInput = z.infer<typeof AddItemInput>;

export const ItemFieldsInput = z.object({
  id: z.uuid(),
  note: z.string().trim().max(500, "Keep the note to 500 characters.").optional(),
  entryPrice: price("Entry price"),
  targetPrice: price("Target price"),
});
export type ItemFieldsInput = z.infer<typeof ItemFieldsInput>;

/** Recorded as the source of sectors filled from a watchlist file. */
export const SECTOR_SOURCE = "commsec-watchlist-csv";

export interface WatchlistDeps {
  watchlists: WatchlistsRepository;
  securities: SecurityMasterRepository;
  /** When given, sectors in the imported file fill securities that have none (#187). */
  sectors?: Pick<SectorsRepository, "fillMissing">;
}

export interface WatchlistReadDeps {
  watchlists: WatchlistsRepository;
  prices: PricesRepository;
  /** Research status per security id (research store); absent until research is wired in. */
  researchStatus?: (securityIds: readonly string[]) => Promise<Map<string, ResearchStatus>>;
  /** Current thesis statement per security id (research journal). */
  theses?: (securityIds: readonly string[]) => Promise<Map<string, { statement: string; versionNumber: number; health?: "intact" | "watch" | "broken" | null }>>;
  /** Latest saved intrinsic value per security id (valuation store). */
  valuations?: (securityIds: readonly string[]) => Promise<Map<string, LatestIntrinsicValue>>;
}

const toEntry = (input: AddItemInput): WatchlistEntry => ({
  exchange: input.exchange,
  code: input.code,
  name: input.securityName ?? null,
  addedOn: null,
  entryPrice: input.entryPrice ?? null,
  targetPrice: input.targetPrice ?? null,
});

/** The security master's record for an entry, or null when Orion has not seen the code. */
async function findSecurity(deps: WatchlistDeps, entry: WatchlistEntry): Promise<SecurityRow | null> {
  return (await deps.securities.findActive(entry.exchange, [entry.code])).get(entry.code) ?? null;
}

/**
 * The security for an entry, adding it to the security master when Orion has not
 * seen the code yet. A new code needs a company name, recorded as provisional in
 * the audit context, so research, valuation and the portfolio share one record.
 */
async function resolveSecurity(deps: WatchlistDeps, userId: string, entry: WatchlistEntry): Promise<SecurityRow> {
  const found = await findSecurity(deps, entry);
  if (found) return found;
  if (!entry.name) throw new WatchlistInputError(`${entry.code} is not in Orion yet. Add the company name and Orion will create it.`);
  return deps.securities.ensure(
    { exchangeCode: entry.exchange, ticker: entry.code, name: entry.name, type: /\bETF\b/i.test(entry.name) ? "etf" : "stock", currency: EXCHANGE_CURRENCY[entry.exchange] },
    userId,
    "watchlist: provisional name typed or imported by the user",
  );
}

function itemPrices(entry: WatchlistEntry, security: SecurityRow) {
  if (!entry.entryPrice && !entry.targetPrice) return {};
  return { entryPrice: entry.entryPrice, targetPrice: entry.targetPrice, priceCurrency: security.currency };
}

export async function addToWatchlist(deps: WatchlistDeps, userId: string, input: AddItemInput & { note?: string }) {
  const entry = toEntry(input);
  const security = await resolveSecurity(deps, userId, entry);
  const current = await deps.watchlists.listItems(input.watchlistId);
  if (current.some((v) => v.security.id === security.id)) throw new WatchlistInputError(`${input.code} is already on this watchlist.`);
  const item = await deps.watchlists.addItem({ watchlistId: input.watchlistId, securityId: security.id, note: input.note || null, ...itemPrices(entry, security) });
  return { item, security };
}

export interface ImportPreviewRow {
  exchange: string;
  code: string;
  /** The name Orion will show: the security master's, or the one given for a new code. */
  name: string | null;
  newSecurity: boolean;
  addedOn: string | null;
  entryPrice: string | null;
  targetPrice: string | null;
  status: "new" | "already_on_list" | "needs_name";
}

/** What an import would do. Writes nothing. */
export async function previewImport(deps: WatchlistDeps, watchlistId: string, entries: readonly WatchlistEntry[]): Promise<ImportPreviewRow[]> {
  const onList = new Set((await deps.watchlists.listItems(watchlistId)).map((v) => `${v.exchangeCode}:${v.security.ticker}`));
  return Promise.all(
    entries.map(async (e) => {
      const known = await findSecurity(deps, e);
      const status = onList.has(`${e.exchange}:${e.code}`) ? "already_on_list" : known || e.name ? "new" : "needs_name";
      return { exchange: e.exchange, code: e.code, name: known?.name ?? e.name, newSecurity: !known, addedOn: e.addedOn, entryPrice: e.entryPrice, targetPrice: e.targetPrice, status } as const;
    }),
  );
}

/**
 * Adds every entry not already on the list. Refuses the whole import when a new
 * code has no name, so nothing is half-done for that reason. Safe to repeat:
 * entries already on the list are skipped.
 */
export async function importEntries(deps: WatchlistDeps, userId: string, watchlistId: string, entries: readonly WatchlistEntry[], context: string) {
  const preview = await previewImport(deps, watchlistId, entries);
  const unnamed = preview.filter((r) => r.status === "needs_name").map((r) => r.code);
  if (unnamed.length) throw new WatchlistInputError(`Orion does not know ${unnamed.join(", ")} yet. Add the company name after the code and try again.`);
  let added = 0;
  for (const [i, entry] of entries.entries()) {
    if (preview[i]!.status !== "new") continue;
    const security = await resolveSecurity(deps, userId, entry);
    await deps.watchlists.addItem({ watchlistId, securityId: security.id, addedOn: entry.addedOn ?? undefined, ...itemPrices(entry, security) }, context);
    added++;
  }
  let sectorsFilled = 0;
  const withSector = entries.filter((e) => e.sector);
  if (deps.sectors && withSector.length > 0) {
    const items: { securityId: string; sector: NonNullable<WatchlistEntry["sector"]> }[] = [];
    for (const entry of withSector) {
      const security = await findSecurity(deps, entry);
      if (security) items.push({ securityId: security.id, sector: entry.sector! });
    }
    sectorsFilled = await deps.sectors.fillMissing(items, SECTOR_SOURCE);
  }
  return { added, skipped: entries.length - added, sectorsFilled };
}

/** What one watchlist row shows. Prices stay as stored; changes are computed in the finance library. */
export interface WatchlistRowView {
  itemId: string;
  securityId: string;
  ticker: string;
  name: string;
  exchangeCode: string;
  /** An index fund or similar: it has no business to value, so no buy price. */
  isFund: boolean;
  addedOn: string;
  note: string | null;
  entryPrice: string | null;
  targetPrice: string | null;
  priceCurrency: string | null;
  /** null: no price stored yet ("pending"). */
  lastClose: { close: string; date: string; currency: string } | null;
  /** Move since the last close on or before the day it was added; null when either close is missing. */
  sinceAdded: { fraction: Decimal; fromDate: string } | null;
  /** How far the last close is above (+) or below (-) the entry price; null without both. */
  vsEntry: Decimal | null;
  research: ResearchStatus | null;
  /** The current thesis, versioned in the research journal; null when none is written. */
  /** health is null when the thesis has no pillars to check (#191). */
  thesis: { statement: string; versionNumber: number; health: "intact" | "watch" | "broken" | null } | null;
  /** Latest saved valuation version; null when the security has none. */
  valuation: LatestIntrinsicValue | null;
  /** (value - last close) / value; null without both, or when their currencies differ. */
  marginOfSafety: Decimal | null;
}

function change(from: StoredClose | undefined, to: StoredClose | undefined) {
  if (!from || !to || from.currency !== to.currency || from.close.isZero()) return null;
  return { fraction: priceChange(from.close, to.close).fraction, fromDate: from.date };
}

export function buildRows(
  items: readonly WatchlistItemView[],
  latest: Map<string, StoredClose>,
  whenAdded: Map<string, StoredClose>,
  research: Map<string, ResearchStatus> | null,
  theses: Map<string, { statement: string; versionNumber: number; health?: "intact" | "watch" | "broken" | null }> | null = null,
  valuations: Map<string, LatestIntrinsicValue> | null = null,
): WatchlistRowView[] {
  return items.map((v) => {
    const last = latest.get(v.security.id);
    const valuation = valuations?.get(v.security.id) ?? null;
    const marginOfSafety =
      valuation && last && valuation.currency === last.currency && valuation.valuePerShare.isPositive() && last.close.isPositive()
        ? assessPrice(valuation.valuePerShare, last.close, 0).marginOfSafety
        : null;
    const vsEntry = last && v.item.entryPrice && v.item.priceCurrency === last.currency ? priceChange(v.item.entryPrice, last.close).fraction : null;
    return {
      itemId: v.item.id,
      securityId: v.security.id,
      ticker: v.security.ticker,
      name: v.security.name,
      exchangeCode: v.exchangeCode,
      isFund: v.security.type === "etf",
      addedOn: v.item.addedOn,
      note: v.item.note,
      entryPrice: v.item.entryPrice,
      targetPrice: v.item.targetPrice,
      priceCurrency: v.item.priceCurrency,
      lastClose: last ? { close: last.close.toString(), date: last.date, currency: last.currency } : null,
      sinceAdded: change(whenAdded.get(v.item.id), last),
      vsEntry,
      research: research?.get(v.security.id) ?? null,
      thesis: (() => {
        const t = theses?.get(v.security.id);
        return t ? { statement: t.statement, versionNumber: t.versionNumber, health: t.health ?? null } : null;
      })(),
      valuation,
      marginOfSafety,
    };
  });
}

/** The rows of one watchlist with prices from the price store and research status. */
export async function watchlistRows(deps: WatchlistReadDeps, watchlistId: string): Promise<WatchlistRowView[]> {
  const items = await deps.watchlists.listItems(watchlistId);
  if (items.length === 0) return [];
  const ids = [...new Set(items.map((v) => v.security.id))];

  // One price lookup per distinct "added on" date, not per item.
  const byDate = new Map<string, WatchlistItemView[]>();
  for (const v of items) byDate.set(v.item.addedOn, [...(byDate.get(v.item.addedOn) ?? []), v]);
  const [latest, added, research, theses, valuations] = await Promise.all([
    deps.prices.latestCloses(ids),
    Promise.all([...byDate].map(async ([date, group]) => ({ group, closes: await deps.prices.latestCloses([...new Set(group.map((v) => v.security.id))], plainDate(date)) }))),
    deps.researchStatus?.(ids) ?? null,
    deps.theses?.(ids) ?? null,
    deps.valuations?.(ids) ?? null,
  ]);
  const whenAdded = new Map<string, StoredClose>();
  for (const { group, closes } of added) {
    for (const v of group) {
      const close = closes.get(v.security.id);
      if (close) whenAdded.set(v.item.id, close);
    }
  }
  return buildRows(items, latest, whenAdded, research, theses, valuations);
}

/** An announcement or filing about a company on the list, as shown on the Watchlists screen. */
export interface WatchlistEventView {
  id: string;
  title: string;
  occurredOn: string;
  url: string | null;
  /** Plain source name, e.g. "SEC EDGAR 8-K" or "You (manual)". */
  source: string;
  materiality: OrionEvent["materiality"];
  /** Tickers on this list the event is about. */
  tickers: string[];
}

/** How far back the Watchlists screen looks for announcements. */
export const WATCHLIST_EVENTS_DAYS = 30;

/**
 * Splits events (newest first, as eventsRepository.between returns them) into
 * the list's recent events and the newest event per security on the list,
 * preferring one that is not routine. Second copies are left out.
 */
export function watchlistEvents(
  events: readonly OrionEvent[],
  securityIds: readonly string[],
  sourceName: (event: OrionEvent) => string,
): { recent: WatchlistEventView[]; latestBySecurity: Map<string, WatchlistEventView> } {
  const onList = new Set(securityIds);
  const recent: WatchlistEventView[] = [];
  const latestBySecurity = new Map<string, WatchlistEventView>();
  for (const e of withoutRepeats(events)) {
    const linked = e.securities.filter((s) => onList.has(s.id));
    if (linked.length === 0) continue;
    const view: WatchlistEventView = {
      id: e.id,
      title: readableTitle(e),
      occurredOn: e.occurredOn,
      url: e.url,
      source: sourceName(e),
      materiality: e.materiality,
      tickers: linked.map((s) => s.ticker),
    };
    recent.push(view);
    for (const s of linked) {
      // The row shows the newest thing worth reading; routine paperwork only when there is nothing else.
      const shown = latestBySecurity.get(s.id);
      if (!shown || (shown.materiality === "info" && view.materiality !== "info")) latestBySecurity.set(s.id, view);
    }
  }
  return { recent, latestBySecurity };
}

/** Announcements worth showing first, and routine ones (paperwork, grants, small daily figures) to fold away. */
export function splitRoutine(events: readonly WatchlistEventView[]): { main: WatchlistEventView[]; routine: WatchlistEventView[] } {
  return { main: events.filter((e) => e.materiality !== "info"), routine: events.filter((e) => e.materiality === "info") };
}

/** The buy-below price on a watchlist row and where the last close stands against it. */
export interface BuyBelowView {
  readonly price: Decimal;
  readonly currency: string;
  /** "at_or_below": a price to act at; "above": wait; "no_price": no close in the same currency yet. */
  readonly status: "at_or_below" | "above" | "no_price";
  /** How far the last close is above (+) or below (-) the buy-below price; null without a close. */
  readonly gap: Decimal | null;
}

export function buyBelowView(buyBelow: { price: Decimal; currency: string } | null | undefined, lastClose: WatchlistRowView["lastClose"]): BuyBelowView | null {
  if (!buyBelow || !buyBelow.price.isPositive()) return null;
  if (!lastClose || lastClose.currency !== buyBelow.currency) return { price: buyBelow.price, currency: buyBelow.currency, status: "no_price", gap: null };
  const gap = priceChange(buyBelow.price, lastClose.close).fraction;
  return { price: buyBelow.price, currency: buyBelow.currency, status: gap.greaterThan(0) ? "above" : "at_or_below", gap };
}

export const WATCHLIST_SORTS = ["buy-below", "opportunity", "added"] as const;
export type WatchlistSort = (typeof WATCHLIST_SORTS)[number];

export function parseWatchlistSort(value: string | undefined): WatchlistSort {
  return (WATCHLIST_SORTS as readonly string[]).includes(value ?? "") ? (value as WatchlistSort) : "buy-below";
}

/**
 * Orders watchlist rows: as added (unchanged), by opportunity score (highest
 * first, unscored last), or by distance to the buy-below price (furthest below
 * first, then closest above; rows without one last). Ties keep the list order.
 */
export function orderRows(
  rows: readonly WatchlistRowView[],
  sort: WatchlistSort,
  opportunity: ReadonlyMap<string, Decimal | null>,
  buyBelow: ReadonlyMap<string, BuyBelowView>,
): WatchlistRowView[] {
  if (sort === "added") return [...rows];
  const key = (r: WatchlistRowView): Decimal | null => (sort === "opportunity" ? (opportunity.get(r.securityId) ?? null) : (buyBelow.get(r.securityId)?.gap ?? null));
  const direction = sort === "opportunity" ? -1 : 1;
  return rows
    .map((r, i) => ({ r, i, k: key(r) }))
    .sort((a, b) => {
      if (a.k === null || b.k === null) return a.k === b.k ? a.i - b.i : a.k === null ? 1 : -1;
      return a.k.comparedTo(b.k) * direction || a.i - b.i;
    })
    .map((x) => x.r);
}

/** The groups of a list ordered by buy price: at it, waiting for it, without one, and funds, which never have one. Keeps the order given. */
export function groupByBuyPrice(rows: readonly WatchlistRowView[], buyBelow: ReadonlyMap<string, BuyBelowView>): { ready: WatchlistRowView[]; waiting: WatchlistRowView[]; none: WatchlistRowView[]; funds: WatchlistRowView[] } {
  const status = (r: WatchlistRowView) => buyBelow.get(r.securityId)?.status ?? null;
  return {
    ready: rows.filter((r) => status(r) === "at_or_below"),
    waiting: rows.filter((r) => status(r) === "above" || status(r) === "no_price"),
    none: rows.filter((r) => status(r) === null && !r.isFund),
    funds: rows.filter((r) => status(r) === null && r.isFund),
  };
}

/** The line at the right of a row: what the price has to do to reach the buy price. */
export function toBuyPrice(view: BuyBelowView, priceCurrency: string | null): string {
  if (view.gap === null) return priceCurrency === null || priceCurrency === view.currency ? "Price arrives overnight" : `Valued in ${view.currency}, priced in ${priceCurrency}`;
  if (view.status === "at_or_below") return "At your buy price";
  // The gap is measured from the buy price; the fall is measured from today's price: 1 - 1 / (1 + gap).
  const fall = view.gap.dividedBy(view.gap.plus(1)).times(100);
  return fall.lessThan(1) ? "Needs to fall less than 1%" : `Needs to fall ${fall.toFixed(0)}%`;
}
