import { describe, expect, it } from "vitest";
import type { JobContext } from "../runner";
import { asxSectorSource, syncAsxListingsHandler } from "./sync-asx-listings";

// Made-up companies.
const ctx = { job: {} as JobContext["job"], step: <T,>(_k: string, fn: () => Promise<T>) => fn() } as JobContext;

describe("syncAsxListingsHandler", () => {
  it("adds every listed company and sets the shared sector where the industry group has one", async () => {
    const added: unknown[] = [];
    const set: unknown[] = [];
    const handler = syncAsxListingsHandler({
      now: () => new Date("2026-12-19T22:00:00Z"),
      fetchList: async () =>
        ({
          data: {
            title: "ASX listed companies as at today",
            companies: [
              { name: "ALPHA LTD", code: "AAA", industryGroup: "Materials" },
              { name: "BETA TRUST", code: "BBB", industryGroup: "Not Applic" },
              { name: "GAMMA LTD", code: "GGG", industryGroup: "Software & Services" },
            ],
          },
        }) as never,
      securities: {
        addListings: async (exchange, currency, items) => {
          added.push({ exchange, currency, items });
          return { added: 2, ids: new Map([["AAA", "id-a"], ["BBB", "id-b"], ["GGG", "id-g"]]) };
        },
      },
      shared: {
        setMany: async (items, asOf) => {
          set.push({ items, asOf });
          return items.length;
        },
      },
    });
    expect(await handler(ctx)).toEqual({ listed: 3, added: 2, withSector: 2, sectorsChanged: 2, title: "ASX listed companies as at today" });
    expect(added).toEqual([{ exchange: "ASX", currency: "AUD", items: [{ ticker: "AAA", name: "ALPHA LTD" }, { ticker: "BBB", name: "BETA TRUST" }, { ticker: "GGG", name: "GAMMA LTD" }] }]);
    expect(set).toEqual([
      {
        asOf: "2026-12-20",
        items: [
          { securityId: "id-a", sector: "Materials", source: "ASX GICS industry group (Materials)" },
          { securityId: "id-g", sector: "Information Technology", source: "ASX GICS industry group (Software & Services)" },
        ],
      },
    ]);
  });

  it("caps the recorded source at 100 characters", () => {
    expect(asxSectorSource("x".repeat(200))).toHaveLength(100);
  });
});
