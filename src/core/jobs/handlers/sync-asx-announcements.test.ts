import { describe, expect, it } from "vitest";
import type { ProviderEvent } from "@/core/db/repositories/events";
import { ProviderError } from "@/core/marketdata";
import type { Announcement, FilingsPage, ListOptions } from "@/core/sources/financial-filings";
import type { JobContext } from "../runner";
import { syncAsxAnnouncementsHandler, unmatchedSymbol } from "./sync-asx-announcements";

// Made-up companies and announcements. 2026-12-18 00:30 UTC is Friday 11:30 in Sydney.
const NOW = new Date("2026-12-18T00:30:00Z");
const ctx = { job: {} as JobContext["job"], step: <T,>(_k: string, fn: () => Promise<T>) => fn() } as JobContext;
const credits = (remaining: number) => ({ monthlyLimit: 500, monthlyRemaining: remaining, unit: "credits" as const, charged: 1 });
const ann = (id: string, companyId: number, code: string, at: string): Announcement => ({
  providerId: id, providerCompanyId: companyId, companyName: "X", isins: [], title: `Made-up ${code}`, releasedAt: new Date(at), typeCode: code, typeName: code, categoryName: "c", sourceFilingType: null,
  documentUrl: "https://cdn.example.com/a.pdf", viewerUrl: null, realtime: true,
});

function setup(opts: {
  symbols: Record<string, string | null>;
  pages: FilingsPage[];
  resolveTo?: Record<string, number | null>;
  latest?: Date | null;
  readTo?: Date;
  remaining?: number | null;
  candidates?: { known: Record<string, string>; added: string[] };
}) {
  const symbols = { ...opts.symbols };
  const recorded: ProviderEvent[][] = [];
  const listed: ListOptions[] = [];
  const resolved: string[] = [];
  let page = 0;
  const handler = syncAsxAnnouncementsHandler({
    apiKey: () => "test-key",
    now: () => NOW,
    lastReadTo: async () => opts.readTo ?? null,
    creditsRemaining: async () => (opts.remaining === undefined ? 400 : opts.remaining),
    list: async (_k, o) => {
      listed.push(o);
      return opts.pages[page++]!;
    },
    resolve: async (_k, ticker) => {
      resolved.push(ticker);
      const id = opts.resolveTo?.[ticker] ?? null;
      return { company: id ? { id, name: ticker, isins: [] } : null, credits: credits(400) };
    },
    statements: {
      syncTargets: async () => Object.entries(symbols).map(([ticker, symbol]) => ({ securityId: `id-${ticker}`, ticker, exchangeCode: "ASX", symbol, held: true, latestAnnualPeriodEnd: null, lastRetrievedAt: null })),
      recordSymbol: async (securityId, _p, symbol) => {
        symbols[securityId.slice(3)] = symbol;
      },
    },
    events: {
      record: async (_s, items) => {
        recorded.push([...items]);
        return items.length;
      },
      latestPublishedAt: async () => opts.latest ?? null,
    },
    candidates: opts.candidates && {
      known: async (ids) => new Map(ids.flatMap((id) => (opts.candidates!.known[id] ? [[id, opts.candidates!.known[id]!] as const] : []))),
      add: async (code, _name, companyId) => {
        opts.candidates!.added.push(`${code}:${companyId}`);
        return `new-${code}`;
      },
    },
  });
  return { handler, symbols, recorded, listed, resolved };
}

