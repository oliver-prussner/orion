import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { eventsRepository, sharedEventsRepository } from "@/core/db/repositories/events";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { universeRepository } from "@/core/db/repositories/universe";
import { plainDate } from "@/core/finance";
import { syncGovernmentContractsHandler } from "@/core/jobs/handlers/sync-government-contracts";
import type { JobContext } from "@/core/jobs/runner";
import { ProviderError } from "@/core/marketdata";
import type { GovernmentContract } from "@/core/sources/public-records/government-contracts";
import { createTestDatabase, createUser } from "./test-database";

// Made-up companies, agencies and amounts.
const ALICE = "00000000-0000-4000-8000-00000000000a";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let works: string;
const ctx = { job: { payload: { day: "2026-12-21" } }, step: <T>(_key: string, fn: () => Promise<T>) => fn() } as unknown as JobContext;

const contract = (over: Partial<GovernmentContract>): GovernmentContract => ({
  provider: "austender",
  id: "CN1",
  supplier: "Made-up Works Pty Ltd",
  agency: "Department of Examples",
  description: "Made-up maintenance",
  value: "12000000",
  currency: "AUD",
  publishedAt: new Date("2026-12-20T02:00:00Z"),
  signedOn: null,
  url: "https://example.com/CN1",
  ...over,
});
const us = (id: string, supplier: string, value: string) => contract({ provider: "usaspending", id, supplier, value, currency: "USD", signedOn: "2026-12-18", publishedAt: new Date("2026-12-18T17:00:00Z") });
const handler = (au: GovernmentContract[], american: GovernmentContract[] | ProviderError) =>
  syncGovernmentContractsHandler({
    austender: async () => ({ contracts: au, next: null, hasMore: false }),
    usaspending: async () => {
      if (american instanceof ProviderError) throw american;
      return { contracts: american, next: null, hasMore: false };
    },
    securities: securityMasterRepository(db),
    universe: universeRepository(db),
    statements: financialStatementsRepository(db),
    events: sharedEventsRepository(db),
    users: async () => [ALICE],
    ideasFor: (u) => ideasRepository(db, u),
    now: () => new Date("2026-12-20T22:00:00Z"),
  });

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  works = (await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, 'MWK', 'MADE-UP WORKS LIMITED', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`)).rows[0]!.id;
  const universe = universeRepository(db);
  const at = new Date("2026-12-01T00:00:00Z");
  await universe.saveCompanies([{ cik: "1", name: "Small Defense Corp", ticker: "SMLD", exchange: "Nasdaq" }, { cik: "2", name: "Giant Corp", ticker: "GNT", exchange: "NYSE" }], at);
  const revenue = (cik: string, period: string, value: string) => ({ cik, metric: "revenue", concept: "Revenues", period, periodEnd: `${period.slice(2, 6)}-12-31`, value, accession: `${cik}-${period}` });
  await universe.saveFigures([revenue("1", "CY2024", "900000000"), revenue("1", "CY2025", "100000000"), revenue("2", "CY2025", "50000000000")], at);
});

describe("government contracts", () => {
  it("turns a contract worth a tenth of sales into a signal, and leaves out small ones and strangers", async () => {
    const result = await handler(
      [contract({}), contract({ id: "CN2", supplier: "Unlisted Builders Pty Ltd" }), contract({ id: "CN3", value: "25000000" })],
      [us("A1", "SMALL DEFENSE CORPORATION", "10000000.00"), us("A2", "GIANT CORP", "30000000.00")],
    )(ctx);
    // ASX: sales are not stored, so no signal, and only the 25 million contract is noted.
    expect(result).toMatchObject({ australia: { status: "read", matched: 2, noted: 1, signals: 0 }, us: { status: "read", matched: 2, noted: 1, signals: 1 } });
    const signals = await ideasRepository(db, ALICE).signals();
    expect(signals).toMatchObject([{ kind: "large_contract", reference: "usaspending:A1", firstAvailableOn: "2026-12-18" }]);
    expect(signals[0]!.summary).toContain("10% of CY2025 revenue");
    // The giant is not followed and its contract is small to it, so it is not added.
    expect((await securityMasterRepository(db).findActive("NYSE", ["GNT"])).size).toBe(0);
    const events = await eventsRepository(db, ALICE).between(plainDate("2026-12-01"), plainDate("2026-12-31"));
    expect(events.map((e) => [e.kind, e.materiality, e.title]).sort()).toEqual([
      ["public_record", "info", "Government contract: A$25,000,000 from Department of Examples (size against sales not known)"],
      ["public_record", "material", "Government contract: US$10,000,000 from Department of Examples (10.0% of CY2025 sales)"],
    ]);
    expect(events.find((e) => e.source === "austender")!.securities.map((s) => s.id)).toEqual([works]);
  });

  it("reads AusTender past the first 500 contracts, up to its limit", async () => {
    const pages: string[] = [];
    const deps = (last: number, downSince: string | null = null) =>
      syncGovernmentContractsHandler({
        austender: async (url) => {
          pages.push(url);
          const next = pages.length < last ? `https://api.tenders.gov.au/page/${pages.length + 1}` : null;
          return { contracts: [], next, hasMore: next !== null };
        },
        austenderDownSince: async () => (downSince ? new Date(downSince) : null),
        usaspending: async () => ({ contracts: [], next: null, hasMore: false }),
        securities: securityMasterRepository(db),
        universe: universeRepository(db),
        statements: financialStatementsRepository(db),
        events: sharedEventsRepository(db),
        users: async () => [ALICE],
        ideasFor: (u) => ideasRepository(db, u),
        now: () => new Date("2026-12-20T22:00:00Z"),
      });
    expect(await deps(12)(ctx)).toMatchObject({ australia: { complete: true } });
    expect(pages).toHaveLength(12);
    pages.length = 0;
    expect(await deps(1000)(ctx)).toMatchObject({ australia: { complete: false } });
    expect(pages).toHaveLength(30);
    // Three days back normally; after an outage from three days before it began, but never more than 14 days.
    const readFrom = async (down: string | null) => {
      pages.length = 0;
      await deps(1, down)(ctx);
      return pages[0]!.split("/contractPublished/")[1]!.slice(0, 10);
    };
    expect(await readFrom(null)).toBe("2026-12-17");
    expect(await readFrom("2026-12-18T22:00:00Z")).toBe("2026-12-15");
    expect(await readFrom("2026-11-20T22:00:00Z")).toBe("2026-12-06");
  });

  it("adds nothing the second time, and one source failing does not stop the other", async () => {
    expect(await handler([contract({ id: "CN3", value: "25000000" })], new ProviderError("usaspending", "unavailable", "down"))(ctx)).toMatchObject({ australia: { noted: 0, signals: 0 }, us: { status: "failed", reason: "unavailable" } });
  });
});
