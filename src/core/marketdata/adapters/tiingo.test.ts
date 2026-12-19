import { describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import { InMemoryRawResponseStore } from "../raw-store";
import { ProviderError } from "../errors";
import { fetchTiingoMonthly, parseTiingoPrices, tiingoTicker } from "./tiingo";

// Shape of api.tiingo.com/tiingo/daily/<ticker>/prices?resampleFreq=monthly (made-up figures).
const BODY = JSON.stringify([
  { date: "2020-01-31T00:00:00.000Z", close: 100, adjClose: 95.123456789, divCash: 0, splitFactor: 1 },
  { date: "2020-02-28T00:00:00.000Z", close: 104, adjClose: 99.5, divCash: 0.5, splitFactor: 1 },
  { date: "2020-03-31T00:00:00.000Z", close: 0, adjClose: null, divCash: 0, splitFactor: 1 },
]);

describe("Tiingo monthly prices", () => {
  it("writes class shares with a dash", () => {
    expect(tiingoTicker("brk.b")).toBe("BRK-B");
    expect(tiingoTicker("BF/B")).toBe("BF-B");
  });

  it("keeps exact adjusted closes and drops empty rows", () => {
    const rows = parseTiingoPrices({ body: BODY });
    expect(rows.map((r) => [r.date, r.adjClose.toString()])).toEqual([
      ["2020-01-31", "95.123456789"],
      ["2020-02-28", "99.5"],
    ]);
  });

  it("rejects a body that is not a price list", () => {
    expect(() => parseTiingoPrices({ body: '{"detail":"Not found."}' })).toThrow(ProviderError);
  });

  it("sends the key in a header, keeps it out of the stored request, and reuses the stored response", async () => {
    const store = new InMemoryRawResponseStore();
    const seen: { url: string; auth: string | null }[] = [];
    const fetchImpl = async (url: string, init?: RequestInit) => {
      seen.push({ url, auth: new Headers(init?.headers).get("Authorization") });
      return new Response(BODY, { status: 200, headers: { "content-type": "application/json" } });
    };
    const options = { apiKey: "test-key", store, fetchImpl };
    const first = await fetchTiingoMonthly(options, "BRK.B", plainDate("2020-01-01"), plainDate("2020-03-31"));
    expect(first.fromCache).toBe(false);
    expect(first.data).toHaveLength(2);
    expect(first.licence).toBe("personal");
    expect(seen[0]!.url).toBe("https://api.tiingo.com/tiingo/daily/BRK-B/prices?startDate=2020-01-01&endDate=2020-03-31&resampleFreq=monthly");
    expect(seen[0]!.auth).toBe("Token test-key");
    expect(first.raw.request).not.toContain("test-key");
    const again = await fetchTiingoMonthly(options, "BRK.B", plainDate("2020-01-01"), plainDate("2020-03-31"));
    expect(again.fromCache).toBe(true);
    expect(seen).toHaveLength(1);
  });
});