describe("syncAsxAnnouncementsHandler", () => {
  it("resolves companies once, lists from the last stored release and records tracked announcements", async () => {
    const s = setup({
      symbols: { AAA: "1001", BBB: null, CCC: null },
      resolveTo: { BBB: 1002 },
      latest: new Date("2026-12-17T23:00:00Z"),
      pages: [
        { announcements: [ann("1", 1001, "ER", "2026-12-17T23:10:00Z"), ann("2", 9999, "DIRS", "2026-12-17T23:20:00Z")], nextCursor: "c2", credits: credits(399), raw: "" },
        { announcements: [ann("3", 1002, "DIRS", "2026-12-18T00:05:00Z")], nextCursor: null, credits: credits(398), raw: "" },
      ],
    });
    const result = await s.handler(ctx);
    expect(s.resolved).toEqual(["BBB", "CCC"]);
    expect(s.symbols).toEqual({ AAA: "1001", BBB: "1002", CCC: unmatchedSymbol("CCC") });
    expect(s.listed[0]).toMatchObject({ countries: ["AU"], releasedFrom: new Date("2026-12-17T22:59:00Z"), cursor: undefined });
    expect(s.listed[1]).toMatchObject({ cursor: "c2" });
    expect(s.recorded[0]!.map((e) => [e.externalId, e.kind, e.category, e.materiality, e.occurredOn, e.securityIds])).toEqual([
      ["1", "announcement", "results", "material", "2026-12-18", ["id-AAA"]],
      ["3", "insider_trade", "ownership", "material", "2026-12-18", ["id-BBB"]],
    ]);
    expect(result).toMatchObject({ status: "stored", resolved: 2, pages: 2, matched: 2, added: 2, creditsRemaining: 398, complete: true, readTo: "2026-12-18T00:05:00.000Z" });
  });

  it("stops at the credit reserve and outside the planned hours", async () => {
    const s = setup({ symbols: { AAA: "1001" }, pages: [{ announcements: [], nextCursor: "c2", credits: credits(100), raw: "" }] });
    expect(await s.handler(ctx)).toMatchObject({ status: "stored", pages: 1, complete: false });
    const night = syncAsxAnnouncementsHandler({ apiKey: () => "k", now: () => new Date("2026-12-18T12:00:00Z") } as never);
    expect(await night(ctx)).toMatchObject({ status: "skipped" });
  });

  it("spends nothing below the reserve, and afterwards catches up from the last stored release", async () => {
    const low = setup({ symbols: { AAA: "1001", BBB: null }, pages: [], remaining: 19 });
    expect(await low.handler(ctx)).toEqual({ status: "failed", reason: "out_of_credits", detail: "Only 19 of 500 credits left this month; keeping 100 in reserve." });
    expect([low.resolved, low.listed]).toEqual([[], []]);
    const page = { announcements: [], nextCursor: null, credits: credits(399), raw: "" };
    const paused = setup({ symbols: { AAA: "1001" }, latest: new Date("2026-11-20T00:00:00Z"), pages: [page] });
    await paused.handler(ctx);
    expect(paused.listed[0]!.releasedFrom).toEqual(new Date("2026-11-19T23:59:00Z"));
    const long = setup({ symbols: { AAA: "1001" }, latest: new Date("2026-10-01T00:00:00Z"), pages: [page] });
    await long.handler(ctx);
    expect(long.listed[0]!.releasedFrom).toEqual(new Date("2026-11-03T00:30:00Z"));
  });

  it("goes on from where it stopped reading when none of what it read was kept", async () => {
    const others = { announcements: [ann("1", 9999, "ER", "2026-12-17T01:00:00Z"), ann("2", 9999, "ER", "2026-12-17T02:00:00Z")], nextCursor: "more", credits: credits(100), raw: "" };
    const first = setup({ symbols: { AAA: "1001" }, latest: new Date("2026-12-16T00:00:00Z"), pages: [others] });
    expect(await first.handler(ctx)).toMatchObject({ matched: 0, complete: false, readTo: "2026-12-17T02:00:00.000Z" });
    const next = setup({ symbols: { AAA: "1001" }, latest: new Date("2026-12-16T00:00:00Z"), readTo: new Date("2026-12-17T02:00:00Z"), pages: [{ announcements: [], nextCursor: null, credits: credits(399), raw: "" }] });
    // Nothing new: the place is kept, not moved to now, because the provider can add filings late.
    expect(await next.handler(ctx)).toMatchObject({ complete: true, readTo: "2026-12-17T02:00:00.000Z" });
    expect(next.listed[0]!.releasedFrom).toEqual(new Date("2026-12-17T01:59:00Z"));
  });

  it("skips without a key and reports provider failures plainly", async () => {
    const s = setup({ symbols: { AAA: "1001" }, pages: [] });
    const noKey = syncAsxAnnouncementsHandler({ apiKey: () => "", now: () => NOW } as never);
    expect(await noKey(ctx)).toEqual({ status: "skipped", reason: "FINANCIAL_FILINGS_API_KEY is not set" });
    const failing = setup({ symbols: { AAA: "1001" }, pages: [] });
    (failing as { handler: unknown }).handler = syncAsxAnnouncementsHandler({
      apiKey: () => "k",
      now: () => NOW,
      lastReadTo: async () => null,
      creditsRemaining: async () => 400,
      list: async () => {
        throw new ProviderError("financial-filings", "unauthorised", "HTTP 401");
      },
      resolve: async () => ({ company: null, credits: credits(400) }),
      statements: { syncTargets: async () => [{ securityId: "id-AAA", ticker: "AAA", exchangeCode: "ASX", symbol: "1001", held: true, latestAnnualPeriodEnd: null, lastRetrievedAt: null }], recordSymbol: async () => {} },
      events: { record: async () => 0, latestPublishedAt: async () => null },
    });
    expect(await failing.handler(ctx)).toEqual({ status: "failed", reason: "unauthorised" });
    expect(s.recorded).toEqual([]);
  });

  it("adds untracked companies from director, substantial-holder and takeover announcements once the ticker lookup confirms them", async () => {
    const withIsin = (a: Announcement, isins: string[]) => ({ ...a, isins });
    const candidates = { known: { "3003": "id-KNOWN" }, added: [] as string[] };
    const s = setup({
      symbols: { AAA: "1001" },
      resolveTo: { NEW: 2002, ODD: 7777 },
      candidates,
      pages: [
        {
          announcements: [
            withIsin(ann("10", 2002, "DIRS", "2026-12-18T00:01:00Z"), ["AU000000NEW5"]),
            withIsin(ann("11", 2002, "MRQ", "2026-12-18T00:02:00Z"), ["AU000000NEW5"]),
            withIsin(ann("12", 3003, "TAR", "2026-12-18T00:03:00Z"), ["AU000000KNW1"]),
            withIsin(ann("13", 4004, "DIRS", "2026-12-18T00:04:00Z"), ["AU000000ODD2"]),
            withIsin(ann("14", 5005, "ER", "2026-12-18T00:05:00Z"), ["AU000000ERS3"]),
            ann("15", 6006, "DIRS", "2026-12-18T00:06:00Z"),
          ],
          nextCursor: null,
          credits: credits(390),
          raw: "",
        },
      ],
    });
    const result = await s.handler(ctx);
    // NEW is confirmed (same id) and added once; ODD resolves to another company, so nothing is created; ER is not a signal kind; no ISIN, no lookup.
    expect(s.resolved).toEqual(["NEW", "ODD"]);
    expect(candidates.added).toEqual(["NEW:2002"]);
    expect(s.recorded[0]!.map((e) => [e.externalId, e.securityIds])).toEqual([
      ["10", ["new-NEW"]],
      ["11", ["new-NEW"]],
      ["12", ["id-KNOWN"]],
    ]);
    expect(result).toMatchObject({ status: "stored", matched: 3, newCompanies: 2 });
  });
});
