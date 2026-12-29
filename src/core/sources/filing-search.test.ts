import { describe, expect, it, vi } from "vitest";
import { searchFilings } from "./filing-search";

const hit = (n: number) => ({
  _id: `0001234567-26-00000${n}:ex99 ${n}.htm`,
  _source: { ciks: ["0000012345"], display_names: ["EXAMPLE CO  (EXC)  (CIK 0000012345)"], form: "8-K", file_type: "EX-99.1", file_description: null, file_date: "2026-05-01", period_ending: null, adsh: `0001234567-26-00000${n}` },
});
const wait = async () => {};
const answer = (hits: unknown[]) => new Response(JSON.stringify({ hits: { total: { value: 42 }, hits } }));

describe("searchFilings", () => {
  it("asks SEC under the contact name and gives each document's address", async () => {
    const fetchImpl = vi.fn(async (...args: [string, RequestInit?]) => (args[0] ? answer([hit(1)]) : answer([])));
    const result = await searchFilings({ words: '"going concern"', company: "EXC", forms: ["8-K", "10-K"], from: "2026-01-01", to: "2026-06-30" }, { fetchImpl, secUserAgent: "Contact" });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(Object.fromEntries(new URL(url).searchParams)).toEqual({ q: '"going concern"', entityName: "EXC", forms: "8-K,10-K", dateRange: "custom", startdt: "2026-01-01", enddt: "2026-06-30" });
    expect(new Headers(init?.headers).get("user-agent")).toBe("Contact");
    expect(result).toEqual({
      total: 42,
      results: [{ company: "EXAMPLE CO (EXC) (CIK 0000012345)", form: "8-K", type: "EX-99.1", document: null, filed: "2026-05-01", url: "https://www.sec.gov/Archives/edgar/data/12345/000123456726000001/ex99%201.htm" }],
    });
  });

  it("tries once more after a server error, and then says what to change", async () => {
    const once = vi.fn(async () => answer([])).mockImplementationOnce(async () => new Response("", { status: 500 }));
    expect(await searchFilings({ words: "x" }, { fetchImpl: once, wait })).toMatchObject({ results: [] });
    const down = vi.fn(async () => new Response("", { status: 500 }));
    await expect(searchFilings({ words: "x" }, { fetchImpl: down, wait })).rejects.toThrow("ticker");
    expect(down).toHaveBeenCalledTimes(2);
    await expect(searchFilings({ words: "x" }, { fetchImpl: async () => new Response("", { status: 429 }) })).rejects.toThrow("few minutes");
    await expect(searchFilings({ words: "x" }, { fetchImpl: async () => new Response("<html>") })).rejects.toThrow("does not know");
  });
});
