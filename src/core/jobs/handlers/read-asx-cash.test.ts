import { describe, expect, it } from "vitest";
import { CashFlowReportError, type CashFlowReportInput } from "@/core/db/repositories/cash-flows";
import type { OrionEvent, ProviderEvent } from "@/core/db/repositories/events";
import { plainDate } from "@/core/finance";
import { ProviderError } from "@/core/marketdata";
import { ASX_CASH_SOURCE, CREDIT_RESERVE, type Announcement, type ListOptions } from "@/core/sources/financial-filings";
import type { JobContext } from "../runner";
import { readAsxCashHandler, SPARE_CREDITS } from "./read-asx-cash";

// Made-up reports of made-up companies.
const ctx = { job: {} as JobContext["job"], step: <T,>(_k: string, fn: () => Promise<T>) => fn() } as JobContext;
const url = (id: string) => `https://financialfilings.com/filings/made-up/interim-quarterly-report/2026/${id}/`;
const arrived = (id: string, heading: string, title = "Quarterly Report"): OrionEvent => ({
  id: `event-${id}`, kind: "announcement", category: "periodic_report", occurredOn: plainDate("2027-01-28"), publishedAt: new Date("2027-01-27T22:00:00Z"), retrievedAt: new Date("2027-01-27T23:00:00Z"),
  title, materiality: "notable", status: "active", source: "financial-filings", sourceDescription: null, url: url(id), details: { exchangeHeading: heading }, manual: false,
  securities: [{ id: "mum", ticker: "MUM", name: "Made-up Mining Limited", exchangeCode: "ASX" }],
});
const listed = (id: string, releasedAt: string, heading = "First Quarter Activities Report | First Quarter Cash Flow Report"): Announcement => ({
  providerId: id, providerCompanyId: 7, companyName: "Made-up Mining Limited", isins: [], title: "Quarterly Report", releasedAt: new Date(releasedAt), typeCode: "IR", typeName: "Interim", categoryName: "Financial", sourceFilingType: heading, documentUrl: null, viewerUrl: url(id), realtime: true,
});
const report = (quarter: string, cash: number, spent: number) => `Appendix 5B Mining exploration entity quarterly cash flow report Quarter ended (“current quarter”) ${quarter}
statement of cash flows $A'000 |1.9|Net cash from / (used in) operating activities|(${spent})|(1)| |2.6|Net cash from / (used in) investing activities|-|-| |3.10|Net cash from / (used in) financing activities|-|-|
|4.1|Cash and cash equivalents at beginning of period|${cash + spent}|1| |4.5|Effect of movement in exchange rates on cash held|-|-| |4.6|Cash and cash equivalents at end of period|${cash}|1|`;

function setup(o: { events?: OrionEvent[]; miner?: boolean; held?: boolean; hasReports?: boolean; listing?: Announcement[]; credits?: number; texts?: Record<string, string>; read?: () => Promise<never>; saved?: string[] } = {}) {
  const stored: ProviderEvent[] = [];
  const saved: CashFlowReportInput[] = [];
  const quarters = new Set(o.saved ?? []);
  const lists: ListOptions[] = [];
  const results: unknown[] = [];
  let remaining = o.credits ?? 400;
  const credits = (charged: number) => ({ monthlyLimit: 500, monthlyRemaining: (remaining -= charged), unit: "credits" as const, charged });
  const handler = readAsxCashHandler({
    apiKey: () => "test-key",
    holder: async () => "user",
    followed: async () => [{ securityId: "mum", held: o.held ?? true, companyId: 7, miner: o.miner ?? true, hasReports: o.hasReports ?? saved.length > 0 }],
    eventsFor: () => ({ between: async () => o.events ?? [] }),
    events: {
      known: async (source, ids) => {
        expect(source).toBe(ASX_CASH_SOURCE);
        return new Set(ids.filter((id) => stored.some((e) => e.externalId === id)));
      },
      record: async (_s, items) => stored.push(...items),
    },
    reportsFor: () => ({
      add: async (input, actor) => {
        expect(actor).toBe("automation");
        if (quarters.has(input.quarterEnded)) throw new CashFlowReportError("already saved");
        quarters.add(input.quarterEnded);
        saved.push(input);
        return { ...input, id: "x" };
      },
    }),
    earlierResults: async () => results,
    creditsRemaining: async () => remaining,
    list: async (_k, options) => {
      lists.push(options);
      return { announcements: o.listing ?? [], nextCursor: null, credits: credits(1), raw: "" };
    },
    read: o.read ?? (async (_k, id) => ({ markdown: (o.texts ?? {})[id] ?? report("31 December 2026", 900, 500), credits: credits(6) })),
    now: () => new Date("2027-01-28T22:10:00Z"),
  });
  const run = async () => {
    const r = (await handler(ctx)) as Record<string, unknown>;
    results.push(r);
    return r;
  };
  return { run, stored, saved, lists };
}

