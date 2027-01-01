import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { eventsRepository, sharedEventsRepository } from "@/core/db/repositories/events";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { universeRepository } from "@/core/db/repositories/universe";
import { plainDate, toDecimal } from "@/core/finance";
import { ProviderError, type Form4Summary, type SecFiling, type SecIndexEntry } from "@/core/marketdata";
import { daysReadIn, scanInsiderBuyingHandler } from "@/core/jobs/handlers/scan-insider-buying";
import type { JobContext } from "@/core/jobs/runner";
import { createTestDatabase, createUser } from "./test-database";

// Made-up companies, people and amounts.
const ALICE = "00000000-0000-4000-8000-00000000000a";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
const ctx = (day: string) => ({ job: { payload: { day } }, step: <T>(_key: string, fn: () => Promise<T>) => fn() }) as unknown as JobContext;

const buy = (owner: string, shares: string, value: string): Form4Summary => ({ owner, roles: ["director"], officerTitle: null, bought: { shares: toDecimal(shares), value: toDecimal(value) }, sold: { shares: toDecimal("0"), value: toDecimal("0") }, otherTransactions: 0, underPlan: false });
const grant = (owner: string): Form4Summary => ({ ...buy(owner, "0", "0"), otherTransactions: 1 });
/** accession -> [cik, filed on, form 4] */
const filed: Record<string, [string, string, Form4Summary]> = {
  a1: ["11", "2026-12-22", buy("Ann", "1000", "100000")],
  a2: ["11", "2026-12-15", buy("Bo", "1000", "95000")],
  a3: ["11", "2026-12-04", buy("Cy", "1000", "90000")],
  a4: ["11", "2026-12-04", grant("Di")],
  // Only one buyer.
  b1: ["22", "2026-12-22", buy("Ed", "1000", "900000")],
  // Not on NASDAQ or NYSE.
  c1: ["33", "2026-12-22", buy("Flo", "1000", "900000")],
  // Four buyers, but the company filed a report late.
  l1: ["44", "2026-12-22", buy("Gil", "1000", "400000")],
  l2: ["44", "2026-12-21", buy("Hal", "1000", "410000")],
  l3: ["44", "2026-12-18", buy("Ida", "1000", "420000")],
  l4: ["44", "2026-12-17", buy("Jo", "1000", "430000")],
  // Three buyers, no late report.
  m1: ["55", "2026-12-22", buy("Kim", "1000", "100000")],
  m2: ["55", "2026-12-21", buy("Lee", "1000", "110000")],
  m3: ["55", "2026-12-18", buy("Mo", "1000", "120000")],
};
const entry = (id: string): SecIndexEntry => ({ form: "4", cik: filed[id]![0], filedOn: plainDate(filed[id]![1]), accessionNumber: id, url: id });

function handler(options: { index?: SecIndexEntry[] | null; read?: string[]; closed?: string[]; noTickers?: boolean; unread?: string[]; down?: Map<string, number> } = {}) {
  return scanInsiderBuyingHandler({
    fetchIndex: async (day) => {
      if (options.closed?.includes(day)) return null;
      if (options.index === undefined) expect(day).toBe("2026-12-22");
      return options.index === undefined ? [...["a1", "b1", "c1"].map(entry), { ...entry("a1"), form: "10-K", accessionNumber: "x" }] : options.index;
    },
    fetchSubmission: async (e) => {
      options.read?.push(e.accessionNumber);
      const left = options.down?.get(e.accessionNumber) ?? 0;
      if (left > 0) {
        options.down!.set(e.accessionNumber, left - 1);
        throw new ProviderError("sec-edgar", "unavailable", "request failed: GET www.sec.gov/x");
      }
      return filed[e.accessionNumber]![2];
    },
    fetchFilings: async (cik) => {
      if (cik === "22") throw new ProviderError("sec-edgar", "unavailable", "down");
      const late: SecFiling[] = cik === "44" ? [{ accessionNumber: "nt1", form: "NT 10-Q", filingDate: plainDate("2026-05-12"), reportDate: null, acceptedAt: null, items: [], description: null, url: "https://www.sec.gov/nt1" }] : [];
      return [...late, ...Object.entries(filed).filter(([, f]) => f[0] === cik).map(([id, f]): SecFiling => ({ accessionNumber: id, form: "4", filingDate: plainDate(f[1]), reportDate: null, acceptedAt: null, items: [], description: null, url: `https://www.sec.gov/${id}` }))];
    },
    fetchForm4: async (id) => filed[id]![2],
    universe: options.noTickers ? { companies: async () => (await universeRepository(db).companies()).map((c) => ({ ...c, ticker: null })) } : universeRepository(db),
    securities: securityMasterRepository(db),
    events: sharedEventsRepository(db),
    users: async () => [ALICE],
    daysRead: async () => new Set(["2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22"].filter((d) => !options.unread?.includes(d))),
    ideasFor: (u) => ideasRepository(db, u),
    pause: async () => {},
  });
}

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await universeRepository(db).saveCompanies(
    [
      { cik: "11", name: "Cluster Corp", ticker: "CLST", exchange: "Nasdaq" },
      { cik: "22", name: "Single Corp", ticker: "SNGL", exchange: "NYSE" },
      { cik: "33", name: "Otc Corp", ticker: "OTCC", exchange: "OTC" },
      { cik: "44", name: "Tardy Corp", ticker: "TRDY", exchange: "NYSE" },
      { cik: "55", name: "Prompt Corp", ticker: "PRMT", exchange: "NYSE" },
    ],
    new Date("2026-12-01T00:00:00Z"),
  );
});

