import { describe, expect, it } from "vitest";
import type { OrionEvent, ProviderEvent } from "@/core/db/repositories/events";
import { plainDate } from "@/core/finance";
import { ProviderError } from "@/core/marketdata";
import { CREDIT_RESERVE } from "@/core/sources/financial-filings";
import type { JobContext } from "../runner";
import { ASX_NOTICES_SOURCE, NoticeDetails } from "@/core/sources/financial-filings";
import { readAsxNoticesHandler } from "./read-asx-notices";

// Made-up notices of a made-up company.
const ctx = { job: {} as JobContext["job"], step: <T,>(_k: string, fn: () => Promise<T>) => fn() } as JobContext;
const announcement = (id: string, typeCode: string, title: string): OrionEvent => ({
  id: `event-${id}`,
  kind: typeCode === "DIRS" ? "insider_trade" : "announcement",
  category: "ownership",
  occurredOn: plainDate("2026-12-23"),
  publishedAt: new Date("2026-12-23T02:00:00Z"),
  retrievedAt: new Date("2026-12-23T03:00:00Z"),
  title,
  materiality: "material",
  status: "active",
  source: "financial-filings",
  sourceDescription: null,
  url: `https://financialfilings.com/filings/made-up-mining/notice/2026/${id}/`,
  details: { typeCode, exchangeHeading: null },
  manual: false,
  securities: [{ id: "sec-mum", ticker: "MUM", name: "Made-up Mining Limited", exchangeCode: "ASX" }],
});
const bought = `Appendix 3Y
Name of Director Alex Example Date of last notice 1 July 2026 Class Ordinary shares Number acquired 10,000 Number disposed Nil Value/Consideration $36,500 No. of securities held after change 20,000 Nature of change On-market trade
Part 2`;
const holder = (name: string) => `Chapter 6C body name MADE-UP MINING LTD (MUM) ACN/ARSN/APFRN 123 456 789 1. Details of substantial holder Name ${name} ACN/ARSN/APFRN N/A Became substantial holder on 22/12/2026
|Class of securities|Person's votes|Voting power|
|---|---|---|
|Ordinary|20,000,000|5.68%|`;
const texts: Record<string, string> = { "101": bought, "102": holder("SAMPLE PARTNERS PTY LTD"), "103": holder("BLACKROCK INC"), "104": "Scanned page", "106": bought };
const list = [
  announcement("101", "DIRS", "Change of Director's Interest Notice"),
  announcement("102", "MRQ", "Becoming a substantial holder"),
  announcement("103", "MRQ", "Becoming a substantial holder"),
  announcement("104", "DIRS", "Appendix 3Y"),
  announcement("105", "DIRS", "Final Director's Interest Notice"),
  announcement("106", "DIRS", "Change of Director's Interest Notice"),
];

function setup(o: { credits?: number; events?: OrionEvent[]; read?: () => Promise<never> } = {}) {
  const stored: ProviderEvent[] = [];
  const read: string[] = [];
  let remaining = o.credits ?? 300;
  const handler = readAsxNoticesHandler({
    apiKey: () => "test-key",
    holder: async () => "user",
    followed: async () => ["sec-mum"],
    eventsFor: () => ({ between: async () => o.events ?? list }),
    events: {
      known: async (source, ids) => {
        expect(source).toBe(ASX_NOTICES_SOURCE);
        return new Set(ids.filter((id) => stored.some((e) => e.externalId === id)));
      },
      record: async (_s, items) => stored.push(...items),
    },
    creditsRemaining: async () => remaining,
    read:
      o.read ??
      (async (_key, id) => {
        read.push(id);
        remaining -= 6;
        return { markdown: texts[id]!, credits: { monthlyLimit: 500, monthlyRemaining: remaining, unit: "credits", charged: 6 } };
      }),
    now: () => new Date("2026-12-24T22:00:00Z"),
  });
  return { handler, stored, read };
}

describe("readAsxNoticesHandler", () => {
  it("reads four notices a run, each once, and stores what they say", async () => {
    const { handler, stored, read } = setup();
    expect(await handler(ctx)).toMatchObject({ waiting: 5, read: 4, creditsRemaining: 276 });
    expect(await handler(ctx)).toMatchObject({ waiting: 1, read: 1 });
    expect(await handler(ctx)).toEqual({ status: "done", waiting: 0, read: 0 });
    expect(read).toEqual(["101", "102", "103", "104", "106"]);
    expect(stored.slice(0, 4).map((e) => [e.title, e.materiality])).toEqual([
      ["Alex Example bought A$36,500 of shares on market", "notable"],
      ["SAMPLE PARTNERS PTY LTD holds 5.68% (new substantial holder)", "notable"],
      ["BLACKROCK INC holds 5.68% (new substantial holder)", "info"],
      ["Director's interest notice not read: not an Appendix 3Y", "info"],
    ]);
    for (const e of stored) expect(NoticeDetails.safeParse(e.details).success).toBe(true);
    expect(stored[1]!.details).toMatchObject({ holding: { sameCompany: true, passive: false } });
  });

  it("never spends the reserve", async () => {
    const { handler, read } = setup({ credits: CREDIT_RESERVE + 11 });
    expect(await handler(ctx)).toMatchObject({ waiting: 5, read: 1 });
    expect(read).toHaveLength(1);
  });

  it("marks a notice about another company so it cannot signal", async () => {
    const other = { ...announcement("102", "MRQ", "Becoming a substantial holder"), securities: [{ id: "sec-x", ticker: "XYZ", name: "Another Company Limited", exchangeCode: "ASX" }] };
    const { handler, stored } = setup({ events: [other] });
    await handler(ctx);
    expect(stored[0]).toMatchObject({ materiality: "info", title: expect.stringContaining("MADE-UP MINING LTD") });
  });

  it("stops at the provider's limit and stores nothing, so the notice is tried again", async () => {
    const { handler, stored } = setup({ read: async () => Promise.reject(new ProviderError("financial-filings", "rate_limited", "HTTP 429")) });
    expect(await handler(ctx)).toMatchObject({ read: 0, results: { "101": { status: "failed", reason: "rate_limited" } } });
    expect(stored).toEqual([]);
  });
});