describe("readAsxCashHandler", () => {
  it("saves a new report's figures in whole dollars with their source, once, and says how long the cash lasts", async () => {
    const t = setup({ hasReports: true, events: [arrived("11", "Second Quarter Activities Report | Second Quarter Cash Flow Report"), arrived("12", "Second Quarter Activities Report")] });
    expect(await t.run()).toMatchObject({ waiting: 1, read: 1, creditsRemaining: 394 });
    expect(t.saved[0]).toMatchObject({ securityId: "mum", form: "5B", quarterEnded: "2026-12-31", currency: "AUD", sourceUrl: url("11") });
    expect([t.saved[0]!.cash.toString(), t.saved[0]!.operating.toString()]).toEqual(["900000", "-500000"]);
    expect(t.stored[0]).toMatchObject({ externalId: "11", kind: "public_record", materiality: "material", title: "Cash for about 1.8 more quarters at last quarter's spending", details: { quarters: "1.80", quarterEnded: "2026-12-31" } });
    expect(await t.run()).toMatchObject({ waiting: 0, read: 0 });
  });

  it("looks up the last four quarters of a miner with none saved, and asks once", async () => {
    const texts = { "21": report("31 March 2026", 9000, 500), "22": report("30 June 2026", 8500, 500), "23": report("30 September 2026", 8000, 500), "24": report("31 December 2025", 9500, 500), "25": report("30 September 2025", 9900, 100) };
    const listing = [listed("25", "2025-10-28T22:00:00Z"), listed("24", "2026-01-28T22:00:00Z"), listed("21", "2026-04-28T22:00:00Z"), listed("22", "2026-07-28T22:00:00Z"), listed("23", "2026-10-28T22:00:00Z"), listed("26", "2026-10-29T22:00:00Z", "Quarterly newsletter")];
    const t = setup({ listing, texts });
    expect(await t.run()).toMatchObject({ read: 4, asked: ["mum"], creditsRemaining: 375 });
    expect(t.lists[0]).toMatchObject({ companyId: 7, search: "quarterly" });
    expect(t.saved.map((s) => s.quarterEnded).sort()).toEqual(["2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"]);
    const none = setup({ listing: [] });
    expect(await none.run()).toMatchObject({ read: 0, asked: ["mum"] });
    await none.run();
    expect(none.lists).toHaveLength(1);
  });

  it("spends nothing on companies that do not mine, or near the credits kept back", async () => {
    for (const o of [{ miner: false }, { credits: CREDIT_RESERVE + 20 }, { held: false, credits: SPARE_CREDITS + 20 }]) {
      const t = setup(o);
      await t.run();
      expect(t.lists).toEqual([]);
    }
  });

  it("keeps what was typed in, and pays once for a report it cannot read", async () => {
    const t = setup({ hasReports: true, saved: ["2026-12-31"], events: [arrived("11", "Cash Flow Report"), arrived("13", "Cash Flow Report")], texts: { "13": "A scanned page" } });
    expect(await t.run()).toMatchObject({ read: 0, results: { "11": { status: "already_saved" }, "13": { status: "unreadable" } } });
    expect(t.saved).toEqual([]);
    expect(t.stored.find((e) => e.externalId === "13")).toMatchObject({ materiality: "info", title: "Cash figures not read: No Appendix 4C or 5B was found in this document." });
    expect(await t.run()).toMatchObject({ waiting: 0 });
  });

  it("stops when the provider says to slow down and tries again next time", async () => {
    const t = setup({ hasReports: true, events: [arrived("11", "Cash Flow Report"), arrived("14", "Cash Flow Report")], read: async () => { throw new ProviderError("financial-filings", "rate_limited", "slow"); } });
    expect(await t.run()).toMatchObject({ waiting: 2, read: 0, results: { "11": { status: "failed", reason: "rate_limited" } } });
    expect(t.stored).toEqual([]);
  });
});
