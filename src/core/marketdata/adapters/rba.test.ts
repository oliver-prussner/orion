import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import { ProviderError } from "../errors";
import { InMemoryRawResponseStore } from "../raw-store";
import { parseRbaF11, RbaFxProvider } from "./rba";

// Recorded from the live RBA F11.1 file on 2026-12-16 (GitHub Actions run of the
// provider evaluation): header rows plus the first and last three data rows.
// The Description row is abridged after its first entries.
const recorded = readFileSync(new URL("./fixtures/rba-f11.1-excerpt.csv", import.meta.url), "utf8");

const range = { from: plainDate("2026-12-01"), to: plainDate("2026-12-31") };

describe("parseRbaF11", () => {
  it("reads AUD/USD rows within the range, as published", () => {
    const quotes = parseRbaF11({ body: recorded }, "USD", range);
    expect(quotes.map((q) => [q.date, q.base, q.quote, q.rate.toString()])).toEqual([
      ["2026-12-14", "AUD", "USD", "0.6515"],
      ["2026-12-15", "AUD", "USD", "0.6445"],
      ["2026-12-16", "AUD", "USD", "0.6425"],
    ]);
  });

  it("finds other currencies by their Units column", () => {
    const quotes = parseRbaF11({ body: recorded }, "JPY", { from: plainDate("2023-01-01"), to: plainDate("2023-01-31") });
    expect(quotes.map((q) => [q.date, q.rate.toString()])).toEqual([["2023-01-03", "88.48"]]);
  });

  it("rejects a file without the expected header rows", () => {
    expect(() => parseRbaF11({ body: "<html>maintenance</html>" }, "USD", range)).toThrow(ProviderError);
  });
});

describe("RbaFxProvider", () => {
  function provider(status = 200, body = recorded) {
    const calls: string[] = [];
    const store = new InMemoryRawResponseStore();
    const rba = new RbaFxProvider({
      store,
      fetchImpl: async (url) => {
        calls.push(url);
        return new Response(body, { status, headers: { "content-type": "text/csv" } });
      },
    });
    return { rba, store, calls };
  }

  it("stores the raw file once and serves repeat requests from it", async () => {
    const { rba, store, calls } = provider();
    const first = await rba.getDailyFxRates("AUD", "USD", range);
    const second = await rba.getDailyFxRates("AUD", "EUR", range);
    expect(calls).toHaveLength(1);
    expect(store.entries).toHaveLength(1);
    expect(first.provider).toBe("rba");
    expect(first.licence).toBe("personal");
    expect(first.data).toHaveLength(3);
    expect(second.data.at(-1)?.rate.toString()).toBe("0.5981");
  });

  it("refuses pairs not based in AUD", async () => {
    const { rba, calls } = provider();
    await expect(rba.getDailyFxRates("USD", "AUD", range)).rejects.toMatchObject({ kind: "unsupported" });
    expect(calls).toHaveLength(0);
  });

  it("maps HTTP failures to retryable provider errors", async () => {
    const { rba } = provider(503, "busy");
    await expect(rba.getDailyFxRates("AUD", "USD", range)).rejects.toMatchObject({ kind: "unavailable", retryable: true });
  });
});
