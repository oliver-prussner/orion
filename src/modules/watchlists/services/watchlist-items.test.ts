import { describe, expect, it, vi } from "vitest";
import type { StoredClose } from "@/core/db/repositories/prices";
import type { SecurityRow } from "@/core/db/repositories/securities";
import type { WatchlistItemView } from "@/core/db/repositories/watchlists";
import { toDecimal, type CurrencyCode, type PlainDate } from "@/core/finance";
import type { WatchlistEntry } from "../import/watchlist-entry";
import { addToWatchlist, AddItemInput, buildRows, buyBelowView, groupByBuyPrice, orderRows, parseWatchlistSort, importEntries, previewImport, splitRoutine, toBuyPrice, watchlistEvents, WatchlistInputError, type WatchlistDeps } from "./watchlist-items";
import type { OrionEvent } from "@/core/db/repositories/events";

// Made-up codes and prices only.
const LIST = "11111111-1111-4111-8111-111111111111";
const security = (ticker: string, name = `${ticker} Ltd`, currency = "AUD"): SecurityRow => ({
  id: `sec-${ticker}`,
  exchangeId: "ex",
  ticker,
  name,
  type: "stock",
  currency,
  isin: null,
  status: "active",
  listedOn: null,
  delistedOn: null,
  successorId: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
});

function view(ticker: string, item: Partial<WatchlistItemView["item"]> = {}): WatchlistItemView {
  return {
    item: { id: `item-${ticker}`, userId: "u", watchlistId: LIST, securityId: `sec-${ticker}`, note: null, addedOn: "2026-11-02", entryPrice: null, targetPrice: null, priceCurrency: null, createdAt: new Date(0), updatedAt: new Date(0), ...item },
    security: security(ticker),
    exchangeCode: "ASX",
  };
}

const close = (ticker: string, date: string, value: string, currency = "AUD"): [string, StoredClose] => [
  `sec-${ticker}`,
  { securityId: `sec-${ticker}`, date: date as PlainDate, close: toDecimal(value), currency: currency as CurrencyCode, provider: "p" },
];

function deps(known: SecurityRow[], items: WatchlistItemView[] = []) {
  const ensure = vi.fn(async (input: { exchangeCode: string; ticker: string; name: string; type: string; currency: string }) => ({ ...security(input.ticker, input.name, input.currency), type: input.type as SecurityRow["type"] }));
  const addItem = vi.fn(async (input: object) => ({ id: "new", ...input }));
  const d = {
    securities: { findActive: async (_ex: string, codes: readonly string[]) => new Map(known.filter((s) => codes.includes(s.ticker)).map((s) => [s.ticker, s])), ensure },
    watchlists: { listItems: async () => items, addItem },
  } as unknown as WatchlistDeps;
  return { d, ensure, addItem };
}

const entry = (code: string, extra: Partial<WatchlistEntry> = {}): WatchlistEntry => ({ exchange: "ASX", code, name: null, addedOn: null, entryPrice: null, targetPrice: null, ...extra });

describe("AddItemInput", () => {
  it("upper-cases the code and checks it against the exchange", () => {
    expect(AddItemInput.parse({ watchlistId: LIST, code: " bhp " }).code).toBe("BHP");
    expect(AddItemInput.safeParse({ watchlistId: LIST, code: "BHP.AX" }).success).toBe(false);
    expect(AddItemInput.safeParse({ watchlistId: LIST, exchange: "NASDAQ", code: "msft" }).success).toBe(true);
    expect(AddItemInput.safeParse({ watchlistId: LIST, code: "AAA", entryPrice: "$1" }).success).toBe(false);
    expect(AddItemInput.safeParse({ watchlistId: LIST, code: "AAA", entryPrice: "0" }).success).toBe(false);
  });
});

describe("addToWatchlist", () => {
  it("adds a known security with an entry price in its currency", async () => {
    const { d, ensure, addItem } = deps([security("AAA")]);
    await addToWatchlist(d, "u", AddItemInput.parse({ watchlistId: LIST, code: "AAA", note: "Copper", entryPrice: "35.13" }));
    expect(ensure).not.toHaveBeenCalled();
    expect(addItem).toHaveBeenCalledWith({ watchlistId: LIST, securityId: "sec-AAA", note: "Copper", entryPrice: "35.13", targetPrice: null, priceCurrency: "AUD" });
  });

  it("needs a name for a new code, then creates it on the right exchange and currency", async () => {
    const { d, ensure } = deps([]);
    await expect(addToWatchlist(d, "u", AddItemInput.parse({ watchlistId: LIST, code: "ZZZ" }))).rejects.toThrow(WatchlistInputError);
    const { security: created } = await addToWatchlist(d, "u", AddItemInput.parse({ watchlistId: LIST, exchange: "NASDAQ", code: "ZZZ", securityName: "Zed Inc" }));
    expect(ensure).toHaveBeenCalledWith(expect.objectContaining({ exchangeCode: "NASDAQ", currency: "USD", type: "stock" }), "u", expect.any(String));
    expect(created.currency).toBe("USD");
    await addToWatchlist(d, "u", AddItemInput.parse({ watchlistId: LIST, code: "EEE", securityName: "Example Shares ETF" }));
    expect(ensure).toHaveBeenLastCalledWith(expect.objectContaining({ type: "etf" }), "u", expect.any(String));
  });

  it("refuses a security already on the list", async () => {
    const { d } = deps([security("AAA")], [view("AAA")]);
    await expect(addToWatchlist(d, "u", AddItemInput.parse({ watchlistId: LIST, code: "AAA" }))).rejects.toThrow("already on this watchlist");
  });
});

