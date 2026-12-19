import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ProviderError } from "@/core/marketdata/errors";
import { ANNOUNCEMENT_KINDS, announcementKind, cursorFrom, listFilings, listUrl, selectTracked, sydneyClock, syncDecision, CREDIT_RESERVE } from "./index";

// Recorded shape of GET /filings/ (summary view), with made-up companies and ids.
const body = readFileSync(join(__dirname, "fixtures", "filings-page.json"), "utf8");
const headers = { "content-type": "application/json", "X-RateLimit-Monthly-Limit": "500", "X-RateLimit-Monthly-Remaining": "431", "X-RateLimit-Monthly-Unit": "credits", "X-Credits-Charged": "1" };
const respond = (status: number, text: string, h: Record<string, string> = headers) => async () => new Response(text, { status, headers: h });

describe("FinancialFilings list", () => {
  it("builds the URL without the key and pages oldest first", () => {
    const url = listUrl({ countries: ["AU"], releasedFrom: new Date("2026-12-18T00:00:00.000Z"), pageSize: 500 });
    expect(url).toBe("https://api.financialreports.eu/filings/?ordering=release_datetime&release_datetime_from=2026-12-18T00%3A00%3A00Z&page_size=100&cursor=&countries=AU");
  });

  it("parses announcements, the next cursor and the credit headers", async () => {
    let sent: RequestInit | undefined;
    const page = await listFilings("test-key", { countries: ["AU"], releasedFrom: new Date("2026-12-18T00:00:00Z") }, async (_u, init) => {
      sent = init;
      return new Response(body, { status: 200, headers });
    });
    expect((sent!.headers as Record<string, string>)["X-API-Key"]).toBe("test-key");
    expect(page.announcements).toHaveLength(2);
    expect(page.announcements[0]).toMatchObject({ providerId: "90000001", providerCompanyId: 1001, isins: ["AU0000EGX001"], typeCode: "MRQ", categoryName: "Equity Information", sourceFilingType: "Change in substantial holding", realtime: true });
    expect(page.announcements[0]!.releasedAt.toISOString()).toBe("2026-12-18T05:25:00.000Z");
    expect(page.announcements[1]).toMatchObject({ documentUrl: null, sourceFilingType: null });
    expect(page.nextCursor).toBe("cD0yMDI2LTEyLTE4");
    expect(page.credits).toEqual({ monthlyLimit: 500, monthlyRemaining: 431, unit: "credits", charged: 1 });
    expect(page.raw).toBe(body);
  });

  it("maps failures to provider errors", async () => {
    const o = { releasedFrom: new Date("2026-12-18T00:00:00Z") };
    await expect(listFilings("", o, respond(200, body))).rejects.toMatchObject({ kind: "unauthorised" });
    await expect(listFilings("k", o, respond(401, "{}"))).rejects.toMatchObject({ kind: "unauthorised" });
    await expect(listFilings("k", o, respond(429, "{}"))).rejects.toMatchObject({ kind: "rate_limited", retryable: true });
    await expect(listFilings("k", o, respond(200, "not json"))).rejects.toMatchObject({ kind: "invalid_response" });
    await expect(listFilings("k", o, respond(200, JSON.stringify({ next: null, results: [{ id: "x" }] })))).rejects.toBeInstanceOf(ProviderError);
    await expect(
      listFilings("k", o, async () => {
        throw new TypeError("network down");
      }),
    ).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("reads no cursor from a missing or odd next link", () => {
    expect(cursorFrom(null)).toBeNull();
    expect(cursorFrom("not a url")).toBeNull();
  });
});

describe("announcement kinds and selection", () => {
  it("covers the provider's 30 codes once each, and keeps unknown codes as low importance", () => {
    expect(ANNOUNCEMENT_KINDS).toHaveLength(30);
    expect(new Set(ANNOUNCEMENT_KINDS.map((k) => k.code)).size).toBe(30);
    expect(announcementKind("DIRS", "x")).toMatchObject({ importance: "high", signals: ["director_buying_cluster"] });
    expect(announcementKind("NEW", "Something new")).toEqual({ code: "NEW", label: "Something new", importance: "low", signals: [] });
  });

  it("keeps only tracked companies, matched by ISIN, once each", async () => {
    const { announcements } = await listFilings("k", { releasedFrom: new Date("2026-12-18T00:00:00Z") }, respond(200, body));
    const picked = selectTracked([...announcements, announcements[0]!], [{ securityId: "sec-egx", isins: ["au0000egx001"] }]);
    expect(picked.map((p) => [p.securityId, p.announcement.providerId, p.kind.label])).toEqual([["sec-egx", "90000001", "Substantial holder change"]]);
  });

  it("matches by the provider's company id when the security has no ISIN", async () => {
    const { announcements } = await listFilings("k", { releasedFrom: new Date("2026-12-18T00:00:00Z") }, respond(200, body));
    const picked = selectTracked(announcements, [{ securityId: "sec-unt", providerCompanyId: 1002, isins: [] }]);
    expect(picked.map((p) => [p.securityId, p.kind.code])).toEqual([["sec-unt", "DIRS"]]);
  });
});

describe("credit budget", () => {
  it("runs hourly in ASX hours on weekdays plus a 7am catch-up", () => {
    expect(syncDecision({ hour: 11, weekday: 2 }, 400)).toEqual({ run: true, maxPages: 5 });
    expect(syncDecision({ hour: 7, weekday: 1 }, null)).toEqual({ run: true, maxPages: 5 });
    expect(syncDecision({ hour: 9, weekday: 2 }, 400)).toMatchObject({ run: false });
    expect(syncDecision({ hour: 11, weekday: 6 }, 400)).toMatchObject({ run: false, reason: "Weekend: the ASX is closed." });
  });

  it("keeps the reserve and reads fewer pages as credits run low", () => {
    expect(syncDecision({ hour: 11, weekday: 2 }, CREDIT_RESERVE)).toMatchObject({ run: false });
    expect(syncDecision({ hour: 11, weekday: 2 }, CREDIT_RESERVE + 2)).toEqual({ run: true, maxPages: 2 });
  });

  it("reads the Sydney hour and weekday, including daylight saving", () => {
    // 2026-12-18 00:30 UTC is Friday 11:30 in Sydney (AEDT, UTC+11).
    expect(sydneyClock(new Date("2026-12-18T00:30:00Z"))).toEqual({ hour: 11, weekday: 5 });
    // 2026-06-19 00:30 UTC is Friday 10:30 in Sydney (AEST, UTC+10).
    expect(sydneyClock(new Date("2026-06-19T00:30:00Z"))).toEqual({ hour: 10, weekday: 5 });
  });
});
