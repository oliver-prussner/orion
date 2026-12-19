import { describe, expect, it } from "vitest";
import type { ProviderEvent } from "@/core/db/repositories/events";
import { plainDate, toDecimal } from "@/core/finance";
import { ProviderError } from "@/core/marketdata";
import type { JobContext } from "../runner";
import { cashRateEvents, syncMacroReleasesHandler } from "./sync-macro-releases";

// Made-up rates.
const points = [
  { date: plainDate("2025-06-01"), value: toDecimal("4.35") },
  { date: plainDate("2025-07-01"), value: toDecimal("4.10") },
  { date: plainDate("2027-02-17"), value: toDecimal("3.85") },
  { date: plainDate("2027-05-05"), value: toDecimal("4.10") },
];

describe("cash rate events", () => {
  it("records changes since a date as material, market-wide events", () => {
    const events = cashRateEvents(points, plainDate("2026-01-01"));
    expect(events.map((e) => [e.externalId, e.title, e.securityIds.length])).toEqual([
      ["cash-rate:2027-02-17", "RBA cash rate target cut to 3.85% (from 4.10%)", 0],
      ["cash-rate:2027-05-05", "RBA cash rate target raised to 4.10% (from 3.85%)", 0],
    ]);
    expect(events[0]).toMatchObject({ kind: "macro_release", materiality: "material", details: { changePoints: "-0.25" } });
  });

  it("job: stores the changes and reports provider failures", async () => {
    const ctx = { job: {} as JobContext["job"], step: <T,>(_k: string, fn: () => Promise<T>) => fn() } as JobContext;
    const recorded: ProviderEvent[] = [];
    const ok = syncMacroReleasesHandler({
      now: () => new Date("2027-06-01T00:00:00Z"),
      fetchCashRate: async () => ({ data: points, provider: "rba-cash-rate", licence: "public", retrievedAt: new Date(), raw: { request: "", contentType: "", body: "" } }),
      events: {
        record: async (_s, items) => {
          recorded.push(...items);
          return items.length;
        },
      },
    });
    // Lookback 400 days from 2027-06-01 reaches 2026-04-27: the two 2027 changes.
    expect(await ok(ctx)).toEqual({ status: "stored", latest: "2027-05-05", changes: 2, added: 2 });
    const failing = syncMacroReleasesHandler({
      fetchCashRate: async () => {
        throw new ProviderError("rba-cash-rate", "unavailable", "down");
      },
      events: { record: async () => 0 },
    });
    expect(await failing(ctx)).toMatchObject({ status: "failed", reason: "unavailable" });
  });
});
