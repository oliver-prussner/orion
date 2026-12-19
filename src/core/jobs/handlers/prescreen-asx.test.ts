import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import { ProviderError } from "@/core/marketdata";
import type { Signal } from "@/core/research/signals";
import { parseFinancials, type FinancialsResponse } from "@/core/sources/financial-filings";
import type { JobContext } from "../runner";
import { ledBy, prescreenAsxHandler, rankSignalled } from "./prescreen-asx";

// Made-up securities, company ids and figures.
const body = parseFinancials(JSON.parse(readFileSync(join(__dirname, "../../sources/financial-filings/fixtures/financials.json"), "utf8")));
const ctx = (day: string) => ({ job: { payload: { day } }, step: <T,>(_k: string, fn: () => Promise<T>) => fn() }) as unknown as JobContext;
const credits = (remaining: number) => ({ monthlyLimit: 500, monthlyRemaining: remaining, unit: "credits" as const, charged: 1 });
const d = plainDate;

function setup(opts: { stored?: Record<number, FinancialsResponse>; remaining?: number; failFetch?: boolean; followed?: string[] } = {}) {
  const fetched: number[] = [];
  const signals: { securityId: string; signal: Signal; reference: string }[] = [];
  const handler = prescreenAsxHandler({
    apiKey: () => "k",
    signalled: async (since) => {
      expect(since).toBe("2026-11-15");
      return [
        { securityId: "s-a", typeCode: "DIRS", occurredOn: d("2026-12-10") },
        { securityId: "s-b", typeCode: "MRQ", occurredOn: d("2026-12-12") },
        { securityId: "s-a", typeCode: "DIRS", occurredOn: d("2026-12-01") },
        { securityId: "s-c", typeCode: "TAR", occurredOn: d("2026-12-15") },
        { securityId: "s-d", typeCode: "DIRS", occurredOn: d("2026-12-16") },
      ];
    },
    companyIds: async (ids) => new Map(ids.map((id) => [id, { "s-a": "11", "s-b": "12", "s-c": "13", "s-d": "14" }[id]!])),
    stored: async (id) => opts.stored?.[id] ?? null,
    fetch: async (_k, id) => {
      if (opts.failFetch) throw new ProviderError("financial-filings", "rate_limited", "HTTP 429");
      fetched.push(id);
      return { financials: { ...body, company_id: id }, credits: credits((opts.remaining ?? 400) - 40 * fetched.length) };
    },
    creditCheck: async () => credits(opts.remaining ?? 400),
    users: async () => ["u1"],
    followed: async () => new Set(opts.followed ?? []),
    ideasFor: () => ({
      pipeline: async () => [],
      recordSignal: async (securityId, signal, reference) => {
        signals.push({ securityId, signal, reference });
        return { recorded: true, openedIdea: true } as never;
      },
    }),
  });
  return { handler, fetched, signals };
}

describe("rankSignalled", () => {
  it("ranks by announcement count, then the latest", () => {
    const out = rankSignalled([
      { securityId: "x", typeCode: "MRQ", occurredOn: d("2026-12-01") },
      { securityId: "y", typeCode: "DIRS", occurredOn: d("2026-12-05") },
      { securityId: "x", typeCode: "DIRS", occurredOn: d("2026-12-03") },
      { securityId: "z", typeCode: "TAR", occurredOn: d("2026-12-09") },
    ]);
    expect(out.map((c) => [c.securityId, c.count, c.latestOn, c.codes])).toEqual([
      ["x", 2, "2026-12-03", ["DIRS", "MRQ"]],
      ["z", 1, "2026-12-09", ["TAR"]],
      ["y", 1, "2026-12-05", ["DIRS"]],
    ]);
    expect(ledBy(out[0]!)).toEqual(["director's dealing and substantial holder change (2 announcements in 35 days)"]);
  });
});

describe("prescreenAsxHandler", () => {
  it("runs on the 20th only", async () => {
    expect(await setup().handler(ctx("2026-12-19"))).toMatchObject({ skipped: expect.stringContaining("20") });
  });

  it("pays for at most two companies, reuses stored statements for free and opens ideas with the pre-screen", async () => {
    const s = setup({ stored: { 13: { ...body, company_id: 13 } } });
    const result = await s.handler(ctx("2026-12-20"));
    // s-a has two announcements; then the most recent: s-d, s-c (stored, free), s-b.
    expect(s.fetched).toEqual([11, 14]);
    expect(s.signals.map((x) => [x.securityId, x.reference])).toEqual([
      ["s-a", "prescreen-asx:FY2025"],
      ["s-d", "prescreen-asx:FY2025"],
      ["s-c", "prescreen-asx:FY2025"],
    ]);
    const first = s.signals[0]!.signal;
    expect(first.kind).toBe("discovery_prescreen");
    expect(first.firstAvailableOn).toBe("2025-08-28");
    expect(first.summary).toContain("6 of 6 factors measured");
    expect(first.summary).toContain("director's dealing (2 announcements in 35 days)");
    expect(first.summary).toContain("Operating margin 20.0%");
    expect(first.summary).toContain("rated about 82% accurate");
    expect(result).toMatchObject({ candidates: 4, fetched: 2, prescreened: 3, recorded: 3, opened: 3, creditsRemaining: 320 });
  });

  it("leaves out followed companies and keeps the credit reserve", async () => {
    const s = setup({ remaining: 180, followed: ["s-a"] });
    const result = await s.handler(ctx("2026-12-20"));
    expect(s.fetched).toEqual([]);
    expect(result).toMatchObject({ candidates: 3, fetched: 0, stopped: "credit reserve" });
  });

  it("stops paid calls for the month on a provider failure", async () => {
    const s = setup({ failFetch: true, stored: { 13: { ...body, company_id: 13 } } });
    const result = await s.handler(ctx("2026-12-20"));
    expect(result).toMatchObject({ fetched: 0, prescreened: 1, stopped: "rate_limited" });
  });
});
