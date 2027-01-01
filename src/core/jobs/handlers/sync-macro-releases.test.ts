import { describe, expect, it } from "vitest";
import type { ProviderEvent } from "@/core/db/repositories/events";
import { plainDate, toDecimal } from "@/core/finance";
import { ABS_HEADLINE_SERIES, ProviderError, type AbsObservation } from "@/core/marketdata";
import type { JobContext } from "../runner";
import { absPeriodLabel, absReleaseEvent, cashRateEvents, syncMacroReleasesHandler } from "./sync-macro-releases";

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
    expect(await ok(ctx)).toEqual({ cashRate: { status: "stored", latest: "2027-05-05", changes: 2, added: 2 }, abs: {} });
    const failing = syncMacroReleasesHandler({
      fetchCashRate: async () => {
        throw new ProviderError("rba-cash-rate", "unavailable", "down");
      },
      events: { record: async () => 0 },
    });
    expect(await failing(ctx)).toMatchObject({ cashRate: { status: "failed", reason: "unavailable" } });
  });
});

describe("ABS release events", () => {
  const obs = (period: string, value: string): AbsObservation => ({ period, value: toDecimal(value) });
  const series = (id: string) => ABS_HEADLINE_SERIES.find((s) => s.id === id)!;

  it("names periods the ABS way and titles the newest figure with the previous one", () => {
    expect([absPeriodLabel("2026-10"), absPeriodLabel("2026-Q3")]).toEqual(["October 2026", "September quarter 2026"]);
    const cpi = absReleaseEvent(series("cpi"), [obs("2026-10", "4.9"), obs("2026-09", "4.3")], plainDate("2026-11-26"))!;
    expect(cpi).toMatchObject({ externalId: "abs:cpi:2026-10", kind: "macro_release", occurredOn: "2026-11-26", materiality: "notable", securityIds: [] });
    expect(cpi.title).toBe("CPI inflation 4.9% over the year, October 2026 (previous 4.3%)");
    const jobs = absReleaseEvent(series("unemployment"), [obs("2026-11", "4.83083193")], plainDate("2026-12-18"))!;
    expect(jobs.title).toBe("Unemployment rate 4.8% (seasonally adjusted), November 2026");
    expect(jobs.details).toMatchObject({ value: "4.83083193", previousValue: null });
    expect(absReleaseEvent(series("gdp"), [], plainDate("2026-12-18"))).toBeNull();
  });

  it("job: records each series once per period and carries on past a failing one", async () => {
    const ctx = { job: {} as JobContext["job"], step: <T,>(_k: string, fn: () => Promise<T>) => fn() } as JobContext;
    const recorded: ProviderEvent[] = [];
    const handler = syncMacroReleasesHandler({
      now: () => new Date("2026-12-18T22:00:00Z"),
      fetchCashRate: async () => ({ data: points, provider: "rba-cash-rate", licence: "public", retrievedAt: new Date(), raw: { request: "", contentType: "", body: "" } }),
      fetchAbs: async (s) => {
        if (s.id === "wages") throw new ProviderError("abs", "unavailable", "down");
        return { data: [obs("2026-Q3", "0.3")], provider: "abs", licence: "redistributable", retrievedAt: new Date(), raw: { request: "", contentType: "", body: "" } };
      },
      events: {
        record: async (_s, items) => {
          recorded.push(...items);
          return items.length;
        },
      },
    });
    const out = (await handler(ctx)) as { abs: Record<string, unknown> };
    expect(out.abs).toEqual({
      cpi: { status: "stored", period: "2026-Q3", added: 1 },
      unemployment: { status: "stored", period: "2026-Q3", added: 1 },
      gdp: { status: "stored", period: "2026-Q3", added: 1 },
      wages: { status: "failed", reason: "unavailable", detail: expect.stringContaining("unavailable") },
    });
    // 22:00 UTC on 18 Dec is 19 Dec in Sydney.
    expect(recorded.filter((e) => e.externalId.startsWith("abs:")).map((e) => e.occurredOn)).toEqual(["2026-12-19", "2026-12-19", "2026-12-19"]);
  });

  it("job: reads the RBA's copy while the ABS does not answer, under the ABS's own id (D-163)", async () => {
    const ctx = { job: {} as JobContext["job"], step: <T,>(_k: string, fn: () => Promise<T>) => fn() } as JobContext;
    const recorded: ProviderEvent[] = [];
    const result = <T,>(data: T) => ({ data, provider: "x", licence: "public" as const, retrievedAt: new Date(), raw: { request: "", contentType: "", body: "" } });
    const out = (await syncMacroReleasesHandler({
      now: () => new Date("2026-12-18T22:00:00Z"),
      fetchCashRate: async () => result(points),
      fetchAbs: async () => {
        throw new ProviderError("abs", "unavailable", "down");
      },
      fetchRbaCopy: async (s) => {
        if (s.id === "gdp") throw new ProviderError("rba-abs-figures", "not_found", "gone");
        return result([obs("2026-11", "4.8"), obs("2026-10", "4.9")]);
      },
      events: { record: async (_s, items) => (recorded.push(...items), items.length) },
    })(ctx)) as { abs: Record<string, unknown> };
    expect(out.abs.unemployment).toEqual({ status: "stored", period: "2026-11", added: 1, from: "rba", abs: "unavailable" });
    expect(out.abs.gdp).toMatchObject({ status: "failed", reason: "unavailable", rba: expect.stringContaining("gone") });
    expect(recorded.find((e) => e.externalId === "abs:unemployment:2026-11")).toMatchObject({ title: "Unemployment rate 4.8% (seasonally adjusted), November 2026 (previous 4.9%)", details: { readFrom: "Reserve Bank of Australia, statistical tables" } });
  });
});
