import { describe, expect, it } from "vitest";
import { ProviderError, type SecIndustry } from "@/core/marketdata";
import type { JobContext } from "../runner";
import { secSectorSource, syncSecSectorsHandler } from "./sync-sec-sectors";

// Made-up users, securities and CIKs.
const ctx = { job: {} as JobContext["job"], step: <T,>(_k: string, fn: () => Promise<T>) => fn() } as JobContext;
const result = (data: SecIndustry | null) => ({ data, provider: "sec-edgar", retrievedAt: new Date(), licence: "public" }) as never;

describe("secSectorSource", () => {
  it("names the SIC code and caps the length", () => {
    expect(secSectorSource({ sic: "3571", description: "Electronic Computers" })).toBe("SEC SIC 3571 (Electronic Computers)");
    expect(secSectorSource({ sic: "3571", description: null })).toBe("SEC SIC 3571");
    expect(secSectorSource({ sic: "3571", description: "x".repeat(200) })).toHaveLength(100);
  });
});

describe("syncSecSectorsHandler", () => {
  it("looks each company up once and fills the sector for every user who follows it", async () => {
    const filled: unknown[] = [];
    const asked: string[] = [];
    const handler = syncSecSectorsHandler({
      targets: async () => [
        { userId: "u1", securityId: "s-a", symbol: "1" },
        { userId: "u2", securityId: "s-a", symbol: "1" },
        { userId: "u1", securityId: "s-b", symbol: "2" },
        { userId: "u1", securityId: "s-c", symbol: "3" },
        { userId: "u1", securityId: "s-d", symbol: "4" },
      ],
      fetchIndustry: async (cik) => {
        asked.push(cik);
        if (cik === "1") return result({ sic: "3674", description: "Semiconductors & Related Devices" });
        if (cik === "2") return result({ sic: "9995", description: "Non-Operating Establishments" });
        if (cik === "3") return result(null);
        throw new ProviderError("sec-edgar", "rate_limited", "slow down");
      },
      sectorsFor: (userId) => ({
        fillMissing: async (items, source, actor) => {
          filled.push({ userId, items, source, actor });
          return items.length;
        },
      }),
    });
    const out = (await handler(ctx)) as { companies: number; checked: number; results: Record<string, unknown> };
    expect(asked).toEqual(["1", "2", "3", "4"]);
    expect(out).toMatchObject({ companies: 4, checked: 4 });
    expect(out.results).toEqual({
      "1": { status: "set", sic: "3674", sector: "Information Technology", users: 2 },
      "2": { status: "no_match", sic: "9995" },
      "3": { status: "no_match", sic: null },
      "4": { status: "failed", reason: "rate_limited" },
    });
    expect(filled).toEqual([
      { userId: "u1", items: [{ securityId: "s-a", sector: "Information Technology" }], source: "SEC SIC 3674 (Semiconductors & Related Devices)", actor: "system" },
      { userId: "u2", items: [{ securityId: "s-a", sector: "Information Technology" }], source: "SEC SIC 3674 (Semiconductors & Related Devices)", actor: "system" },
    ]);
  });

  it("stops after the call budget and at a rate limit", async () => {
    const asked: string[] = [];
    const handler = syncSecSectorsHandler({
      callsPerRun: 2,
      targets: async () => ["1", "2", "3"].map((cik) => ({ userId: "u1", securityId: `s-${cik}`, symbol: cik })),
      fetchIndustry: async (cik) => {
        asked.push(cik);
        throw new ProviderError("sec-edgar", "rate_limited", "slow down");
      },
      sectorsFor: () => ({ fillMissing: async () => 0 }),
    });
    await handler(ctx);
    expect(asked).toEqual(["1"]);
  });
});
