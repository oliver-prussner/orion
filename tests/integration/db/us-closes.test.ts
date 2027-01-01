import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { plainDate } from "@/core/finance";
import type { PriceProvider } from "@/core/marketdata";
import { loadUsCloses, tiingoShareOf, US_SHARES_A_MONTH } from "@/core/marketdata/us-closes";
import { createTestDatabase, createUser } from "./test-database";

// Made-up companies and prices only.
const ALICE = "00000000-0000-4000-8000-0000000f7701";
// Wednesday noon in Sydney: New York's last close is Tuesday 12 January.
const NOW = new Date("2027-01-13T01:00:00Z");

describe("get_us_closes (D-177)", () => {
  let client: PGlite;
  let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
  let asked: string[];
  const call = (securities: string[]) => runTool(ORION_TOOLS.find((t) => t.name === "get_us_closes")!, { db, userId: ALICE, origin: "https://orion.example", now: NOW }, { securities });
  const row = (date: string, close: number) => ({ date: `${date}T00:00:00.000Z`, open: close, high: close, low: close, close, adjClose: close, volume: 1000 });
  const answers: Record<string, () => Response> = {
    SMOL: () => Response.json([row("2027-01-11", 3.1), row("2027-01-12", 3.25)]),
    "TWO-B": () => Response.json([row("2027-01-12", 40)]),
    HALT: () => Response.json([row("2027-01-05", 1.5)]),
    BUSY: () => new Response("", { status: 429 }),
  };

  beforeAll(async () => {
    ({ client, db } = await createTestDatabase());
    await createUser(client, ALICE, "alice-us-closes@example.com");
    for (const [ticker, day] of [["OWNX", "2027-01-12"], ["LATE", "2027-01-08"]] as const) {
      const { id } = await securityMasterRepository(db).ensure({ exchangeCode: "NASDAQ", ticker, name: `${ticker} Example Inc`, type: "stock", currency: "USD" }, ALICE, "test");
      await client.query(`insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) values ($1, $2, '7.5', 'USD', 'eodhd', 'personal', now())`, [id, day]);
    }
  }, 60_000);
  beforeEach(() => {
    asked = [];
    vi.stubEnv("TIINGO_API_KEY", "made-up-key");
    vi.stubGlobal("fetch", async (url: string) => {
      const ticker = /daily\/([^/]+)\//.exec(url)![1]!;
      asked.push(ticker);
      return answers[ticker]?.() ?? new Response("", { status: 404 });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("asks only for companies without the last trading day's close, and gives each its day", async () => {
    expect(await call(["NASDAQ:OWNX", "NYSE:SMOL", "NYSE:TWO.B", "NYSE:HALT", "NYSE:NONE"])).toMatchObject({
      ok: true,
      result: {
        closes: [
          { security: "NASDAQ:OWNX", close: "7.5", on: "2027-01-12", source: "Orion's stored prices (eodhd)" },
          { security: "NYSE:SMOL", close: "3.25", currency: "USD", on: "2027-01-12", source: expect.stringContaining("Tiingo") },
          { security: "NYSE:TWO.B", close: "40", on: "2027-01-12" },
          { security: "NYSE:HALT", close: "1.5", on: "2027-01-05", old: true },
        ],
        notFound: [{ security: "NYSE:NONE", why: "Tiingo does not have this ticker." }],
      },
    });
    expect(asked).toEqual(["SMOL", "TWO-B", "HALT", "NONE"]);
    // The same question an hour later is answered from what is kept.
    await call(["NYSE:SMOL"]);
    expect(asked).toHaveLength(4);
    expect(await call(["ASX:OWNX"])).toMatchObject({ ok: false });
  });

  it("stops asking at the limit and still gives what is stored, marked old", async () => {
    expect(await call(["NYSE:BUSY", "NASDAQ:LATE", "NYSE:NEXT"])).toMatchObject({
      result: { closes: [{ security: "NASDAQ:LATE", on: "2027-01-08", old: true }], notFound: [{ security: "NYSE:BUSY", why: expect.stringContaining("an hour") }, { security: "NYSE:NEXT", why: expect.stringContaining("an hour") }] },
    });
    expect(asked).toEqual(["BUSY"]);
  });

  it("gives stored closes and says why the rest are missing while there is no key", async () => {
    vi.stubEnv("TIINGO_API_KEY", "");
    expect(await call(["NASDAQ:OWNX", "NYSE:SMOL"])).toMatchObject({ result: { closes: [{ security: "NASDAQ:OWNX" }], notFound: [{ security: "NYSE:SMOL", why: "The source for US prices is not set up yet." }] } });
    expect(asked).toEqual([]);
  });

  it("keeps the month's different shares under the plan's limit, but asks again for one already counted", async () => {
    const seen: string[] = [];
    const provider = { id: "tiingo", getDailyPrices: async ({ symbol }: { symbol: string }) => (seen.push(symbol), { data: [] }) } as unknown as PriceProvider;
    const askedThisMonth = new Set(Array.from({ length: US_SHARES_A_MONTH }, (_, i) => `S${i}`));
    const { notFound } = await loadUsCloses({ securities: ["NYSE:S1", "NYSE:EXTRA"], stored: new Map(), newest: plainDate("2027-01-12"), provider, askedThisMonth });
    expect(seen).toEqual(["S1"]);
    expect(notFound[1]!.why).toContain("allowance");
    expect([tiingoShareOf("daily/TWO-B/2027-01-01/2027-01-12"), tiingoShareOf("other")]).toEqual(["TWO-B", null]);
  });
});