describe("import", () => {
  it("previews new, already-listed and unnamed codes without writing", async () => {
    const { d, addItem, ensure } = deps([security("AAA"), security("BBB")], [view("BBB")]);
    const rows = await previewImport(d, LIST, [entry("AAA"), entry("BBB"), entry("CCC"), entry("DDD", { name: "Dee Ltd" })]);
    expect(rows.map((r) => [r.code, r.status, r.newSecurity])).toEqual([
      ["AAA", "new", false],
      ["BBB", "already_on_list", false],
      ["CCC", "needs_name", true],
      ["DDD", "new", true],
    ]);
    expect(addItem).not.toHaveBeenCalled();
    expect(ensure).not.toHaveBeenCalled();
  });

  it("refuses the whole import when a new code has no name", async () => {
    const { d, addItem } = deps([security("AAA")]);
    await expect(importEntries(d, "u", LIST, [entry("AAA"), entry("CCC")], "test")).rejects.toThrow("Orion does not know CCC yet");
    expect(addItem).not.toHaveBeenCalled();
  });

  it("adds new entries with their date added and prices, skipping those already listed", async () => {
    const { d, addItem } = deps([security("AAA"), security("BBB")], [view("BBB")]);
    const result = await importEntries(d, "u", LIST, [entry("AAA", { addedOn: "2026-10-28", entryPrice: "2.10" }), entry("BBB")], "import x.csv");
    expect(result).toEqual({ added: 1, skipped: 1, sectorsFilled: 0 });
    expect(addItem).toHaveBeenCalledWith({ watchlistId: LIST, securityId: "sec-AAA", addedOn: "2026-10-28", entryPrice: "2.10", targetPrice: null, priceCurrency: "AUD" }, "import x.csv");
  });

  it("passes the file's sectors, including for entries already listed, to fill missing sectors (#187)", async () => {
    const { d } = deps([security("AAA"), security("BBB")], [view("BBB")]);
    const fillMissing = vi.fn(async (items: readonly object[]) => items.length);
    const result = await importEntries({ ...d, sectors: { fillMissing } }, "u", LIST, [entry("AAA", { sector: "Materials" }), entry("BBB", { sector: "Health Care" }), entry("CCC", { name: "C", sector: null })], "x.csv");
    expect(result.sectorsFilled).toBe(2);
    expect(fillMissing).toHaveBeenCalledWith(
      [
        { securityId: "sec-AAA", sector: "Materials" },
        { securityId: "sec-BBB", sector: "Health Care" },
      ],
      "commsec-watchlist-csv",
    );
  });
});

const valuation = (value: string, currency = "AUD") => ({
  securityId: "sec-AAA",
  versionId: "val-1",
  versionNumber: 3,
  valuePerShare: toDecimal(value),
  low: toDecimal("1.50"),
  high: toDecimal("2.50"),
  currency: currency as CurrencyCode,
  asOf: "2026-12-01" as PlainDate,
});

