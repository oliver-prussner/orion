import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { loadLookDates } from "@/core/catalysts/look-dates";
import { universeRepository } from "@/core/db/repositories/universe";
import { plainDate } from "@/core/finance";
import { createTestDatabase, createUser } from "./test-database";

// Made-up companies and filing lists only.
const ALICE = "00000000-0000-4000-8000-0000000f6801";
const BOB = "00000000-0000-4000-8000-0000000f6802";
const NOW = new Date("2027-01-20T01:00:00Z");
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];

const call = (name: string, input: unknown, userId = ALICE) => runTool(ORION_TOOLS.find((t) => t.name === name)!, { db, userId, origin: "https://orion.example", now: NOW }, input);
const list = (cik: string, fiscalYearEnd: string | null, filings: readonly [form: string, filed: string, items?: string][]) => ({
  cik,
  fiscalYearEnd,
  filings: { recent: { accessionNumber: filings.map((_, i) => `000-${i}`), form: filings.map((f) => f[0]), filingDate: filings.map((f) => f[1]), items: filings.map((f) => f[2] ?? "") } },
});
const SEC: Record<string, unknown> = {
  // Told the market on Thursday 12 February last year, and brought out a quarter after the look.
  "0000000011": list("11", "1231", [["8-K", "2027-01-19", "2.02,9.01"], ["10-Q", "2026-11-05"], ["8-K", "2026-11-04", "2.02"], ["10-K", "2026-02-20"], ["8-K", "2026-02-12", "2.02"], ["8-K", "2026-02-01", "5.02"]]),
  "0000000022": list("22", "1231", [["10-Q", "2026-11-05"], ["10-K", "2026-03-10"]]),
  "0000000033": list("33", "1231", [["6-K", "2026-11-05"], ["20-F", "2026-04-10"]]),
};
const look = (security: string, verdict: string, more: object = {}) => ({ security, name: `${security.split(":")[1]} Example`, lookedOn: "2027-01-10", verdict, price: "10", priceDate: "2027-01-10", reason: "Made-up reason for the test.", ...more });

let asked: string[];
beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice-look-dates@example.com");
  await createUser(client, BOB, "bob-look-dates@example.com");
  await universeRepository(db).saveCompanies(
    [
      { cik: "11", name: "Early Corp", ticker: "ERLY", exchange: "Nasdaq" },
      { cik: "22", name: "Plain Corp", ticker: "PLN-B", exchange: "NYSE" },
      { cik: "33", name: "Abroad plc", ticker: "ABRD", exchange: "Nasdaq" },
    ],
    new Date("2026-12-01T00:00:00Z"),
  );
  const looks = [
    look("NASDAQ:ERLY", "on_hold", { lookAgainWhen: "Its February 2027 results" }),
    look("NYSE:PLN.B", "on_hold"),
    look("NASDAQ:ABRD", "on_hold", { lookAgainWhen: "A takeover bid" }),
    look("LSE:LOND", "on_hold", { lookAgainWhen: "The court ruling on 2 February 2027" }),
    look("ASX:ZZQ", "on_hold"),
    look("NASDAQ:GONE", "set_aside"),
  ];
  expect(await call("save_first_looks", { looks })).toMatchObject({ ok: true });
}, 60_000);

beforeEach(() => {
  asked = [];
  vi.stubEnv("SEC_USER_AGENT", "Test test@example.com");
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    return new Response(JSON.stringify(SEC[/CIK(\d+)/.exec(url)![1]!]));
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("list_coming_dates (D-168)", () => {
  it("dates every company on hold, soonest first, and says which have reported since", async () => {
    const r = (await call("list_coming_dates", { days: 60 })) as { ok: boolean; result: { companies: { security: string }[]; withoutDate: unknown[] } };
    expect(r).toMatchObject({ ok: true, result: { asked: 5, reportedSinceTheLook: ["NASDAQ:ERLY"] } });
    expect(asked).toHaveLength(3);
    expect(r.result.companies).toMatchObject([
      { security: "LSE:LOND", waitsUntil: "2027-02-02", dates: [], noResultsDate: expect.stringContaining("no source") },
      // Its 19 January notice covers the year to December, so February brings nothing more but the annual report.
      { security: "NASDAQ:ERLY", waitsUntil: "2027-02-28", reportedSince: ["2027-01-19"] },
      { security: "ASX:ZZQ", dates: [{ date: "2027-02-28", status: "expected", basis: expect.stringContaining("Year end assumed"), onlyADeadline: true }] },
      { security: "NYSE:PLN.B", dates: [{ date: "2027-03-09", basis: expect.stringContaining("52 weeks after last year's") }] },
    ]);
    expect(r.result.withoutDate).toEqual([{ security: "NASDAQ:ABRD", why: expect.stringContaining("foreign company") }]);
  });

  it("takes given listings, looked at or not, and pages after sorting", async () => {
    expect(await call("list_coming_dates", { securities: ["NASDAQ:NONE", "NYSE:PLN.B"], days: 60 })).toMatchObject({ result: { asked: 2, companies: [{ security: "NYSE:PLN.B" }], withoutDate: [{ security: "NASDAQ:NONE", why: expect.stringContaining("no company with this ticker") }] } });
    expect(await call("list_coming_dates", { days: 60, offset: 1, limit: 1 })).toMatchObject({ result: { of: 4, companies: [{ security: "NASDAQ:ERLY" }] } });
  });

  it("shows nobody else's looks", async () => {
    expect(await call("list_coming_dates", {}, BOB)).toMatchObject({ result: { asked: 0, companies: [] } });
    expect(asked).toEqual([]);
  });

  it("expects results 52 weeks after last year's announcement, not on the report's deadline", async () => {
    const early = list("11", "1231", [["8-K", "2026-11-04", "2.02"], ["10-K", "2026-02-20"], ["8-K", "2026-02-12", "2.02"]]);
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(early)));
    expect(await call("list_coming_dates", { securities: ["NASDAQ:ERLY"], days: 60 })).toMatchObject({ result: { reportedSinceTheLook: [], companies: [{ dates: [{ date: "2027-02-11", what: expect.stringContaining("Results") }] }] } });
  });

  it("stops asking once SEC says to slow down", async () => {
    let calls = 0;
    const fetchImpl = (async () => (calls++, new Response("", { status: 429 }))) as unknown as typeof fetch;
    await universeRepository(db).saveCompanies(Array.from({ length: 9 }, (_, i) => ({ cik: `90${i}`, name: `Many ${i}`, ticker: `MNY${"ABCDEFGHI"[i]}`, exchange: "Nasdaq" })), new Date("2026-12-01T00:00:00Z"));
    const looks = Array.from({ length: 9 }, (_, i) => ({ exchangeCode: "NASDAQ", ticker: `MNY${"ABCDEFGHI"[i]}` }));
    const r = await loadLookDates(db, ALICE, plainDate("2027-01-20"), plainDate("2027-03-20"), looks, { secUserAgent: "Test", fetchImpl, wait: async () => {} });
    expect(calls).toBe(6);
    expect(r).toHaveLength(9);
    expect(r.every((d) => d.dates.length === 0 && d.gap !== null)).toBe(true);
    expect(r[8]!.gap).toContain("slow down");
  });
});
