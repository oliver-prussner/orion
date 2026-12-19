import { describe, expect, it, vi } from "vitest";
import { ProviderError } from "./errors";
import { sha256Hex } from "@/lib/sha256";
import { InMemoryRawResponseStore, fetchRawFirst } from "./raw-store";

const HOUR = 3_600_000;

function setup(body = '{"close":"1.23"}') {
  let clock = new Date("2026-12-16T07:00:00Z");
  const store = new InMemoryRawResponseStore();
  const fetchRaw = vi.fn(async () => ({ contentType: "application/json", body }));
  const call = (maxAgeMs: number, parse = (raw: { body: string }) => JSON.parse(raw.body) as { close: string }) =>
    fetchRawFirst({
      provider: "test",
      licence: "personal",
      requestKey: "prices:TST",
      request: "GET /eod/TST",
      maxAgeMs,
      store,
      fetchRaw,
      parse,
      now: () => clock,
    });
  return { store, fetchRaw, call, advance: (ms: number) => (clock = new Date(clock.getTime() + ms)) };
}

describe("sha256Hex", () => {
  it("matches the known digest of 'abc'", async () => {
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("fetchRawFirst", () => {
  it("fetches, stores the raw body with provenance, then parses", async () => {
    const { store, fetchRaw, call } = setup();
    const result = await call(HOUR);
    expect(fetchRaw).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ data: { close: "1.23" }, provider: "test", licence: "personal", fromCache: false });
    expect(store.entries).toHaveLength(1);
    expect(store.entries[0]).toMatchObject({ requestKey: "prices:TST", body: '{"close":"1.23"}', licence: "personal" });
    expect(store.entries[0]?.bodySha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("serves a fresh stored response without calling the provider", async () => {
    const { fetchRaw, call, advance } = setup();
    await call(HOUR);
    advance(HOUR - 1);
    const second = await call(HOUR);
    expect(second.fromCache).toBe(true);
    expect(second.retrievedAt.toISOString()).toBe("2026-12-16T07:00:00.000Z");
    expect(fetchRaw).toHaveBeenCalledTimes(1);
  });

  it("fetches again once the stored response is too old, or when caching is off", async () => {
    const { fetchRaw, call, advance, store } = setup();
    await call(HOUR);
    advance(HOUR + 1);
    expect((await call(HOUR)).fromCache).toBe(false);
    expect((await call(0)).fromCache).toBe(false);
    expect(fetchRaw).toHaveBeenCalledTimes(3);
    // The same body each time is kept once, marked as last received on the latest call.
    expect(store.entries).toHaveLength(1);
    expect(store.entries[0]!.retrievedAt.toISOString()).toBe("2026-12-16T08:00:00.001Z");
  });

  it("keeps a response that fails to parse and reports it as invalid", async () => {
    const { store, call } = setup("<html>Service unavailable</html>");
    const failing = call(HOUR);
    await expect(failing).rejects.toBeInstanceOf(ProviderError);
    await expect(failing).rejects.toMatchObject({ kind: "invalid_response" });
    expect(store.entries[0]?.body).toBe("<html>Service unavailable</html>");
  });

  it("does not store anything when the provider call itself fails", async () => {
    const { store } = setup();
    const result = fetchRawFirst({
      provider: "test",
      licence: "personal",
      requestKey: "k",
      request: "r",
      maxAgeMs: 0,
      store,
      fetchRaw: async () => {
        throw new ProviderError("test", "rate_limited", "429");
      },
      parse: () => 1,
    });
    await expect(result).rejects.toMatchObject({ kind: "rate_limited", retryable: true });
    expect(store.entries).toHaveLength(0);
  });
});