describe("scan-insider-buying", () => {
  it("opens an idea for a company nobody follows when three insiders bought, with the filings as evidence", async () => {
    const read: string[] = [];
    expect(await handler({ read })(ctx("2026-12-23"))).toEqual({ status: "read", filed: "2026-12-22", form4s: 2, read: 2, failed: 1, failedWhy: { "unavailable: down": 1 }, companiesBuying: 2, companiesChecked: 2, clusters: 1, lateFilers: 0, signals: 1, opened: 1, buying: [{ cik: "11", buyers: 3, totalUsd: "285000", onePrice: false, lateReport: false }] });
    expect(read.sort()).toEqual(["a1", "b1"]);
    const security = (await securityMasterRepository(db).findActive("NASDAQ", ["CLST"])).get("CLST")!;
    const [signal] = await ideasRepository(db, ALICE).signals(security.id);
    expect(signal).toMatchObject({ kind: "insider_buying", reference: "insider-buying:2026-12" });
    expect(signal!.summary).toContain("3 directors or officers bought");
    expect(signal!.summary).toContain("285,000");
    const events = await eventsRepository(db, ALICE).between(plainDate("2026-12-01"), plainDate("2026-12-31"));
    // The grant is not a purchase, so it isn't stored.
    expect(events.map((e) => e.kind)).toEqual(["insider_trade", "insider_trade", "insider_trade"]);
    expect((await securityMasterRepository(db).findActive("NYSE", ["SNGL"])).size).toBe(0);
  });

  it("asks once more for a filing that gave no answer, and says why one is still missing", async () => {
    const index = ["a1", "b1"].map(entry);
    const down = new Map([["a1", 1]]);
    expect(await handler({ index, down })(ctx("2026-12-23"))).toMatchObject({ read: 2, secondTry: 1, failed: 1, failedWhy: { "unavailable: down": 1 }, companiesBuying: 2 });
    const twice = new Map([["b1", 2]]);
    const result = await handler({ index, down: twice })(ctx("2026-12-23"));
    expect(result).toMatchObject({ failed: 1, failedWhy: { "unavailable: request failed": 1 }, companiesBuying: 1 });
    expect(result).not.toHaveProperty("secondTry");
  });

  it("adds nothing when run again", async () => {
    expect(await handler()(ctx("2026-12-23"))).toMatchObject({ clusters: 1, signals: 0, opened: 0 });
  });

  it("puts a company that filed late after the others, with the caution in its signal", async () => {
    const index = ["l1", "m1"].map(entry);
    expect(await handler({ index })(ctx("2026-12-23"))).toMatchObject({ clusters: 2, lateFilers: 1, signals: 1 });
    const found = await securityMasterRepository(db).findActive("NYSE", ["TRDY", "PRMT"]);
    expect([...found.keys()]).toEqual(["PRMT"]);
    // The next run finds nothing better, so the late filer is signalled, flagged.
    expect(await handler({ index })(ctx("2026-12-23"))).toMatchObject({ signals: 1 });
    const tardy = (await securityMasterRepository(db).findActive("NYSE", ["TRDY"])).get("TRDY")!;
    const [signal] = await ideasRepository(db, ALICE).signals(tardy.id);
    expect(signal!.summary).toMatch(/^4 directors or officers bought .*\. Caution: the company told SEC on 2026-05-12 that a financial report would be late \(NT 10-Q\)$/);
    const events = await eventsRepository(db, ALICE).between(plainDate("2026-05-01"), plainDate("2026-05-31"));
    expect(events.map((e) => e.title)).toEqual(["NT 10-Q: late filing notice: the 10-Q will be late"]);
  });

  it("reads the last published day after a US holiday, skipping the weekend in between", async () => {
    // Tuesday 22 December is published; Wednesday to Friday are not. Monday's run would read Sunday, so Saturday 26 (Friday's filings) is the last to look back.
    expect(await handler({ closed: ["2026-12-23", "2026-12-24", "2026-12-25"] })(ctx("2026-12-26"))).toMatchObject({ filed: "2026-12-22", noIndexFor: "2026-12-25", clusters: 1, signals: 0 });
  });

  it("also reads a day whose list came too late for its own run", async () => {
    const read: string[] = [];
    const days = { index: ["l1"].map(entry), read, unread: ["2026-12-18", "2026-12-21"], closed: ["2026-12-21"] };
    // The 21st still has no list and stays to be read.
    expect(await handler(days)(ctx("2026-12-23"))).toMatchObject({ filed: "2026-12-22", alsoRead: ["2026-12-18"], form4s: 2 });
    expect(daysReadIn([{ filed: "2026-12-22", alsoRead: ["2026-12-18"], read: 2 }, { filed: "2026-12-21", read: 0 }, { filed: "2026-12-20", skipped: "weekend in the US" }, null])).toEqual(new Set(["2026-12-22", "2026-12-18"]));
  });

  it("says why it did nothing when SEC has published nothing lately, or at a weekend", async () => {
    expect(await handler({ index: null })(ctx("2026-12-23"))).toMatchObject({ skipped: expect.stringContaining("no index") });
    // Without tickers nothing can match, which must not read as a quiet day (D-123).
    expect(await handler({ noTickers: true })(ctx("2026-12-23"))).toEqual({ status: "failed", reason: "no_companies" });
    expect(await handler()(ctx("2026-12-21"))).toMatchObject({ filed: "2026-12-20", skipped: "weekend in the US" });
  });
});