describe("buildRows", () => {
  it("shows the latest valuation and the margin of safety against the last close (hand-checked)", () => {
    // Value 2.00, last close 1.55: (2.00 - 1.55) / 2.00 = 22.50%. Value 1.24: (1.24 - 1.55) / 1.24 = -25.00%.
    const latest = new Map([close("AAA", "2026-12-15", "1.55")]);
    const [row] = buildRows([view("AAA")], latest, new Map(), null, null, new Map([["sec-AAA", valuation("2.00")]]));
    expect(row!.valuation).toMatchObject({ versionId: "val-1", versionNumber: 3 });
    expect(row!.marginOfSafety!.times(100).toFixed(2)).toBe("22.50");
    expect(buildRows([view("AAA")], latest, new Map(), null, null, new Map([["sec-AAA", valuation("1.24")]]))[0]!.marginOfSafety!.times(100).toFixed(2)).toBe("-25.00");
  });

  it("leaves the margin of safety empty without a price or across currencies", () => {
    const valued = new Map([["sec-AAA", valuation("2.00")]]);
    expect(buildRows([view("AAA")], new Map(), new Map(), null, null, valued)[0]).toMatchObject({ marginOfSafety: null, valuation: { versionNumber: 3 } });
    expect(buildRows([view("AAA")], new Map([close("AAA", "2026-12-15", "1.55", "USD")]), new Map(), null, null, valued)[0]!.marginOfSafety).toBeNull();
  });

  it("leaves prices pending when none are stored", () => {
    const [row] = buildRows([view("AAA")], new Map(), new Map(), null);
    expect(row).toMatchObject({ ticker: "AAA", lastClose: null, sinceAdded: null, vsEntry: null, addedOn: "2026-11-02", research: null, thesis: null, valuation: null, marginOfSafety: null });
  });

  it("measures the move since added and against the entry price (hand-checked)", () => {
    // Added at 1.10, now 1.55: +40.91%. Entry 2.00, now 1.55: -22.50%.
    const [row] = buildRows(
      [view("AAA", { entryPrice: "2.00", priceCurrency: "AUD" })],
      new Map([close("AAA", "2026-12-15", "1.55")]),
      new Map([["item-AAA", close("AAA", "2026-11-02", "1.10")[1]]]),
      new Map([["sec-AAA", { status: "draft", versionId: "v1" }]]),
      new Map([["sec-AAA", { statement: "Margins recover as volumes return.", versionNumber: 2, health: null }]]),
    );
    expect(row!.lastClose).toEqual({ close: "1.55", date: "2026-12-15", currency: "AUD" });
    expect(row!.sinceAdded!.fraction.times(100).toFixed(2)).toBe("40.91");
    expect(row!.vsEntry!.times(100).toFixed(2)).toBe("-22.50");
    expect(row!.research).toEqual({ status: "draft", versionId: "v1" });
    expect(row!.thesis).toEqual({ statement: "Margins recover as volumes return.", versionNumber: 2, health: null });
  });

  it("shows no change across currencies or from a zero close", () => {
    const latest = new Map([close("AAA", "2026-12-15", "1.55")]);
    expect(buildRows([view("AAA")], latest, new Map([["item-AAA", close("AAA", "2026-11-02", "1.10", "USD")[1]]]), null)[0]!.sinceAdded).toBeNull();
    expect(buildRows([view("AAA")], latest, new Map([["item-AAA", close("AAA", "2026-11-02", "0")[1]]]), null)[0]!.sinceAdded).toBeNull();
    expect(buildRows([view("AAA", { entryPrice: "2", priceCurrency: "USD" })], latest, new Map(), null)[0]!.vsEntry).toBeNull();
  });
});

describe("watchlistEvents", () => {
  const sec = (id: string, ticker: string) => ({ id, ticker, name: ticker, exchangeCode: "ASX" });
  const event = (id: string, occurredOn: string, securities: ReturnType<typeof sec>[], manual = false): OrionEvent => ({
    id,
    kind: "announcement",
    category: "other",
    occurredOn: occurredOn as PlainDate,
    publishedAt: null,
    retrievedAt: new Date("2026-12-19T00:00:00Z"),
    title: `Event ${id}`,
    materiality: "notable",
    status: "active",
    source: manual ? "manual" : "sec-edgar",
    sourceDescription: null,
    url: null,
    details: {},
    manual,
    securities,
  });

  it("shows the newest event worth reading per security, and folds routine ones away", () => {
    const routine: OrionEvent = { ...event("r1", "2026-12-18", [sec("a", "AAA")]), materiality: "info", title: "4: Smith Jo (director) grant", details: { form: "4" } };
    const only: OrionEvent = { ...event("r2", "2026-12-18", [sec("b", "BBB")]), materiality: "info" };
    const { recent, latestBySecurity } = watchlistEvents([routine, only, event("e1", "2026-12-17", [sec("a", "AAA")])], ["a", "b"], (e) => e.source);
    expect(latestBySecurity.get("a")?.id).toBe("e1");
    expect(latestBySecurity.get("b")?.id).toBe("r2");
    const { main, routine: folded } = splitRoutine(recent);
    expect(main.map((e) => e.id)).toEqual(["e1"]);
    expect(folded.map((e) => e.title)).toEqual(["Smith Jo (director) grant", "Event r2"]);
  });

  it("keeps events about the list, newest per security, and names only listed tickers", () => {
    const events = [
      event("e1", "2026-12-18", [sec("a", "AAA"), sec("x", "XXX")]),
      event("e2", "2026-12-17", [sec("a", "AAA")]),
      event("e3", "2026-12-16", [sec("x", "XXX")]),
      event("e4", "2026-12-15", [sec("b", "BBB")], true),
    ];
    const { recent, latestBySecurity } = watchlistEvents(events, ["a", "b"], (e) => (e.manual ? "You" : e.source));
    expect(recent.map((e) => e.id)).toEqual(["e1", "e2", "e4"]);
    expect(recent[0]!.tickers).toEqual(["AAA"]);
    expect(latestBySecurity.get("a")!.id).toBe("e1");
    expect(latestBySecurity.get("b")!.source).toBe("You");
    expect(latestBySecurity.has("x")).toBe(false);
  });

  it("returns nothing for no events", () => {
    const { recent, latestBySecurity } = watchlistEvents([], ["a"], () => "");
    expect(recent).toEqual([]);
    expect(latestBySecurity.size).toBe(0);
  });
});

describe("buyBelowView", () => {
  const b = { price: toDecimal("9.20"), currency: "AUD" };
  const close = (c: string, currency = "AUD") => ({ close: c, date: "2026-12-19", currency });
  it("says where the last close stands against the buy-below price", () => {
    const above = buyBelowView(b, close("10.12"));
    expect([above?.status, above?.gap?.toString()]).toEqual(["above", "0.1"]);
    expect(buyBelowView(b, close("9.20"))?.status).toBe("at_or_below");
    expect(buyBelowView(b, close("8.28"))?.gap?.toString()).toBe("-0.1");
  });
  it("does not compare across currencies or without a price, and shows nothing without a buy-below price", () => {
    expect(buyBelowView(b, close("10", "USD"))).toMatchObject({ status: "no_price", gap: null });
    expect(buyBelowView(b, null)?.status).toBe("no_price");
    expect(buyBelowView(null, close("10"))).toBeNull();
  });
});

describe("toBuyPrice", () => {
  const v = (status: "at_or_below" | "above" | "no_price", gap: string | null) => ({ price: toDecimal("8"), currency: "AUD", status, gap: gap === null ? null : toDecimal(gap) });
  it("measures the fall from today's price", () => {
    // Buy at 8, now 10: 25% above the buy price, a fall of 20%.
    expect(toBuyPrice(v("above", "0.25"), "AUD")).toBe("Needs to fall 20%");
    expect(toBuyPrice(v("above", "0.005"), "AUD")).toBe("Needs to fall less than 1%");
    expect(toBuyPrice(v("at_or_below", "-0.1"), "AUD")).toBe("At your buy price");
    expect(toBuyPrice(v("no_price", null), null)).toBe("Price arrives overnight");
    expect(toBuyPrice(v("no_price", null), "USD")).toBe("Valued in AUD, priced in USD");
  });
});

describe("orderRows", () => {
  const rows = buildRows([view("AAA"), view("BBB"), view("CCC"), view("DDD")], new Map(), new Map(), null);
  const b = (status: "at_or_below" | "above", gap: string) => ({ price: toDecimal("1"), currency: "AUD", status, gap: toDecimal(gap) });
  const buyBelow = new Map([
    ["sec-AAA", b("above", "0.2")],
    ["sec-BBB", b("at_or_below", "-0.1")],
    ["sec-DDD", b("above", "0.05")],
  ]);
  const opportunity = new Map([
    ["sec-AAA", toDecimal("60")],
    ["sec-BBB", null],
    ["sec-CCC", toDecimal("72.5")],
    ["sec-DDD", toDecimal("60")],
  ]);
  const tickers = (sort: Parameters<typeof orderRows>[1]) => orderRows(rows, sort, opportunity, buyBelow).map((r) => r.ticker);

  it("keeps the list order, or sorts by opportunity (unscored last) or by distance to the buy-below price", () => {
    expect(tickers("added")).toEqual(["AAA", "BBB", "CCC", "DDD"]);
    expect(tickers("opportunity")).toEqual(["CCC", "AAA", "DDD", "BBB"]);
    expect(tickers("buy-below")).toEqual(["BBB", "DDD", "AAA", "CCC"]);
  });

  it("groups by buy price and reads the sort from the address", () => {
    const g = groupByBuyPrice(orderRows(rows, "buy-below", opportunity, buyBelow), buyBelow);
    expect([g.ready, g.waiting, g.none].map((list) => list.map((r) => r.ticker))).toEqual([["BBB"], ["DDD", "AAA"], ["CCC"]]);
    // A fund has no business to value, so it is not "waiting" for a buy price.
    const withFund = groupByBuyPrice([...rows, ...buildRows([{ ...view("FND"), security: { ...security("FND"), type: "etf" } }], new Map(), new Map(), null)], buyBelow);
    expect([withFund.none, withFund.funds].map((list) => list.map((r) => r.ticker))).toEqual([["CCC"], ["FND"]]);
    expect([parseWatchlistSort("opportunity"), parseWatchlistSort("nope"), parseWatchlistSort(undefined)]).toEqual(["opportunity", "buy-below", "buy-below"]);
  });
});
